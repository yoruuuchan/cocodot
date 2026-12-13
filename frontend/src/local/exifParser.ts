// SPDX-License-Identifier: AGPL-3.0-only
import type { Wgs84 } from '../api/types';

/**
 * Lightweight, dependency-free JPEG EXIF reader for NEED-01 ("从照片识别位置").
 *
 * Reads only the first bytes of the file, walks the JPEG APP1 `Exif\0\0` segment and parses the
 * TIFF IFD0 / ExifIFD / GPS IFD structures for both byte orders (`II` little-endian and `MM`
 * big-endian). No third-party EXIF package, no DOM, no canvas, so it can run before image
 * compression in the browser and inside the Capacitor WebView.
 *
 * Everything is bounds-checked and wrapped: a truncated, corrupted or non-JPEG file returns
 * `null` instead of throwing.
 */

/** Only the JPEG header is needed; EXIF APP1 always sits before the image scan data. */
export const EXIF_SCAN_LIMIT = 4 * 1024 * 1024;

const MAX_IFD_ENTRIES = 256;
const MAX_IFD_CHAIN = 8;
const MAX_VALUE_BYTES = 4_096;
const MAX_STRING_BYTES = 512;
const MAX_STRING_LENGTH = 128;

const TAG_MAKE = 0x010f;
const TAG_MODEL = 0x0110;
const TAG_DATE_TIME = 0x0132;
const TAG_EXIF_IFD = 0x8769;
const TAG_GPS_IFD = 0x8825;
const TAG_DATE_TIME_ORIGINAL = 0x9003;
const TAG_DATE_TIME_DIGITIZED = 0x9004;

const GPS_TAG_LATITUDE_REF = 0x0001;
const GPS_TAG_LATITUDE = 0x0002;
const GPS_TAG_LONGITUDE_REF = 0x0003;
const GPS_TAG_LONGITUDE = 0x0004;

