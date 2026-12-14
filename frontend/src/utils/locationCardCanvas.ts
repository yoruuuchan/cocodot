// SPDX-License-Identifier: AGPL-3.0-only
import { APP_NAME, PLACE_STATUS_LABELS, type PlaceDetail, type PlaceStatus } from '../api/types';
import { resolvePlaceCategoryVisual } from '../components/MapCanvas/markerStyle';
import type { AmapReverseGeocode } from '../local/amapDirect';
import type { RouteCardFormat, RouteCardTheme } from './routeCardCanvas';
import { getActiveCardTheme, redactCoordinateText } from './routeCardCanvas';
import { amapMarkerUrl } from './routeExport';

export interface LocationCardData {
  title: string;
  address: string | null;
  region: string | null;
  gcj02: { lng: number; lat: number };
  wgs84: { lng: number; lat: number };
  accuracyMeters: number | null;
  capturedAt: Date;
  amapUrl: string;
}

interface LocationCardPalette {
  bgBase: string;
  bgCard: string;
  bgWell: string;
  mapBgTop: string;
  mapBgBottom: string;
  mapGrid: string;
  mapRoad: string;
  mapRoadSoft: string;
  pinHaloOuter: string;
  pinHaloInner: string;
  pinBlue: string;
  ink1: string;
  ink2: string;
  ink3: string;
  divider: string;
  pillBg: string;
  pillText: string;
  cardShadow: string;
  cardBorder: string;
}

const PALETTES: Record<RouteCardTheme, LocationCardPalette> = {
  akari: {
    bgBase: '#eef1f7',
    bgCard: '#ffffff',
    bgWell: '#f4f6fb',
    mapBgTop: '#e7f0fb',
    mapBgBottom: '#eef5f3',
    mapGrid: 'rgba(47, 110, 247, 0.075)',
    mapRoad: 'rgba(255, 255, 255, 0.88)',
    mapRoadSoft: 'rgba(255, 255, 255, 0.56)',
    pinHaloOuter: 'rgba(47, 110, 247, 0.14)',
    pinHaloInner: 'rgba(47, 110, 247, 0.24)',
    pinBlue: '#2f6ef7',
    ink1: '#101828',
    ink2: '#475467',
    ink3: '#7a869a',
    divider: 'rgba(15, 23, 42, 0.08)',
    pillBg: 'rgba(47, 110, 247, 0.1)',
    pillText: '#2558d4',
    cardShadow: 'rgba(15, 23, 42, 0.1)',
    cardBorder: 'rgba(15, 23, 42, 0.06)',
  },
  yoru: {
    bgBase: '#0b1020',
    bgCard: '#161d32',
    bgWell: '#1d2642',
    mapBgTop: '#121e3a',
    mapBgBottom: '#102436',
    mapGrid: 'rgba(122, 149, 250, 0.1)',
    mapRoad: 'rgba(148, 174, 255, 0.16)',
    mapRoadSoft: 'rgba(148, 174, 255, 0.08)',
    pinHaloOuter: 'rgba(96, 165, 250, 0.16)',
    pinHaloInner: 'rgba(96, 165, 250, 0.28)',
    pinBlue: '#60a5fa',
    ink1: '#f2f5fc',
    ink2: '#b6c0d8',
    ink3: '#7a87a6',
    divider: 'rgba(255, 255, 255, 0.09)',
    pillBg: 'rgba(96, 165, 250, 0.16)',
    pillText: '#93c5fd',
    cardShadow: 'rgba(0, 0, 0, 0.52)',
    cardBorder: 'rgba(255, 255, 255, 0.09)',
  },
};

const FONT_UI = '"Geist", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const FONT_MONO = '"Geist Mono", "Noto Sans SC", ui-monospace, Menlo, Consolas, monospace';

