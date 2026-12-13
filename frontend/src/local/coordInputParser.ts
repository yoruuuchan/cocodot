// SPDX-License-Identifier: AGPL-3.0-only
import type { Wgs84 } from '../api/types';
import { gcj02ToWgs84 } from './coords';

/**
 * Recognise coordinates pasted as free text (NEED-01).
 *
 * Supports decimal degrees, degrees/minutes/seconds and degrees/minutes, in any of the notations
 * people actually copy from map apps, chat screenshots and Notices to Airmen:
 *
 * - `29.5572, 106.5771` / `106.5771，29.5572` / `29.5572 106.5771`
 * - `N29.5572 E106.5771` / `29.5572N 106.5771E` / `lat=29.5572 lng=106.5771`
 * - `29°33'25.9"N 106°34'37.6"E` / `29° 33′ 25.9″ N, 106° 34′ 37.6″ E`
 * - `29度33分25.9秒N` / `29°33.43'N`
 *
 * The output is always WGS-84; when the caller says the pasted numbers came from a GCJ-02 source
 * (Chinese map apps) the pair is converted through the shared `coords.ts` inverse transform.
 * Ambiguity is resolved with explicit, user-visible notes instead of silent guessing.
 */

export type CoordinateInputSystem = 'WGS84' | 'GCJ02';

export type ParsedCoordinateFormat = 'decimal' | 'degrees' | 'dm' | 'dms';

export interface ParseCoordinateOptions {
  /** Defaults to `WGS84`; `GCJ02` converts the result back to WGS-84. */
  sourceSystem?: CoordinateInputSystem;
  /** Force `lng, lat` → `lat, lng` interpretation (the manual "对调经纬度" switch). */
  swap?: boolean;
}

export interface ParsedCoordinateText extends Wgs84 {
  sourceSystem: CoordinateInputSystem;
  format: ParsedCoordinateFormat;
  confidence: 'high' | 'medium' | 'low';
  /** True when the pasted pair was `lng, lat` (or the caller forced a swap). */
  swapped: boolean;
  notes: string[];
  raw: string;
}

const MAX_INPUT_LENGTH = 512;
const CN_LAT_RANGE: readonly [number, number] = [3, 54];
const CN_LNG_RANGE: readonly [number, number] = [73, 136];

type Axis = 'lat' | 'lng';

interface Candidate {
  start: number;
  end: number;
  value: number;
  format: ParsedCoordinateFormat;
  hemisphere: 'N' | 'S' | 'E' | 'W' | null;
  axisFromHemisphere: Axis | null;
  axisFromLabel: Axis | null;
  negativeSign: boolean;
}

const HEMISPHERE_AXIS: Record<'N' | 'S' | 'E' | 'W', Axis> = {
  N: 'lat',
  S: 'lat',
  E: 'lng',
  W: 'lng',
};

/** Full-width / typographic variants that show up in pasted coordinates. */
function normalizeInput(raw: string): string {
  return raw
    .replace(/[\uff10-\uff19]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[\uff0c\uff1b\u3001]/g, ',')
    .replace(/[\uff08]/g, ' ')
    .replace(/[\uff09]/g, ' ')
    .replace(/[\u2032\u2019\uff07]/g, "'")
    .replace(/[\u2033\u201d\uff02]/g, '"')
    .replace(/\uff1a/g, ':')
    .replace(/[\u3002\uff0e]/g, '.')
    .replace(/[\u00ba\u02da\u5ea6]/g, '\u00b0')
    .replace(/\u5206/g, "'")
    .replace(/\u79d2/g, '"');
}