const TYPE_BYTE = 1;
const TYPE_ASCII = 2;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const TYPE_RATIONAL = 5;
const TYPE_UNDEFINED = 7;

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const EXIF_DATE_TIME_RE = /^(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/;

export type PhotoExifGps = Wgs84;

export interface PhotoExif {
  /** WGS-84 position, or `null` when the photo has no usable GPS tags (or only a `0, 0` placeholder). */
  gps: PhotoExifGps | null;
  /** `YYYY-MM-DD` from `DateTimeOriginal` (EXIF has no timezone, so none is invented). */
  capturedAt: string | null;
  /** `HH:mm:ss` when the EXIF timestamp carried a clock time. */
  capturedTime: string | null;
  make: string | null;
  model: string | null;
}

interface IfdEntry {
  tag: number;
  type: number;
  count: number;
  valueOffset: number;
  entryOffset: number;
}

interface Ifd {
  entries: Map<number, IfdEntry>;
  next: number | null;
}

function isJpegStart(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

/** Locate the TIFF payload inside the first APP1 segment that carries `Exif\0\0`. */
function findExifTiffSegment(bytes: Uint8Array): { start: number; length: number } | null {
  if (!isJpegStart(bytes)) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return null;
    const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (segmentLength < 2) return null;
    const segmentEnd = offset + 2 + segmentLength;
    if (segmentEnd > bytes.length) return null;
    if (marker === 0xe1) {
      const payloadStart = offset + 4;
      const hasExifHeader =
        segmentEnd - payloadStart >= 6 &&
        bytes[payloadStart] === 0x45 &&
        bytes[payloadStart + 1] === 0x78 &&
        bytes[payloadStart + 2] === 0x69 &&
        bytes[payloadStart + 3] === 0x66 &&
        bytes[payloadStart + 4] === 0x00 &&
        bytes[payloadStart + 5] === 0x00;
      if (hasExifHeader) {
        return { start: payloadStart + 6, length: segmentEnd - (payloadStart + 6) };
      }
    }
    offset = segmentEnd;
  }
  return null;
}

class TiffReader {
  private readonly view: DataView;
  private readonly littleEndian: boolean;
  private readonly origin: number;
  private readonly length: number;

  constructor(
    private readonly bytes: Uint8Array,
    origin: number,
    length: number,
    littleEndian: boolean,
  ) {
    this.origin = origin;
    this.length = length;
    this.littleEndian = littleEndian;
    this.view = new DataView(bytes.buffer, bytes.byteOffset + origin, length);
  }

  static create(bytes: Uint8Array, start: number, length: number): TiffReader | null {
    if (length < 8 || start + length > bytes.length) return null;
    const littleEndian = bytes[start] === 0x49 && bytes[start + 1] === 0x49;
    const bigEndian = bytes[start] === 0x4d && bytes[start + 1] === 0x4d;
    if (!littleEndian && !bigEndian) return null;
    const reader = new TiffReader(bytes, start, length, littleEndian);
    const magic = reader.u16(2);
    if (magic !== 42) return null;
    return reader;
  }

  private valid(offset: number, size: number): boolean {
    return offset >= 0 && offset + size <= this.length;
  }

  u16(offset: number): number | null {
    if (!this.valid(offset, 2)) return null;
    return this.view.getUint16(offset, this.littleEndian);
  }

  u32(offset: number): number | null {
    if (!this.valid(offset, 4)) return null;
    return this.view.getUint32(offset, this.littleEndian);
  }

  get firstIfdOffset(): number | null {
    return this.u32(4);
  }

  readIfd(offset: number): Ifd | null {
    if (!Number.isInteger(offset) || offset < 8 || offset + 2 > this.length) return null;
    const count = this.u16(offset);
    if (count === null || count === 0 || count > MAX_IFD_ENTRIES) return null;
    const entries = new Map<number, IfdEntry>();
    for (let index = 0; index < count; index += 1) {
      const entryOffset = offset + 2 + index * 12;
      if (entryOffset + 12 > this.length) return null;
      const tag = this.u16(entryOffset);
      const type = this.u16(entryOffset + 2);
      const entryCount = this.u32(entryOffset + 4);
      const valueOffset = this.u32(entryOffset + 8);
      if (tag === null || type === null || entryCount === null || valueOffset === null) {
        return null;
      }
      if (!entries.has(tag)) {
        entries.set(tag, { tag, type, count: entryCount, valueOffset, entryOffset });
      }
    }
    const nextPosition = offset + 2 + count * 12;
    const next = this.u32(nextPosition);
    return { entries, next: next && next > 0 ? next : null };
  }

  private typeSize(type: number): number {
    switch (type) {
      case TYPE_BYTE:
      case TYPE_ASCII:
      case 6: // SBYTE
      case TYPE_UNDEFINED:
        return 1;
      case TYPE_SHORT:
      case 8: // SSHORT
        return 2;
      case TYPE_LONG:
      case 9: // SLONG
      case 11: // FLOAT
        return 4;
      case TYPE_RATIONAL:
      case 10: // SRATIONAL
      case 12: // DOUBLE
        return 8;
      default:
        return 0;
    }
  }

  private valueBytes(entry: IfdEntry, maxCount: number): { offset: number; length: number } | null {
    const size = this.typeSize(entry.type);
    if (size === 0) return null;
    if (entry.count === 0 || entry.count > maxCount) return null;
    const total = size * entry.count;
    if (total > MAX_VALUE_BYTES) return null;
    const offset = total <= 4 ? entry.entryOffset + 8 : entry.valueOffset;
    if (!this.valid(offset, total)) return null;
    return { offset, length: total };
  }

  readUintArray(entry: IfdEntry, maxCount = 16): number[] | null {
    const info = this.valueBytes(entry, maxCount);
    if (!info) return null;
    const values: number[] = [];
    for (let index = 0; index < entry.count; index += 1) {
      if (entry.type === TYPE_SHORT) {
        values.push(this.view.getUint16(info.offset + index * 2, this.littleEndian));
      } else if (entry.type === TYPE_LONG) {
        values.push(this.view.getUint32(info.offset + index * 4, this.littleEndian));
      } else if (entry.type === TYPE_BYTE || entry.type === TYPE_UNDEFINED) {
        values.push(this.view.getUint8(info.offset + index));
      } else {
        return null;
      }
    }
    return values;
  }

  readUint(entry: IfdEntry): number | null {
    const values = this.readUintArray(entry, 4);
    if (!values || values.length === 0) return null;
    return values[0];
  }

  readRationals(entry: IfdEntry, maxCount = 16): number[] | null {
    if (entry.type !== TYPE_RATIONAL) return null;
    const info = this.valueBytes(entry, maxCount);
    if (!info) return null;
    const values: number[] = [];
    for (let index = 0; index < entry.count; index += 1) {
      const numerator = this.view.getUint32(info.offset + index * 8, this.littleEndian);
      const denominator = this.view.getUint32(info.offset + index * 8 + 4, this.littleEndian);
      if (denominator === 0) return null;
      values.push(numerator / denominator);
    }
    return values;
  }

  readAscii(entry: IfdEntry): string | null {
    if (entry.type !== TYPE_ASCII) return null;
    const info = this.valueBytes(entry, MAX_STRING_BYTES);
    if (!info) return null;
    const slice = this.bytes.subarray(
      this.origin + info.offset,
      this.origin + info.offset + info.length,
    );
    return decodeTextBytes(slice);
  }
}

function decodeTextBytes(bytes: Uint8Array): string | null {
  let text: string;
  if (typeof TextDecoder !== 'undefined') {
    text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } else {
    let fallback = '';
    for (const byte of bytes) {
      fallback += String.fromCharCode(byte);
    }
    text = fallback;
  }
  text = text.replace(/\u0000+$/g, '').replace(CONTROL_CHARS_RE, ' ').trim();
  if (!text) return null;
  return text.length > MAX_STRING_LENGTH ? text.slice(0, MAX_STRING_LENGTH) : text;
}

function readEntry(ifd: Ifd | null, tag: number): IfdEntry | null {
  return ifd?.entries.get(tag) ?? null;
}

function dmsToDecimal(values: number[] | null): number | null {
  if (!values || values.length === 0) return null;
  const degrees = values[0];
  const minutes = values[1] ?? 0;
  const seconds = values[2] ?? 0;
  if (!Number.isFinite(degrees) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  if (degrees < 0 || minutes < 0 || seconds < 0) return null;
  if (minutes >= 60 || seconds >= 60) return null;
  const magnitude = Math.abs(degrees) + minutes / 60 + seconds / 3600;
  return Number.isFinite(magnitude) ? magnitude : null;
}

function readGps(reader: TiffReader, gpsIfd: Ifd | null): PhotoExifGps | null {
  if (!gpsIfd) return null;
  const latitudeEntry = readEntry(gpsIfd, GPS_TAG_LATITUDE);
  const longitudeEntry = readEntry(gpsIfd, GPS_TAG_LONGITUDE);
  if (!latitudeEntry || !longitudeEntry) return null;

  const latitude = dmsToDecimal(reader.readRationals(latitudeEntry));
  const longitude = dmsToDecimal(reader.readRationals(longitudeEntry));
  if (latitude === null || longitude === null) return null;

  const latitudeRefEntry = readEntry(gpsIfd, GPS_TAG_LATITUDE_REF);
  const longitudeRefEntry = readEntry(gpsIfd, GPS_TAG_LONGITUDE_REF);
  const latitudeRef = latitudeRefEntry
    ? (reader.readAscii(latitudeRefEntry) ?? '').toUpperCase()
    : '';
  const longitudeRef = longitudeRefEntry
    ? (reader.readAscii(longitudeRefEntry) ?? '').toUpperCase()
    : '';

  const lat = latitudeRef.startsWith('S') ? -latitude : latitude;
  const lng = longitudeRef.startsWith('W') ? -longitude : longitude;

  // Some cameras write 0/0 as an "unset" placeholder.
  if (lat === 0 && lng === 0) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lng, lat, coordinateSystem: 'WGS84' };
}

interface ParsedDateTime {
  date: string;
  time: string | null;
}

function parseExifDateTime(raw: string | null): ParsedDateTime | null {
  if (!raw) return null;
  const match = EXIF_DATE_TIME_RE.exec(raw.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2999) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (match[4] === undefined) return { date, time: null };
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (hour > 23 || minute > 59 || second > 60) return { date, time: null };
  return { date, time: `${match[4]}:${match[5]}:${match[6]}` };
}

/**
 * Read all EXIF fields we care about. Returns `null` when the bytes are not a JPEG, carry no
 * EXIF segment, or the TIFF structure is unusable. `gps` may still be `null` in the result.
 */
export function parseExifMetadataFromBytes(bytes: Uint8Array): PhotoExif | null {
  try {
    if (!isJpegStart(bytes)) return null;
    const segment = findExifTiffSegment(bytes);
    if (!segment) return null;
    const reader = TiffReader.create(bytes, segment.start, segment.length);
    if (!reader) return null;

    const firstIfdOffset = reader.firstIfdOffset;
    if (firstIfdOffset === null) return null;

    // IFD0 plus its next pointers; the Exif/GPS sub-IFDs hang off IFD0.
    const primaryIfds: Ifd[] = [];
    const seenOffsets = new Set<number>();
    let cursor: number | null = firstIfdOffset;
    let ifd: Ifd | null = null;
    while (cursor !== null && primaryIfds.length < MAX_IFD_CHAIN && !seenOffsets.has(cursor)) {
      seenOffsets.add(cursor);
      ifd = reader.readIfd(cursor);
      if (!ifd) break;
      primaryIfds.push(ifd);
      cursor = ifd.next;
    }
    if (primaryIfds.length === 0) return null;
    const ifd0 = primaryIfds[0];

    const merged = new Map<number, IfdEntry>();
    for (const primary of primaryIfds) {
      for (const [tag, entry] of primary.entries) {
        if (!merged.has(tag)) merged.set(tag, entry);
      }
    }

    const exifPointer = readEntry(ifd0, TAG_EXIF_IFD);
    const exifPointerOffset = exifPointer ? reader.readUint(exifPointer) : null;
    const exifIfd = exifPointerOffset === null ? null : reader.readIfd(exifPointerOffset);
    const gpsPointer = readEntry(ifd0, TAG_GPS_IFD);
    const gpsPointerOffset = gpsPointer ? reader.readUint(gpsPointer) : null;
    const gpsIfd = gpsPointerOffset === null ? null : reader.readIfd(gpsPointerOffset);

    const gps = readGps(reader, gpsIfd);

    const dateTimeOriginal =
      (exifIfd ? readAsciiIfPresent(reader, exifIfd, TAG_DATE_TIME_ORIGINAL) : null) ??
      (exifIfd ? readAsciiIfPresent(reader, exifIfd, TAG_DATE_TIME_DIGITIZED) : null) ??
      readAsciiIfPresent(reader, ifd0, TAG_DATE_TIME);
    const parsedDate = parseExifDateTime(dateTimeOriginal);

    const make = readAsciiIfPresent(reader, ifd0, TAG_MAKE);
    const model = readAsciiIfPresent(reader, ifd0, TAG_MODEL);

    if (!gps && !parsedDate && !make && !model) return null;
    return {
      gps,
      capturedAt: parsedDate?.date ?? null,
      capturedTime: parsedDate?.time ?? null,
      make,
      model,
    };
  } catch {
    return null;
  }
}

function readAsciiIfPresent(reader: TiffReader, ifd: Ifd, tag: number): string | null {
  const entry = ifd.entries.get(tag);
  if (!entry) return null;
  return reader.readAscii(entry);
}

/**
 * Parse EXIF from raw bytes and return it only when a usable GPS position exists.
 * This is the entry point for "从照片识别位置": no GPS (or a `0, 0` placeholder) → `null`.
 */
export function parseExifFromBytes(bytes: Uint8Array): PhotoExif | null {
  const metadata = parseExifMetadataFromBytes(bytes);
  return metadata?.gps ? metadata : null;
}

function toUint8Array(input: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(input);
}

/** Bounded async variant for callers that hold the file as an `ArrayBuffer`/view. */
export async function parseExifFromArrayBuffer(
  input: ArrayBuffer | ArrayBufferView,
): Promise<PhotoExif | null> {
  try {
    const bytes = toUint8Array(input);
    const slice = bytes.byteLength > EXIF_SCAN_LIMIT ? bytes.subarray(0, EXIF_SCAN_LIMIT) : bytes;
    return parseExifFromBytes(slice);
  } catch {
    return null;
  }
}

/** Read EXIF from a `Blob`/`File` without loading the whole image into memory. */
export async function parseExifFromBlob(blob: Blob): Promise<PhotoExif | null> {
  try {
    const buffer = await blob.slice(0, EXIF_SCAN_LIMIT).arrayBuffer();
    return parseExifFromBytes(new Uint8Array(buffer));
  } catch {
    return null;
  }
}

export function parsePhotoExif(file: File): Promise<PhotoExif | null> {
  return parseExifFromBlob(file);
}