const LOGICAL_WIDTH = 540;
const OUTER_PAD = 24;
const CARD_X = OUTER_PAD;
const CARD_W = LOGICAL_WIDTH - OUTER_PAD * 2;
const INNER_PAD = 24;
const CONTENT_X = CARD_X + INNER_PAD;
const CONTENT_W = CARD_W - INNER_PAD * 2;
const MAP_H = 132;
const UNKNOWN_LOCATION_TITLE = '当前位置（未获取地名）';

export function formatLocationCaptureTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function describeLocationCardPlace(geo?: AmapReverseGeocode): Pick<LocationCardData, 'title' | 'region' | 'address'> {
  const address = geo?.address?.trim() || null;
  const administrativeAreas = [...new Set(
    [geo?.province, geo?.city, geo?.district]
      .map((area) => area?.trim())
      .filter((area): area is string => Boolean(area)),
  )];
  let localAddress = address ?? '';
  for (const area of administrativeAreas) {
    if (localAddress.startsWith(area)) localAddress = localAddress.slice(area.length).trimStart();
  }
  return {
    title: geo?.landmark?.trim() || geo?.road?.trim() || localAddress ||
      administrativeAreas.at(-1) || address || UNKNOWN_LOCATION_TITLE,
    region: administrativeAreas.length ? administrativeAreas.join(' · ') : null,
    address,
  };
}

export function getLocationCardTitle(data: Pick<LocationCardData, 'title'>, hideExactCoordinates = true): string {
  const title = hideExactCoordinates ? redactCoordinateText(data.title) : data.title.trim();
  return title || UNKNOWN_LOCATION_TITLE;
}

export function composeLocationCardModel(data: LocationCardData, hideExactCoordinates = true) {
  const clean = (value: string | null) => hideExactCoordinates
    ? redactCoordinateText(value ?? '')
    : value?.trim() ?? '';
  const title = getLocationCardTitle(data, hideExactCoordinates);
  const region = clean(data.region);
  const address = clean(data.address);
  const placeLines = [...new Set([region, address])].filter((value) => value && value !== title);
  const accuracy = data.accuracyMeters !== null && Number.isFinite(data.accuracyMeters)
    ? `±${Math.max(1, Math.round(data.accuracyMeters))} 米`
    : '未获取';
  const detailRows: [string, string][] = hideExactCoordinates ? [] : [
    ['高德坐标 (GCJ-02)', `${data.gcj02.lat.toFixed(6)}, ${data.gcj02.lng.toFixed(6)}`],
    ['标准坐标 (WGS-84)', `${data.wgs84.lat.toFixed(6)}, ${data.wgs84.lng.toFixed(6)}`],
    ['定位精度', accuracy],
  ];
  return {
    title,
    placeLines,
    hint: title === UNKNOWN_LOCATION_TITLE && placeLines.length === 0 ? '暂时查不到地名，可稍后再试' : null,
    timeLabel: `记录于 ${formatLocationCaptureTime(data.capturedAt)}`,
    detailRows,
  };
}