const LABEL_BEFORE_RE = /(\u7eac\u5ea6|\u7ecf\u5ea6|latitude|longitude|lat|lng|lon|long)\s*[:=]?\s*$/i;
const NOISE_BEFORE_RE =
  /(?:wgs|gcj|cgcs|bd|epsg|utm|zone|zoom|z|alt|h|\u6d77\u62d4|\u7cbe\u5ea6|accuracy|\u00b1|#|\$)\s*[:=]?\s*$/i;

function labelAxis(normalized: string, start: number): Axis | null {
  const prefix = normalized.slice(Math.max(0, start - 18), start);
  const match = LABEL_BEFORE_RE.exec(prefix);
  if (!match) return null;
  const token = match[1].toLowerCase();
  if (token === '\u7eac\u5ea6' || token === 'lat' || token === 'latitude') return 'lat';
  return 'lng';
}

function isNoiseCandidate(normalized: string, start: number): boolean {
  const prefix = normalized.slice(Math.max(0, start - 18), start);
  return NOISE_BEFORE_RE.test(prefix);
}

function makeCandidate(
  normalized: string,
  start: number,
  end: number,
  degrees: number,
  minutes: number,
  seconds: number,
  format: ParsedCoordinateFormat,
  negativeSign: boolean,
  hemisphere: Candidate['hemisphere'],
): Candidate | null {
  if (!Number.isFinite(degrees) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  if (degrees < 0 || minutes < 0 || seconds < 0) return null;
  if (minutes >= 60 || seconds >= 60) return null;
  const magnitude = degrees + minutes / 60 + seconds / 3600;
  if (!Number.isFinite(magnitude)) return null;
  return {
    start,
    end,
    value: magnitude,
    format,
    hemisphere,
    axisFromHemisphere: hemisphere ? HEMISPHERE_AXIS[hemisphere] : null,
    axisFromLabel: labelAxis(normalized, start),
    negativeSign,
  };
}

const DMS_PATTERN =
  /([NSEW])?\s*(-)?\s*(\d{1,3}(?:\.\d+)?)\s*\u00b0\s*(?:(\d{1,2}(?:\.\d+)?)\s*')?\s*(?:(\d{1,2}(?:\.\d+)?)\s*")?\s*([NSEW])?/gi;

// No lookbehind/lookahead: Safari below 16.4 and some older Android WebViews would fail to even
// parse the module. Word boundaries and hemisphere suffixes are checked by hand in the loop.
const DECIMAL_PATTERN = /([NSEW])?\s*(-?\d{1,3}(?:\.\d+)?)/gi;
const SUFFIX_HEMISPHERE_RE = /^\s*([NSEW])(?![0-9])/i;

const WORD_CHAR_RE = /[0-9A-Za-z.]/;

function collectCandidates(normalized: string): Candidate[] {
  const candidates: Candidate[] = [];
  const masked = normalized.split('');

  for (const match of normalized.matchAll(DMS_PATTERN)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    // Mask the whole DMS span even when it is invalid, so a malformed degrees/minutes pair can
    // never leak its raw numbers back into the decimal-degree pass.
    for (let index = start; index < end; index += 1) masked[index] = ' ';
    const degrees = Number(match[3]);
    const minutes = match[4] === undefined ? 0 : Number(match[4]);
    const seconds = match[5] === undefined ? 0 : Number(match[5]);
    const format: ParsedCoordinateFormat =
      match[5] !== undefined ? 'dms' : match[4] !== undefined ? 'dm' : 'degrees';
    const hemisphere = (match[6] ?? match[1] ?? null) as Candidate['hemisphere'];
    const candidate = makeCandidate(
      normalized,
      start,
      end,
      degrees,
      minutes,
      seconds,
      format,
      Boolean(match[2]),
      hemisphere ? (hemisphere.toUpperCase() as Candidate['hemisphere']) : null,
    );
    if (!candidate) continue;
    if (isNoiseCandidate(normalized, start)) continue;
    candidates.push(candidate);
  }

  const maskedText = masked.join('');
  for (const match of maskedText.matchAll(DECIMAL_PATTERN)) {
    const rawStart = match.index ?? 0;
    const digits = match[2];
    const numberStart = rawStart + match[0].length - digits.length;
    const numberEnd = rawStart + match[0].length;

    let start = numberStart;
    let hemisphere = (match[1] ?? '').toUpperCase() as Exclude<Candidate['hemisphere'], null> | '';
    if (hemisphere) {
      const beforePrefix = rawStart > 0 ? maskedText[rawStart - 1] : '';
      if (WORD_CHAR_RE.test(beforePrefix)) {
        hemisphere = '';
      } else {
        start = rawStart;
      }
    }
    const before = start > 0 ? maskedText[start - 1] : '';
    if (WORD_CHAR_RE.test(before)) continue;

    // A hemisphere letter that is itself followed by a number belongs to the next coordinate
    // (e.g. `N29.5572 E106.5771`), not to this one.
    let end = numberEnd;
    const suffix = SUFFIX_HEMISPHERE_RE.exec(maskedText.slice(numberEnd, numberEnd + 4));
    if (suffix) {
      const suffixHemisphere = suffix[1].toUpperCase() as Exclude<Candidate['hemisphere'], null>;
      hemisphere = hemisphere || suffixHemisphere;
      end = numberEnd + suffix[0].length;
    }
    const after = end < maskedText.length ? maskedText[end] : '';
    if (WORD_CHAR_RE.test(after)) continue;

    const degrees = Number(digits);
    const candidate = makeCandidate(
      maskedText,
      start,
      end,
      Math.abs(degrees),
      0,
      0,
      'decimal',
      degrees < 0,
      hemisphere || null,
    );
    if (!candidate) continue;
    if (isNoiseCandidate(maskedText, start)) continue;
    candidates.push(candidate);
  }

  candidates.sort((left, right) => left.start - right.start);
  return candidates;
}

function inRange(value: number, range: readonly [number, number]): boolean {
  return value >= range[0] && value <= range[1];
}

function signedValue(candidate: Candidate, notes: string[]): number {
  const southOrWest = candidate.hemisphere === 'S' || candidate.hemisphere === 'W';
  if (candidate.negativeSign && southOrWest) {
    notes.push('数值负号与半球标记同时表示南/西，已按一次取负处理');
  }
  return candidate.negativeSign || southOrWest ? -candidate.value : candidate.value;
}

interface ResolvedPair {
  lat: Candidate;
  lng: Candidate;
  confidence: ParsedCoordinateText['confidence'];
  swapped: boolean;
  notes: string[];
}

function resolvePair(first: Candidate, second: Candidate): ResolvedPair | null {
  const notes: string[] = [];
  const axisFirst = first.axisFromHemisphere ?? first.axisFromLabel;
  const axisSecond = second.axisFromHemisphere ?? second.axisFromLabel;

  const build = (latCandidate: Candidate, lngCandidate: Candidate): ResolvedPair | null => {
    const lat = signedValue(latCandidate, notes);
    const lng = signedValue(lngCandidate, notes);
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return {
      lat: { ...latCandidate, value: lat },
      lng: { ...lngCandidate, value: lng },
      confidence: 'high',
      swapped: latCandidate === second,
      notes,
    };
  };

  if (axisFirst && axisSecond) {
    if (axisFirst === axisSecond) return null;
    notes.push('按 N/S/E/W 半球标记或字段标签判定经纬度');
    return axisFirst === 'lat' ? build(first, second) : build(second, first);
  }

  if (axisFirst) {
    notes.push('按单一半球标记或字段标签判定经纬度，另一个数值取相反轴');
    return axisFirst === 'lat' ? build(first, second) : build(second, first);
  }
  if (axisSecond) {
    notes.push('按单一半球标记或字段标签判定经纬度，另一个数值取相反轴');
    return axisSecond === 'lat' ? build(second, first) : build(first, second);
  }

  // No explicit marker: fall back to range and regional plausibility.
  if (first.value > 90 && second.value <= 90) {
    notes.push('第一个数值超出纬度范围，判定为经度在前');
    const pair = build(second, first);
    if (pair) pair.confidence = 'high';
    return pair;
  }
  if (second.value > 90 && first.value <= 90) {
    notes.push('第二个数值超出纬度范围，判定为纬度在前');
    return build(first, second);
  }
  if (first.value > 90 && second.value > 90) return null;

  const latFirstFits = inRange(second.value, CN_LNG_RANGE) && inRange(first.value, CN_LAT_RANGE);
  const lngFirstFits = inRange(first.value, CN_LNG_RANGE) && inRange(second.value, CN_LAT_RANGE);
  if (latFirstFits && !lngFirstFits) {
    notes.push('按中国境内大致经纬度范围推断为纬度在前（lat, lng）');
    const pair = build(first, second);
    if (pair) pair.confidence = 'medium';
    return pair;
  }
  if (lngFirstFits && !latFirstFits) {
    notes.push('按中国境内大致经纬度范围推断为经度在前（lng, lat）');
    const pair = build(second, first);
    if (pair) pair.confidence = 'medium';
    return pair;
  }

  notes.push('两个数值都在纬度范围内，默认按纬度在前（lat, lng）解析，如不对请点“对调经纬度”');
  const pair = build(first, second);
  if (pair) pair.confidence = 'low';
  return pair;
}

function candidateFormat(first: Candidate, second: Candidate): ParsedCoordinateFormat {
  const priority: ParsedCoordinateFormat[] = ['dms', 'dm', 'degrees', 'decimal'];
  for (const format of priority) {
    if (first.format === format || second.format === format) return format;
  }
  return 'decimal';
}

/**
 * Parse a pasted coordinate string into a WGS-84 point.
 * Returns `null` when the text does not contain exactly two plausible coordinates.
 */
export function parseCoordinateText(
  raw: string,
  options: ParseCoordinateOptions = {},
): ParsedCoordinateText | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_INPUT_LENGTH) return null;

  const normalized = normalizeInput(trimmed);
  const candidates = collectCandidates(normalized);
  if (candidates.length < 2) return null;

  let resolved: ResolvedPair | null = null;
  for (let index = 0; index + 1 < candidates.length; index += 1) {
    const first = candidates[index];
    const second = candidates[index + 1];
    // Skip accidental pairs separated by a full sentence of prose.
    if (second.start - first.end > 40) continue;
    resolved = resolvePair(first, second);
    if (resolved) break;
  }
  if (!resolved) return null;

  let lng = resolved.lng.value;
  let lat = resolved.lat.value;
  let swapped = resolved.swapped;
  const notes = [...resolved.notes];

  if (options.swap) {
    const nextLng = lat;
    const nextLat = lng;
    if (Math.abs(nextLat) > 90 || Math.abs(nextLng) > 180) {
      notes.push('手动对调后超出坐标合法范围，已忽略对调');
    } else {
      lng = nextLng;
      lat = nextLat;
      swapped = !swapped;
      notes.push('已按你的手动设置对调经纬度');
    }
  }

  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;

  const sourceSystem = options.sourceSystem ?? 'WGS84';
  if (sourceSystem === 'GCJ02') {
    const wgs = gcj02ToWgs84(lng, lat);
    lng = wgs.lng;
    lat = wgs.lat;
    notes.push('已按 GCJ-02 输入反算为 WGS-84');
  }

  return {
    lng,
    lat,
    coordinateSystem: 'WGS84',
    sourceSystem,
    format: candidateFormat(resolved.lat, resolved.lng),
    confidence: resolved.confidence,
    swapped,
    notes,
    raw: trimmed,
  };
}