export function buildLocationCardFileName(
  data: Pick<LocationCardData, 'title'>,
  ext: RouteCardFormat,
  hideExactCoordinates = true,
): string {
  const name = hideExactCoordinates ? '我的当前位置' : getLocationCardTitle(data, false);
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  const base = cleaned || '位置名片';
  return `${base}-位置卡片.${ext}`;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const chars = Array.from(text.trim());
  if (chars.length === 0) return [];
  const lines: string[] = [];
  let line = '';
  for (let i = 0; i < chars.length; i += 1) {
    const candidate = line + chars[i];
    if (ctx.measureText(candidate).width > maxWidth && line.length > 0) {
      lines.push(line);
      line = chars[i];
      if (lines.length === maxLines - 1) {
        const rest = chars.slice(i).join('');
        let trimmed = rest;
        while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        lines.push(ctx.measureText(rest).width <= maxWidth ? rest : `${trimmed}…`);
        return lines;
      }
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function ensureFonts(title: string, subtitle: string): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  const sample = `${title}${subtitle}${APP_NAME}当前位置高德坐标标准定位精度记录于未获取米0123456789.,°±()GCJWS-`;
  await Promise.allSettled([
    document.fonts.load(`700 24px ${FONT_UI}`, sample),
    document.fonts.load(`500 13px ${FONT_UI}`, sample),
    document.fonts.load(`400 14px ${FONT_UI}`, sample),
    document.fonts.load(`500 12.5px ${FONT_MONO}`, sample),
    document.fonts.load(`600 13.5px ${FONT_MONO}`, sample),
  ]);
  await document.fonts.ready;
}

function drawMinimapHero(
  ctx: CanvasRenderingContext2D,
  p: LocationCardPalette,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.save();
  roundedRectPath(ctx, x, y, w, h, 20);
  ctx.clip();

  // Soft map atmosphere gradient
  const grad = ctx.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, p.mapBgTop);
  grad.addColorStop(1, p.mapBgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Subtle coordinate grid lines
  ctx.strokeStyle = p.mapGrid;
  ctx.lineWidth = 1;
  const step = 32;
  for (let gx = x + (w % step) / 2; gx < x + w; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
    ctx.stroke();
  }
  for (let gy = y + (h % step) / 2; gy < y + h; gy += step) {
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }

  ctx.strokeStyle = p.mapRoadSoft;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 16, y + h * 0.72);
  ctx.quadraticCurveTo(x + w * 0.45, y + h * 0.46, x + w + 16, y + h * 0.62);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x + w * 0.24, y - 12);
  ctx.quadraticCurveTo(x + w * 0.38, y + h * 0.52, x + w * 0.3, y + h + 12);
  ctx.stroke();

  ctx.strokeStyle = p.mapRoad;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(x - 18, y + h * 0.34);
  ctx.quadraticCurveTo(x + w * 0.52, y + h * 0.54, x + w + 18, y + h * 0.28);
  ctx.stroke();

  // The pin illustration is independent of the device coordinates.
  const cx = x + w / 2;
  const cy = y + h / 2 + 4;

  ctx.fillStyle = p.pinHaloOuter;
  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = p.pinHaloInner;
  ctx.beginPath();
  ctx.arc(cx, cy, 26, 0, Math.PI * 2);
  ctx.fill();

  // White halo and blue location dot
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = p.pinBlue;
  ctx.beginPath();
  ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawCoordinates(
  ctx: CanvasRenderingContext2D,
  palette: LocationCardPalette,
  rows: [string, string][],
  y: number,
  rowHeight: number,
) {
  const height = rows.length * rowHeight;
  roundedRectPath(ctx, CONTENT_X, y, CONTENT_W, height, 18);
  ctx.fillStyle = palette.bgWell;
  ctx.fill();

  const wellX = CONTENT_X + 18;
  const wellRight = CONTENT_X + CONTENT_W - 18;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = palette.divider;
  ctx.lineWidth = 1;
  rows.forEach(([label, value], index) => {
    const rowY = y + (index + 0.5) * rowHeight;
    if (index > 0) {
      ctx.beginPath();
      ctx.moveTo(wellX, rowY - rowHeight / 2);
      ctx.lineTo(wellRight, rowY - rowHeight / 2);
      ctx.stroke();
    }
    ctx.font = `500 13px ${FONT_UI}`;
    ctx.fillStyle = palette.ink2;
    ctx.textAlign = 'left';
    ctx.fillText(label, wellX, rowY);

    ctx.font = `600 13.5px ${FONT_MONO}`;
    ctx.fillStyle = palette.ink1;
    ctx.textAlign = 'right';
    ctx.fillText(value, wellRight, rowY);
  });
  ctx.restore();
}

export async function renderLocationCardBlob(
  data: LocationCardData,
  options?: { format?: RouteCardFormat; theme?: RouteCardTheme; hideExactCoordinates?: boolean },
): Promise<{ blob: Blob; width: number; height: number }> {
  const format = options?.format ?? 'png';
  const theme = options?.theme ?? getActiveCardTheme();
  const hideExactCoordinates = options?.hideExactCoordinates ?? true;
  const p = PALETTES[theme];
  const { title, placeLines, hint, timeLabel, detailRows } = composeLocationCardModel(data, hideExactCoordinates);
  await ensureFonts(title, placeLines.join('') + (hint ?? ''));

  // Measure dynamic text heights first
  const probeCanvas = document.createElement('canvas');
  const probeCtx = probeCanvas.getContext('2d');
  if (!probeCtx) throw new Error('Canvas 2D unavailable');

  probeCtx.font = `700 24px ${FONT_UI}`;
  const titleLines = wrapText(probeCtx, title, CONTENT_W, 2);
  const titleHeight = titleLines.length * 33;

  probeCtx.font = `400 14px ${FONT_UI}`;
  const subLines = (hint ? [hint] : placeLines).flatMap((line) => wrapText(probeCtx, line, CONTENT_W, Infinity));
  const subHeight = subLines.length > 0 ? subLines.length * 21 + 6 : 0;

  const rowHeight = 42;
  const detailsHeight = detailRows.length ? 16 + detailRows.length * rowHeight : 0;
  const footerHeight = 40;
  const cardInnerH = INNER_PAD + titleHeight + subHeight + 16 + MAP_H + detailsHeight + 12 + footerHeight;

  const logicalHeight = OUTER_PAD * 2 + cardInnerH;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = LOGICAL_WIDTH * scale;
  canvas.height = logicalHeight * scale;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  ctx.scale(scale, scale);

  // Background canvas fill
  ctx.fillStyle = p.bgBase;
  ctx.fillRect(0, 0, LOGICAL_WIDTH, logicalHeight);

  // Main elevated rounded card
  ctx.save();
  ctx.shadowColor = p.cardShadow;
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundedRectPath(ctx, CARD_X, OUTER_PAD, CARD_W, cardInnerH, 28);
  ctx.fillStyle = p.bgCard;
  ctx.fill();
  ctx.restore();

  roundedRectPath(ctx, CARD_X, OUTER_PAD, CARD_W, cardInnerH, 28);
  ctx.strokeStyle = p.cardBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  let cursorY = OUTER_PAD + INNER_PAD;

  // Lead with the location, then keep the same illustration in both privacy states.
  ctx.font = `700 24px ${FONT_UI}`;
  ctx.fillStyle = p.ink1;
  ctx.textBaseline = 'top';
  for (const line of titleLines) {
    ctx.fillText(line, CONTENT_X, cursorY);
    cursorY += 33;
  }

  if (subLines.length > 0) {
    cursorY += 6;
    ctx.font = `400 14px ${FONT_UI}`;
    ctx.fillStyle = p.ink2;
    for (const line of subLines) {
      ctx.fillText(line, CONTENT_X, cursorY);
      cursorY += 21;
    }
  }

  cursorY += 16;
  drawMinimapHero(ctx, p, CONTENT_X, cursorY, CONTENT_W, MAP_H);
  cursorY += MAP_H;
  if (detailRows.length) {
    drawCoordinates(ctx, p, detailRows, cursorY + 16, rowHeight);
    cursorY += detailsHeight;
  }
  cursorY += 12;

  // Show the capture time in both share states.
  ctx.strokeStyle = p.divider;
  ctx.beginPath();
  ctx.moveTo(CONTENT_X, cursorY + 0.5);
  ctx.lineTo(CONTENT_X + CONTENT_W, cursorY + 0.5);
  ctx.stroke();

  const footerMidY = cursorY + 20;
  ctx.fillStyle = p.ink2;
  ctx.textBaseline = 'middle';
  ctx.font = `500 12.5px ${FONT_MONO}`;
  ctx.fillText(timeLabel, CONTENT_X, footerMidY);

  ctx.textAlign = 'right';
  ctx.fillStyle = p.ink3;
  ctx.font = `500 12.5px ${FONT_UI}`;
  ctx.fillText(APP_NAME, CONTENT_X + CONTENT_W, footerMidY);

  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const quality = format === 'jpg' ? 0.92 : undefined;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Failed to encode location card image'));
      },
      mime,
      quality,
    );
  });

  return { blob, width: canvas.width, height: canvas.height };
}

/* ==================== Single-place portrait name card (DIST-02) ==================== */

/** Logical portrait size; rendered at 2x so the shared image is 1080 x 1520. */
export const PLACE_CARD_WIDTH = 540;
export const PLACE_CARD_HEIGHT = 760;
const PLACE_CARD_SCALE = 2;

/**
 * Everything the portrait place card may show. `coordinate` and `amapUrl` are the
 * only precise-location fields, and both stay hidden unless the switch is turned off.
 */
export interface PlaceNameCardData {
  name: string;
  category: string | null;
  status: PlaceStatus | null;
  /** City / district line, e.g. `重庆 · 南岸区`. */
  region: string | null;
  tags: string[];
  note: string | null;
  coverImageUrl: string | null;
  /** GCJ-02 coordinate of the place, used only when exact coordinates are revealed. */
  coordinate: { lng: number; lat: number } | null;
  amapUrl: string | null;
}

export interface PlaceNameCardModel {
  name: string;
  categoryLabel: string;
  categoryColor: string;
  categorySoftBg: string;
  statusLabel: string | null;
  region: string | null;
  tags: string[];
  note: string | null;
  /** Null whenever precise coordinates are hidden (the default). */
  coordinateText: string | null;
  /** Null whenever precise coordinates are hidden (the default). */
  amapUrl: string | null;
  coverImageUrl: string | null;
  redacted: boolean;
}

/**
 * Build the portrait card copy. Precise coordinates and map links are hidden by
 * default, so the card is safe to post publicly without touching the switch.
 */
export function composePlaceNameCardModel(
  data: PlaceNameCardData,
  hideExactCoordinates = true,
): PlaceNameCardModel {
  const visual = resolvePlaceCategoryVisual(data.category, data.status ?? undefined);
  const categoryLabel = (data.category ?? '').trim() || '未分类';
  const region = hideExactCoordinates
    ? redactCoordinateText(data.region ?? '') || null
    : data.region;
  return {
    name: data.name,
    categoryLabel,
    categoryColor: visual.color,
    categorySoftBg: visual.softBg,
    statusLabel: data.status ? PLACE_STATUS_LABELS[data.status] : null,
    region,
    tags: data.tags.filter((tag) => tag.trim().length > 0).slice(0, 4),
    note: (data.note ?? '').trim() || null,
    coordinateText:
      !hideExactCoordinates && data.coordinate
        ? `${data.coordinate.lat.toFixed(6)}, ${data.coordinate.lng.toFixed(6)}`
        : null,
    amapUrl: hideExactCoordinates ? null : data.amapUrl,
    coverImageUrl: data.coverImageUrl,
    redacted: hideExactCoordinates,
  };
}

/**
 * Adapt a saved place into the portrait name card payload. The region line prefers
 * city + district because those stay shareable while the exact address does not.
 */
export function placeNameCardDataFromPlace(place: PlaceDetail): PlaceNameCardData {
  const region = [place.city, place.district].filter((part): part is string => Boolean(part));
  return {
    name: place.name,
    category: place.category,
    status: place.status,
    region: region.length > 0 ? region.join(' · ') : place.address,
    tags: place.tags,
    note: place.note,
    coverImageUrl: place.coverImageUrl ?? place.images[0]?.url ?? null,
    coordinate: place.amapCoordinate
      ? { lng: place.amapCoordinate.lng, lat: place.amapCoordinate.lat }
      : null,
    amapUrl: place.amapCoordinate ? amapMarkerUrl(place.name, place.amapCoordinate) : null,
  };
}

export function buildPlaceNameCardFileName(
  data: PlaceNameCardData,
  ext: RouteCardFormat,
): string {
  const cleaned = data.name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  return `${cleaned || '地点'}-名片卡.${ext}`;
}

async function loadCardCover(url: string | null): Promise<HTMLImageElement | null> {
  if (!url || typeof Image === 'undefined') return null;
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    // Anonymous CORS keeps the canvas untainted; a failure just falls back to the wash.
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function drawCoverFit(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const scale = Math.max(w / image.width, h / image.height);
  const drawW = image.width * scale;
  const drawH = image.height * scale;
  ctx.drawImage(image, x + (w - drawW) / 2, y + (h - drawH) / 2, drawW, drawH);
}

export async function renderPlaceNameCardBlob(
  data: PlaceNameCardData,
  options: {
    format?: RouteCardFormat;
    theme?: RouteCardTheme;
    hideExactCoordinates?: boolean;
  } = {},
): Promise<{ blob: Blob; width: number; height: number }> {
  const format = options?.format ?? 'png';
  const theme = options?.theme ?? getActiveCardTheme();
  const hideExactCoordinates = options?.hideExactCoordinates ?? true;
  const model = composePlaceNameCardModel(data, hideExactCoordinates);
  const p = PALETTES[theme];

  const title = model.name || '未命名地点';
  const cardWidth = PLACE_CARD_WIDTH;
  const cardHeight = PLACE_CARD_HEIGHT;
  const outerPad = 24;
  const cardX = outerPad;
  const cardY = outerPad;
  const cardW = cardWidth - outerPad * 2;
  const cardH = cardHeight - outerPad * 2;
  const pad = 24;
  const contentX = cardX + pad;
  const contentW = cardW - pad * 2;

  await ensureFonts(title, model.region ?? model.categoryLabel);

  const canvas = document.createElement('canvas');
  canvas.width = cardWidth * PLACE_CARD_SCALE;
  canvas.height = cardHeight * PLACE_CARD_SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  ctx.scale(PLACE_CARD_SCALE, PLACE_CARD_SCALE);
  ctx.textBaseline = 'top';

  // Base plane + washes shared with the route cards
  ctx.fillStyle = p.bgBase;
  ctx.fillRect(0, 0, cardWidth, cardHeight);
  const wash = ctx.createRadialGradient(
    cardWidth * 0.84,
    cardHeight * 0.02,
    0,
    cardWidth * 0.84,
    cardHeight * 0.02,
    cardWidth * 0.9,
  );
  wash.addColorStop(0, model.categorySoftBg);
  wash.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, cardWidth, cardHeight);

  // Elevated card surface
  ctx.save();
  ctx.shadowColor = p.cardShadow;
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundedRectPath(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fillStyle = p.bgCard;
  ctx.fill();
  ctx.restore();
  roundedRectPath(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.strokeStyle = p.cardBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  let cursor = cardY + pad;

  // 1. Cover image with generous rounded padding, or a calm category wash fallback
  const coverH = 292;
  const cover = await loadCardCover(model.coverImageUrl);
  ctx.save();
  roundedRectPath(ctx, contentX, cursor, contentW, coverH, 22);
  ctx.clip();
  if (cover) {
    drawCoverFit(ctx, cover, contentX, cursor, contentW, coverH);
    const veil = ctx.createLinearGradient(contentX, cursor, contentX, cursor + coverH);
    veil.addColorStop(0, 'rgba(8, 12, 24, 0)');
    veil.addColorStop(1, 'rgba(8, 12, 24, 0.34)');
    ctx.fillStyle = veil;
    ctx.fillRect(contentX, cursor, contentW, coverH);
  } else {
    const coverGradient = ctx.createLinearGradient(
      contentX,
      cursor,
      contentX + contentW,
      cursor + coverH,
    );
    coverGradient.addColorStop(0, model.categorySoftBg);
    coverGradient.addColorStop(1, p.mapBgTop);
    ctx.fillStyle = coverGradient;
    ctx.fillRect(contentX, cursor, contentW, coverH);
    ctx.fillStyle = model.categoryColor;
    ctx.beginPath();
    ctx.arc(contentX + contentW / 2, cursor + coverH / 2 - 12, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `600 14px ${FONT_UI}`;
    ctx.fillStyle = p.bgCard;
    ctx.textAlign = 'center';
    ctx.fillText(model.categoryLabel, contentX + contentW / 2, cursor + coverH / 2 - 4);
    ctx.textAlign = 'left';
  }
  ctx.restore();
  cursor += coverH + 20;

  // 2. Title
  ctx.font = `700 25px ${FONT_UI}`;
  ctx.fillStyle = p.ink1;
  const titleLines = wrapText(ctx, title, contentW, 2);
  for (const line of titleLines) {
    ctx.fillText(line, contentX, cursor);
    cursor += 33;
  }

  // 3. Category badge + status pill row
  cursor += 8;
  const badgeH = 26;
  ctx.font = `600 12.5px ${FONT_UI}`;
  const categoryW = ctx.measureText(model.categoryLabel).width + 24;
  roundedRectPath(ctx, contentX, cursor, categoryW, badgeH, badgeH / 2);
  ctx.fillStyle = model.categorySoftBg;
  ctx.fill();
  ctx.fillStyle = model.categoryColor;
  ctx.beginPath();
  ctx.arc(contentX + 12, cursor + badgeH / 2, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillText(model.categoryLabel, contentX + 21, cursor + 6.5);

  let pillX = contentX + categoryW + 8;
  const drawMetaPill = (label: string) => {
    ctx.font = `500 12px ${FONT_UI}`;
    const w = ctx.measureText(label).width + 22;
    roundedRectPath(ctx, pillX, cursor, w, badgeH, badgeH / 2);
    ctx.fillStyle = p.pillBg;
    ctx.fill();
    ctx.fillStyle = p.pillText;
    ctx.fillText(label, pillX + 11, cursor + 7);
    pillX += w + 8;
  };
  if (model.statusLabel) drawMetaPill(model.statusLabel);
  for (const tag of model.tags) {
    ctx.font = `500 12px ${FONT_UI}`;
    if (pillX + ctx.measureText(tag).width + 22 > contentX + contentW) break;
    drawMetaPill(tag);
  }
  cursor += badgeH + 12;

  // 4. Region line
  if (model.region) {
    ctx.font = `400 13px ${FONT_UI}`;
    ctx.fillStyle = p.ink2;
    const regionLines = wrapText(ctx, model.region, contentW, 2);
    for (const line of regionLines) {
      ctx.fillText(line, contentX, cursor);
      cursor += 20;
    }
  }

  // 5. Short note excerpt, clamped to the space left above the footer
  const footerY = cardY + cardH - pad - 14;
  const noteTop = cursor + 8;
  const noteSpace = footerY - 18 - noteTop;
  if (model.note && noteSpace >= 54) {
    const noteLines = wrapText(ctx, model.note, contentW - 28, Math.min(4, Math.floor((noteSpace - 24) / 19)));
    const noteH = noteLines.length * 19 + 24;
    roundedRectPath(ctx, contentX, noteTop, contentW, noteH, 16);
    ctx.fillStyle = p.bgWell;
    ctx.fill();
    ctx.font = `400 13px ${FONT_UI}`;
    ctx.fillStyle = p.ink2;
    noteLines.forEach((line, index) => {
      ctx.fillText(line, contentX + 14, noteTop + 12 + index * 19);
    });
  }

  // 6. Footer: revealed coordinates on the left, quiet brand mark on the right
  if (model.coordinateText) {
    ctx.font = `500 11.5px ${FONT_MONO}`;
    ctx.fillStyle = p.ink3;
    ctx.fillText(model.coordinateText, contentX, footerY);
  }
  ctx.font = `400 11.5px ${FONT_UI}`;
  ctx.fillStyle = p.ink3;
  ctx.textAlign = 'right';
  ctx.fillText(APP_NAME, contentX + contentW, footerY);
  ctx.textAlign = 'left';

  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const quality = format === 'jpg' ? 0.92 : undefined;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Failed to encode place name card image'));
      },
      mime,
      quality,
    );
  });

  return { blob, width: canvas.width, height: canvas.height };
}

