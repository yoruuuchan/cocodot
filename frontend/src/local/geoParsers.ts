// SPDX-License-Identifier: AGPL-3.0-only
import type { LinkItem } from '../api/types';
import { sanitizeExternalUrl } from './urlSafety';

/**
 * Shared, dependency-free parsers for user-supplied geodata files (GeoJSON / KML / GPX).
 *
 * Used by both the v1.3 overlay layer (`LocalFileSource`) and the KML/GPX place import/export
 * flow (`NEED-06`). Everything here runs fully offline:
 *
 * - No network access of any kind. KML `<NetworkLink>` (and any other externally referenced
 *   overlay) is ignored and counted, never fetched.
 * - No `DOMParser`: a small, bounded XML reader keeps this usable in Capacitor WebViews and in
 *   the Node test environment, and lets us reject malformed documents deterministically.
 * - Hard caps on bytes, features and vertices, plus per-point WGS-84 range validation, so a
 *   hostile 8 MiB file cannot freeze the app.
 *
 * Coordinates are stored internally as WGS-84 `[lng, lat]` (GeoJSON order) everywhere.
 */

export const MAX_GEO_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_GEO_FEATURES = 5_000;
export const MAX_GEO_VERTICES = 100_000;
export const MAX_GEO_TEXT_LENGTH = 2_000;
export const MAX_GEO_LINKS_PER_FEATURE = 20;

const MAX_XML_ELEMENTS = 200_000;
const MAX_XML_DEPTH = 64;
const MAX_XML_ATTRIBUTES = 64;
const MAX_XML_ATTRIBUTE_LENGTH = 2_048;

export type GeoFormat = 'geojson' | 'kml' | 'gpx';

export type GeoGeometryType =
  | 'Point'
  | 'MultiPoint'
  | 'LineString'
  | 'MultiLineString'
  | 'Polygon'
  | 'MultiPolygon';

export type GeoPosition = [number, number];

export interface GeoPointGeometry {
  type: 'Point';
  coordinates: GeoPosition;
}
export interface GeoMultiPointGeometry {
  type: 'MultiPoint';
  coordinates: GeoPosition[];
}
export interface GeoLineStringGeometry {
  type: 'LineString';
  coordinates: GeoPosition[];
}
export interface GeoMultiLineStringGeometry {
  type: 'MultiLineString';
  coordinates: GeoPosition[][];
}
export interface GeoPolygonGeometry {
  type: 'Polygon';
  coordinates: GeoPosition[][];
}
export interface GeoMultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: GeoPosition[][][];
}

export type GeoGeometry =
  | GeoPointGeometry
  | GeoMultiPointGeometry
  | GeoLineStringGeometry
  | GeoMultiLineStringGeometry
  | GeoPolygonGeometry
  | GeoMultiPolygonGeometry;

export interface GeoFeature {
  id: string | null;
  name: string | null;
  description: string | null;
  /** Normalized `#rrggbb` style colour, when the source declared one. */
  color: string | null;
  links: LinkItem[];
  geometry: GeoGeometry;
}

export interface ParsedGeoDocument {
  format: GeoFormat;
  name: string | null;
  description: string | null;
  features: GeoFeature[];
  vertexCount: number;
  skippedVertexCount: number;
  skippedFeatureCount: number;
  /** KML network directives (`<NetworkLink>` / `<NetworkLinkControl>`) that were ignored. */
  skippedNetworkLinks: number;
  byteLength: number;
  warnings: string[];
}

export interface GeoJsonFeature {
  type: 'Feature';
  id?: string;
  geometry: GeoGeometry;
  properties: {
    name: string | null;
    description: string | null;
    color: string | null;
    links: LinkItem[];
  };
}

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
}

export type GeoParseErrorCode =
  | 'FILE_TOO_LARGE'
  | 'TOO_MANY_FEATURES'
  | 'TOO_MANY_VERTICES'
  | 'DOCUMENT_TOO_COMPLEX'
  | 'INVALID_XML'
  | 'INVALID_GEOJSON'
  | 'UNSUPPORTED_FORMAT'
  | 'INVALID_POINT';

/** Typed error so the UI can show the Chinese message verbatim and pick a recovery action. */
export class GeoParseError extends Error {
  readonly code: GeoParseErrorCode;
  /** 413 for size/count limits, 422 for malformed content — mirrors the API error shape. */
  readonly status: number;

  constructor(code: GeoParseErrorCode, message: string) {
    super(message);
    this.name = 'GeoParseError';
    this.code = code;
    this.status =
      code === 'FILE_TOO_LARGE' ||
      code === 'TOO_MANY_FEATURES' ||
      code === 'TOO_MANY_VERTICES' ||
      code === 'DOCUMENT_TOO_COMPLEX'
        ? 413
        : 422;
  }
}

export interface GeoParseOptions {
  format?: GeoFormat;
  fileName?: string;
  /** Overrides the size measured from the text; used by `readGeoFile` to trust `File.size`. */
  byteLength?: number;
  maxBytes?: number;
  maxFeatures?: number;
  maxVertices?: number;
}

interface VertexBudget {
  used: number;
  skipped: number;
  exceeded: boolean;
  max: number;
}

function createBudget(maxVertices: number): VertexBudget {
  return { used: 0, skipped: 0, exceeded: false, max: maxVertices };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/* ------------------------------------------------------------------------------------------------
 * Text sanitising
 * ---------------------------------------------------------------------------------------------- */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const SCRIPT_STYLE_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const HTML_TAG_RE = /<\/?[a-z!][^>]*>/gi;

function codePointToString(code: number): string | null {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return null;
  if (code >= 0xd800 && code <= 0xdfff) return null;
  try {
    return String.fromCodePoint(code);
  } catch {
    return null;
  }
}

/**
 * Decode the five predefined XML entities plus numeric character references.
 * Unknown named entities are preserved as literal text and never expanded, so a file that tries
 * the "billion laughs" entity trick through a `<!DOCTYPE>` block cannot blow up the parser.
 */
function decodeEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.length > 1 && (body[0] === '#' || body.startsWith('#x') || body.startsWith('#X'))) {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      return codePointToString(code) ?? match;
    }
    return NAMED_ENTITIES[body] ?? match;
  });
}

/**
 * Strip markup-ish payloads out of a text field that came from an untrusted file.
 * `<script>`/`<style>` blocks are dropped entirely, any other tag is removed, entities decoded,
 * whitespace collapsed and length capped. The result is plain text safe to render.
 */
export function sanitizeGeoText(raw: unknown, maxLength = MAX_GEO_TEXT_LENGTH): string | null {
  if (typeof raw !== 'string') return null;
  let text = raw.replace(SCRIPT_STYLE_RE, ' ').replace(HTML_TAG_RE, ' ');
  text = decodeEntities(text).replace(CONTROL_CHARS_RE, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

/* ------------------------------------------------------------------------------------------------
 * Coordinate validation
 * ---------------------------------------------------------------------------------------------- */

function readPosition(raw: unknown, budget: VertexBudget): GeoPosition | null {
  if (budget.exceeded) return null;
  if (!Array.isArray(raw) || raw.length < 2) {
    budget.skipped += 1;
    return null;
  }
  const lng = raw[0];
  const lat = raw[1];
  if (!isFiniteNumber(lng) || !isFiniteNumber(lat)) {
    budget.skipped += 1;
    return null;
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    budget.skipped += 1;
    return null;
  }
  budget.used += 1;
  if (budget.used > budget.max) {
    budget.exceeded = true;
    return null;
  }
  return [lng, lat];
}

function readPositionList(
  raw: unknown,
  budget: VertexBudget,
  minLength: number,
): GeoPosition[] | null {
  if (!Array.isArray(raw)) {
    budget.skipped += 1;
    return null;
  }
  const positions: GeoPosition[] = [];
  for (const entry of raw) {
    if (budget.exceeded) break;
    const position = readPosition(entry, budget);
    if (position) positions.push(position);
  }
  if (budget.exceeded) return null;
  return positions.length >= minLength ? positions : null;
}

function closeRing(ring: GeoPosition[]): GeoPosition[] | null {
  if (ring.length === 0) return null;
  const first = ring[0];
  const last = ring[ring.length - 1];
  const closed = first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
  return closed.length >= 4 ? closed : null;
}

export interface GeometryNormalization {
  geometry: GeoGeometry | null;
  vertexCount: number;
  skippedVertexCount: number;
  exceededVertexLimit: boolean;
}

/**
 * Convert a raw GeoJSON geometry object into a validated WGS-84 geometry.
 * Out-of-range / non-finite positions are dropped and counted; a geometry that loses too many
 * positions is reported as `null` instead of being returned half-broken.
 */
export function normalizeGeoJsonGeometry(
  raw: unknown,
  maxVertices = MAX_GEO_VERTICES,
): GeometryNormalization {
  const budget = createBudget(maxVertices);
  const geometry = buildGeometry(raw, budget);
  return {
    geometry: budget.exceeded ? null : geometry,
    vertexCount: budget.used,
    skippedVertexCount: budget.skipped,
    exceededVertexLimit: budget.exceeded,
  };
}

function buildGeometry(raw: unknown, budget: VertexBudget): GeoGeometry | null {
  if (!raw || typeof raw !== 'object') {
    budget.skipped += 1;
    return null;
  }
  const record = raw as { type?: unknown; coordinates?: unknown };
  switch (record.type) {
    case 'Point': {
      const position = readPosition(record.coordinates, budget);
      return position ? { type: 'Point', coordinates: position } : null;
    }
    case 'MultiPoint': {
      const positions = readPositionList(record.coordinates, budget, 1);
      return positions ? { type: 'MultiPoint', coordinates: positions } : null;
    }
    case 'LineString': {
      const positions = readPositionList(record.coordinates, budget, 2);
      return positions ? { type: 'LineString', coordinates: positions } : null;
    }
    case 'MultiLineString': {
      if (!Array.isArray(record.coordinates)) {
        budget.skipped += 1;
        return null;
      }
      const lines: GeoPosition[][] = [];
      for (const entry of record.coordinates) {
        if (budget.exceeded) break;
        const line = readPositionList(entry, budget, 2);
        if (line) lines.push(line);
      }
      if (budget.exceeded || lines.length === 0) return null;
      return { type: 'MultiLineString', coordinates: lines };
    }
    case 'Polygon': {
      const rings = readRings(record.coordinates, budget);
      return rings ? { type: 'Polygon', coordinates: rings } : null;
    }
    case 'MultiPolygon': {
      if (!Array.isArray(record.coordinates)) {
        budget.skipped += 1;
        return null;
      }
      const polygons: GeoPosition[][][] = [];
      for (const entry of record.coordinates) {
        if (budget.exceeded) break;
        const rings = readRings(entry, budget);
        if (rings) polygons.push(rings);
      }
      if (budget.exceeded || polygons.length === 0) return null;
      return { type: 'MultiPolygon', coordinates: polygons };
    }
    default:
      budget.skipped += 1;
      return null;
  }
}

function readRings(raw: unknown, budget: VertexBudget): GeoPosition[][] | null {
  if (!Array.isArray(raw)) {
    budget.skipped += 1;
    return null;
  }
  const rings: GeoPosition[][] = [];
  for (const entry of raw) {
    if (budget.exceeded) break;
    const ring = readPositionList(entry, budget, 1);
    if (!ring) continue;
    const closed = closeRing(ring);
    if (closed) rings.push(closed);
  }
  if (budget.exceeded || rings.length === 0) return null;
  return rings;
}

function forEachGeometryPosition(
  geometry: GeoGeometry,
  visit: (position: GeoPosition) => void,
): void {
  switch (geometry.type) {
    case 'Point':
      visit(geometry.coordinates);
      return;
    case 'MultiPoint':
    case 'LineString':
      geometry.coordinates.forEach(visit);
      return;
    case 'MultiLineString':
    case 'Polygon':
      geometry.coordinates.forEach((line) => line.forEach(visit));
      return;
    case 'MultiPolygon':
      geometry.coordinates.forEach((polygon) =>
        polygon.forEach((ring) => ring.forEach(visit)),
      );
      return;
  }
}

/** Bounding-box centre of a geometry (used when a boundary is flattened into a single pin). */
export function geometryCenter(geometry: GeoGeometry): GeoPosition | null {
  let minLng = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let count = 0;
  forEachGeometryPosition(geometry, ([lng, lat]) => {
    count += 1;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  });
  if (count === 0) return null;
  return [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
}

export function toGeoJsonFeatureCollection(
  features: readonly GeoFeature[],
): GeoJsonFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: features.map((feature) => ({
      type: 'Feature',
      ...(feature.id ? { id: feature.id } : {}),
      geometry: feature.geometry,
      properties: {
        name: feature.name,
        description: feature.description,
        color: feature.color,
        links: feature.links,
      },
    })),
  };
}

/* ------------------------------------------------------------------------------------------------
 * Minimal XML reader
 * ---------------------------------------------------------------------------------------------- */

interface XmlNode {
  name: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const XML_ATTRIBUTE_RE = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;

function parseXmlAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  let count = 0;
  for (const match of source.matchAll(XML_ATTRIBUTE_RE)) {
    if (count >= MAX_XML_ATTRIBUTES) break;
    const name = match[1];
    const value = match[3] ?? match[4] ?? '';
    attributes[name] = decodeEntities(value).slice(0, MAX_XML_ATTRIBUTE_LENGTH);
    count += 1;
  }
  return attributes;
}

function skipDoctype(source: string, start: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '[') {
      depth += 1;
      continue;
    }
    if (char === ']') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (char === '>' && depth === 0) return i + 1;
  }
  return -1;
}

function findTagEnd(source: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') return i;
  }
  return -1;
}

/**
 * Parse a well-formed XML document into a small tree.
 * Comments, processing instructions and `<!DOCTYPE>` (including internal entity declarations)
 * are skipped without registering entities; CDATA is kept as literal text.
 */
function parseXmlDocument(source: string): XmlNode {
  const documentNode: XmlNode = { name: '#document', attributes: {}, children: [], text: '' };
  const stack: XmlNode[] = [documentNode];
  let cursor = 0;
  let pendingText = '';
  let elementCount = 0;

  const flushText = (): void => {
    if (!pendingText) return;
    const target = stack[stack.length - 1];
    target.text += decodeEntities(pendingText);
    pendingText = '';
  };

  const invalid: (detail: string) => never = (detail) => {
    throw new GeoParseError('INVALID_XML', `XML 解析失败：${detail}`);
  };

  while (cursor < source.length) {
    const open = source.indexOf('<', cursor);
    if (open === -1) {
      pendingText += source.slice(cursor);
      break;
    }
    if (open > cursor) pendingText += source.slice(cursor, open);

    if (source.startsWith('<!--', open)) {
      const end = source.indexOf('-->', open + 4);
      if (end === -1) invalid('注释未闭合');
      flushText();
      cursor = end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', open)) {
      const end = source.indexOf(']]>', open + 9);
      if (end === -1) invalid('CDATA 未闭合');
      flushText();
      stack[stack.length - 1].text += source.slice(open + 9, end);
      cursor = end + 3;
      continue;
    }
    if (source.startsWith('<?', open)) {
      const end = source.indexOf('?>', open + 2);
      if (end === -1) invalid('处理指令未闭合');
      flushText();
      cursor = end + 2;
      continue;
    }
    if (source.startsWith('<!', open)) {
      const end = skipDoctype(source, open + 2);
      if (end === -1) invalid('声明未闭合');
      flushText();
      cursor = end;
      continue;
    }

    const end = findTagEnd(source, open + 1);
    if (end === -1) invalid('标签未闭合');
    const rawTag = source.slice(open + 1, end);

    if (rawTag.startsWith('/')) {
      const name = rawTag.slice(1).trim();
      flushText();
      if (stack.length <= 1) invalid(`多余的结束标签 </${name}>`);
      const current = stack.pop() as XmlNode;
      if (current.name !== name) {
        invalid(`结束标签 </${name}> 与开始标签 <${current.name}> 不匹配`);
      }
      cursor = end + 1;
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1) : rawTag;
    const match = /^([A-Za-z_][\w.:-]*)\s*([\s\S]*)$/.exec(body);
    if (!match) invalid('标签名非法');
    const name = match[1];
    const attributes = parseXmlAttributes(match[2]);

    elementCount += 1;
    if (elementCount > MAX_XML_ELEMENTS) {
      throw new GeoParseError('DOCUMENT_TOO_COMPLEX', '地标文件元素数量过多，无法安全解析');
    }
    if (stack.length > MAX_XML_DEPTH) {
      throw new GeoParseError('DOCUMENT_TOO_COMPLEX', '地标文件嵌套层数过深，无法安全解析');
    }

    flushText();
    const node: XmlNode = { name, attributes, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
    cursor = end + 1;
  }

  flushText();
  if (stack.length !== 1) invalid('文件结尾仍有未闭合的标签');
  if (documentNode.children.length === 0) invalid('文件中没有 XML 元素');
  return documentNode.children[0];
}

function localName(name: string): string {
  const colon = name.indexOf(':');
  return colon >= 0 ? name.slice(colon + 1) : name;
}

function childElements(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((child) => localName(child.name) === name);
}

function firstChild(node: XmlNode, name: string): XmlNode | null {
  for (const child of node.children) {
    if (localName(child.name) === name) return child;
  }
  return null;
}

function firstDescendant(node: XmlNode, name: string, depth = 0): XmlNode | null {
  if (depth > MAX_XML_DEPTH) return null;
  for (const child of node.children) {
    if (localName(child.name) === name) return child;
    const nested = firstDescendant(child, name, depth + 1);
    if (nested) return nested;
  }
  return null;
}

function nodeText(node: XmlNode | null): string {
  return node ? node.text : '';
}

/* ------------------------------------------------------------------------------------------------
 * GeoJSON
 * ---------------------------------------------------------------------------------------------- */

function readColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(value);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  const full = /^#([0-9a-f]{6})$/.exec(value);
  if (full) return `#${full[1]}`;
  return null;
}

function readGeoJsonLinks(source: unknown): LinkItem[] {
  const links: LinkItem[] = [];
  const push = (url: unknown, title: unknown): void => {
    if (links.length >= MAX_GEO_LINKS_PER_FEATURE) return;
    const safeUrl = sanitizeExternalUrl(url);
    if (!safeUrl) return;
    if (links.some((entry) => entry.url === safeUrl)) return;
    const safeTitle =
      typeof title === 'string' && title.trim()
        ? sanitizeGeoText(title, 160)
        : null;
    links.push({ url: safeUrl, title: safeTitle });
  };

  if (Array.isArray(source)) {
    for (const entry of source) {
      if (links.length >= MAX_GEO_LINKS_PER_FEATURE) break;
      if (entry && typeof entry === 'object') {
        const record = entry as Record<string, unknown>;
        push(record.url ?? record.href, record.title ?? record.name);
      } else {
        push(entry, null);
      }
    }
  } else if (typeof source === 'string') {
    push(source, null);
  }
  return links;
}

function readGeoJsonTextProperty(
  properties: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = sanitizeGeoText(properties[key]);
    if (value) return value;
  }
  return null;
}

function buildGeoJsonFeature(
  raw: unknown,
  budget: VertexBudget,
  document: ParsedGeoDocument,
): void {
  if (!raw || typeof raw !== 'object') {
    document.skippedFeatureCount += 1;
    return;
  }
  const record = raw as {
    type?: unknown;
    id?: unknown;
    geometry?: unknown;
    properties?: unknown;
  };
  if (record.type !== 'Feature') {
    document.skippedFeatureCount += 1;
    return;
  }
  const geometry = buildGeometry(record.geometry, budget);
  if (budget.exceeded) {
    throw new GeoParseError(
      'TOO_MANY_VERTICES',
      `地标顶点数超过 ${MAX_GEO_VERTICES.toLocaleString('en-US')} 上限，已中止解析`,
    );
  }
  if (!geometry) {
    document.skippedFeatureCount += 1;
    return;
  }
  const properties =
    record.properties && typeof record.properties === 'object'
      ? (record.properties as Record<string, unknown>)
      : {};
  const links = readGeoJsonLinks(properties.links ?? properties.url ?? properties.link);
  document.features.push({
    id:
      typeof record.id === 'string' || typeof record.id === 'number'
        ? String(record.id).slice(0, 128)
        : null,
    name: readGeoJsonTextProperty(properties, ['name', 'title', 'Name']),
    description: readGeoJsonTextProperty(properties, ['description', 'desc', 'note']),
    color: readColor(properties.stroke ?? properties.fill ?? properties.color),
    links,
    geometry,
  });
}

export function parseGeoJsonText(text: string, options: GeoParseOptions = {}): ParsedGeoDocument {
  const maxFeatures = options.maxFeatures ?? MAX_GEO_FEATURES;
  const maxVertices = options.maxVertices ?? MAX_GEO_VERTICES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(text));
  } catch {
    throw new GeoParseError('INVALID_GEOJSON', 'GeoJSON 不是合法的 JSON 文本');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new GeoParseError('INVALID_GEOJSON', 'GeoJSON 顶层必须是对象');
  }

  const document: ParsedGeoDocument = createDocument('geojson');
  const budget = createBudget(maxVertices);
  const root = parsed as {
    type?: unknown;
    features?: unknown;
    name?: unknown;
    description?: unknown;
    geometry?: unknown;
    properties?: unknown;
    id?: unknown;
  };

  const features = root.type === 'FeatureCollection' ? root.features : null;
  if (root.type === 'FeatureCollection') {
    if (!Array.isArray(features)) {
      throw new GeoParseError('INVALID_GEOJSON', 'GeoJSON FeatureCollection 缺少 features 数组');
    }
    if (features.length > maxFeatures) {
      throw new GeoParseError(
        'TOO_MANY_FEATURES',
        `GeoJSON 要素数量超过 ${maxFeatures.toLocaleString('en-US')} 上限`,
      );
    }
    for (const feature of features) {
      buildGeoJsonFeature(feature, budget, document);
      if (budget.exceeded) {
        throw new GeoParseError(
          'TOO_MANY_VERTICES',
          `地标顶点数超过 ${MAX_GEO_VERTICES.toLocaleString('en-US')} 上限，已中止解析`,
        );
      }
    }
  } else if (root.type === 'Feature' || GEOMETRY_TYPES.has(String(root.type))) {
    if (root.type === 'Feature') {
      buildGeoJsonFeature(root, budget, document);
    } else {
      const geometry = buildGeometry(root, budget);
      if (!geometry) {
        throw new GeoParseError('INVALID_GEOJSON', 'GeoJSON 几何体没有可用的有效坐标');
      }
      document.features.push({
        id: null,
        name: null,
        description: null,
        color: null,
        links: [],
        geometry,
      });
    }
  } else {
    throw new GeoParseError(
      'INVALID_GEOJSON',
      'GeoJSON 仅支持 FeatureCollection、Feature 或标准几何体',
    );
  }

  document.name = sanitizeGeoText(root.name, 160);
  document.description = sanitizeGeoText(root.description);
  document.vertexCount = budget.used;
  document.skippedVertexCount = budget.skipped;
  return finalizeDocument(document);
}

const GEOMETRY_TYPES = new Set<string>([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
]);

/* ------------------------------------------------------------------------------------------------
 * KML
 * ---------------------------------------------------------------------------------------------- */

const KML_HEX_COLOR_RE = /^#?([0-9a-fA-F]{8}|[0-9a-fA-F]{6})$/;

/** KML colours are `aabbggrr`; convert to CSS `#rrggbb` (alpha is handled by the layer opacity). */
function readKmlColor(raw: string | null): string | null {
  if (!raw) return null;
  const match = KML_HEX_COLOR_RE.exec(raw.trim());
  if (!match) return null;
  const hex = match[1];
  if (hex.length === 6) return `#${hex.toLowerCase()}`;
  const blue = hex.slice(2, 4);
  const green = hex.slice(4, 6);
  const red = hex.slice(6, 8);
  return `#${red}${green}${blue}`.toLowerCase();
}

const KML_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function toCoordinateNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!KML_NUMBER_RE.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function parseKmlCoordinateList(text: string, budget: VertexBudget): GeoPosition[] {
  const positions: GeoPosition[] = [];
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (budget.exceeded) break;
    const parts = token.split(',');
    if (parts.length < 2) {
      budget.skipped += 1;
      continue;
    }
    const lng = toCoordinateNumber(parts[0]);
    const lat = toCoordinateNumber(parts[1]);
    if (lng === null || lat === null) {
      budget.skipped += 1;
      continue;
    }
    const position = readPosition([lng, lat], budget);
    if (position) positions.push(position);
  }
  return positions;
}

function readKmlPointCoordinates(node: XmlNode, budget: VertexBudget): GeoPosition | null {
  const coordinatesNode = firstChild(node, 'coordinates');
  if (!coordinatesNode) {
    budget.skipped += 1;
    return null;
  }
  const positions = parseKmlCoordinateList(coordinatesNode.text, budget);
  return positions.length > 0 ? positions[0] : null;
}

function readKmlLineCoordinates(node: XmlNode, budget: VertexBudget): GeoPosition[] | null {
  const coordinatesNode = firstChild(node, 'coordinates');
  if (!coordinatesNode) {
    budget.skipped += 1;
    return null;
  }
  const positions = parseKmlCoordinateList(coordinatesNode.text, budget);
  return positions.length >= 2 ? positions : null;
}

function readKmlLinearRing(node: XmlNode, budget: VertexBudget): GeoPosition[] | null {
  const coordinatesNode = firstChild(node, 'coordinates');
  if (!coordinatesNode) {
    budget.skipped += 1;
    return null;
  }
  const positions = parseKmlCoordinateList(coordinatesNode.text, budget);
  if (positions.length === 0) return null;
  return closeRing(positions);
}

function readKmlPolygon(node: XmlNode, budget: VertexBudget): GeoPosition[][] | null {
  const outerBoundary = firstChild(node, 'outerBoundaryIs');
  const outerRingNode = outerBoundary
    ? firstDescendant(outerBoundary, 'LinearRing')
    : firstDescendant(node, 'LinearRing');
  if (!outerRingNode) {
    budget.skipped += 1;
    return null;
  }
  const outerRing = readKmlLinearRing(outerRingNode, budget);
  if (!outerRing) return null;
  const rings: GeoPosition[][] = [outerRing];
  for (const innerBoundary of childElements(node, 'innerBoundaryIs')) {
    if (budget.exceeded) break;
    const innerRingNode = firstDescendant(innerBoundary, 'LinearRing');
    if (!innerRingNode) continue;
    const innerRing = readKmlLinearRing(innerRingNode, budget);
    if (innerRing) rings.push(innerRing);
  }
  return rings;
}

function readKmlPlacemarkColor(placemark: XmlNode): string | null {
  const style = firstChild(placemark, 'Style');
  if (!style) return null;
  for (const styleName of ['LineStyle', 'PolyStyle', 'IconStyle']) {
    const styleNode = firstDescendant(style, styleName);
    if (!styleNode) continue;
    const color = readKmlColor(nodeText(firstChild(styleNode, 'color')).trim() || null);
    if (color) return color;
  }
  return null;
}

function readKmlPlacemarkLinks(placemark: XmlNode): LinkItem[] {
  const links: LinkItem[] = [];
  const push = (url: unknown, title: unknown): void => {
    if (links.length >= MAX_GEO_LINKS_PER_FEATURE) return;
    const safeUrl = sanitizeExternalUrl(url);
    if (!safeUrl) return;
    if (links.some((entry) => entry.url === safeUrl)) return;
    links.push({ url: safeUrl, title: sanitizeGeoText(title, 160) });
  };

  const walk = (node: XmlNode, depth: number): void => {
    if (depth > MAX_XML_DEPTH || links.length >= MAX_GEO_LINKS_PER_FEATURE) return;
    for (const child of node.children) {
      if (links.length >= MAX_GEO_LINKS_PER_FEATURE) return;
      const name = localName(child.name);
      if (name === 'link') {
        const href = child.attributes.href ?? nodeText(firstChild(child, 'href'));
        push(href, child.text);
      } else if (name === 'Data') {
        // ExtendedData URLs are the only place where an external reference is user-facing, so
        // those (and only those) become links; Icon/style hrefs stay untouched and unfetched.
        const value = nodeText(firstChild(child, 'value')).trim();
        if (/^https?:\/\//i.test(value)) push(value, child.attributes.name ?? null);
      }
      walk(child, depth + 1);
    }
  };
  walk(placemark, 0);
  return links;
}

function pushKmlGeometry(
  document: ParsedGeoDocument,
  placemark: XmlNode,
  geometry: GeoGeometry,
): void {
  const linkCache = readKmlPlacemarkLinks(placemark);
  document.features.push({
    id: placemark.attributes.id ? placemark.attributes.id.slice(0, 128) : null,
    name: sanitizeGeoText(nodeText(firstChild(placemark, 'name')), 160),
    description: sanitizeGeoText(nodeText(firstChild(placemark, 'description'))),
    color: readKmlPlacemarkColor(placemark),
    links: linkCache,
    geometry,
  });
}

const KML_GEOMETRY_ELEMENTS = new Set([
  'Point',
  'LineString',
  'Polygon',
  'MultiGeometry',
  'gx:Track',
  'Track',
]);

function buildKmlPlacemarkGeometries(
  placemark: XmlNode,
  budget: VertexBudget,
  document: ParsedGeoDocument,
  depth = 0,
): void {
  if (depth > 8) return;
  for (const child of placemark.children) {
    if (budget.exceeded) return;
    const name = localName(child.name);
    if (!KML_GEOMETRY_ELEMENTS.has(name)) continue;
    if (name === 'Point') {
      const position = readKmlPointCoordinates(child, budget);
      if (position) pushKmlGeometry(document, placemark, { type: 'Point', coordinates: position });
      else document.warnings.push('KML 点位缺少有效坐标，已忽略');
      continue;
    }
    if (name === 'LineString') {
      const positions = readKmlLineCoordinates(child, budget);
      if (positions) {
        pushKmlGeometry(document, placemark, { type: 'LineString', coordinates: positions });
      } else {
        document.warnings.push('KML 线要素有效顶点不足，已忽略');
      }
      continue;
    }
    if (name === 'Polygon') {
      const rings = readKmlPolygon(child, budget);
      if (rings) {
        pushKmlGeometry(document, placemark, { type: 'Polygon', coordinates: rings });
      } else {
        document.warnings.push('KML 面要素缺少有效的闭合外环，已忽略');
      }
      continue;
    }
    if (name === 'Track') {
      document.warnings.push('KML gx:Track 元素暂不支持，已忽略');
      continue;
    }
    buildKmlPlacemarkGeometries(child, budget, document, depth + 1);
  }
}

const KML_SKIPPED_OVERLAYS = new Set(['GroundOverlay', 'ScreenOverlay', 'PhotoOverlay']);

export function parseKmlText(text: string, options: GeoParseOptions = {}): ParsedGeoDocument {
  const maxFeatures = options.maxFeatures ?? MAX_GEO_FEATURES;
  const maxVertices = options.maxVertices ?? MAX_GEO_VERTICES;
  const document: ParsedGeoDocument = createDocument('kml');
  const budget = createBudget(maxVertices);
  const root = parseXmlDocument(stripBom(text));
  if (localName(root.name) !== 'kml') {
    throw new GeoParseError('INVALID_XML', '文件不是有效的 KML 文档（缺少 <kml> 根元素）');
  }

  const kmlDocumentNode = firstChild(root, 'Document');
  document.name = sanitizeGeoText(nodeText(firstChild(kmlDocumentNode ?? root, 'name')), 160);
  document.description = sanitizeGeoText(
    nodeText(firstChild(kmlDocumentNode ?? root, 'description')),
  );

  let featureAttempts = 0;
  const walk = (node: XmlNode, depth: number): void => {
    if (depth > MAX_XML_DEPTH) return;
    for (const child of node.children) {
      if (budget.exceeded) return;
      const name = localName(child.name);
      if (name === 'NetworkLink' || name === 'NetworkLinkControl') {
        document.skippedNetworkLinks += 1;
        continue;
      }
      if (KML_SKIPPED_OVERLAYS.has(name)) {
        document.skippedFeatureCount += 1;
        document.warnings.push('KML 外部图片叠层不会加载，已跳过');
        continue;
      }
      if (name === 'Placemark') {
        featureAttempts += 1;
        if (featureAttempts > maxFeatures) {
          throw new GeoParseError(
            'TOO_MANY_FEATURES',
            `KML 要素数量超过 ${maxFeatures.toLocaleString('en-US')} 上限`,
          );
        }
        const featureCountBefore = document.features.length;
        buildKmlPlacemarkGeometries(child, budget, document);
        if (document.features.length === featureCountBefore) {
          document.skippedFeatureCount += 1;
          document.warnings.push('KML 地标没有可用的几何要素，已忽略');
        }
        continue;
      }
      walk(child, depth + 1);
    }
  };
  walk(root, 0);

  if (budget.exceeded) {
    throw new GeoParseError(
      'TOO_MANY_VERTICES',
      `地标顶点数超过 ${maxVertices.toLocaleString('en-US')} 上限，已中止解析`,
    );
  }
  if (featureAttempts > maxFeatures) {
    throw new GeoParseError(
      'TOO_MANY_FEATURES',
      `KML 要素数量超过 ${maxFeatures.toLocaleString('en-US')} 上限`,
    );
  }
  document.vertexCount = budget.used;
  document.skippedVertexCount = budget.skipped;
  return finalizeDocument(document);
}

/* ------------------------------------------------------------------------------------------------
 * GPX
 * ---------------------------------------------------------------------------------------------- */

function readLinkItemsFromElement(node: XmlNode): LinkItem[] {
  const links: LinkItem[] = [];
  for (const child of node.children) {
    if (links.length >= MAX_GEO_LINKS_PER_FEATURE) break;
    const name = localName(child.name);
    if (name === 'link') {
      const safeUrl = sanitizeExternalUrl(child.attributes.href);
      if (safeUrl && !links.some((entry) => entry.url === safeUrl)) {
        links.push({
          url: safeUrl,
          title: sanitizeGeoText(nodeText(firstChild(child, 'text')), 160),
        });
      }
    } else if (name === 'url') {
      const safeUrl = sanitizeExternalUrl(child.text);
      if (safeUrl && !links.some((entry) => entry.url === safeUrl)) {
        links.push({ url: safeUrl, title: null });
      }
    }
  }
  return links;
}

function readGpxPoint(node: XmlNode): GeoPosition | null {
  const lat = toCoordinateNumber(node.attributes.lat);
  const lng = toCoordinateNumber(node.attributes.lon);
  if (lat === null || lng === null) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return [lng, lat];
}

export function parseGpxText(text: string, options: GeoParseOptions = {}): ParsedGeoDocument {
  const maxFeatures = options.maxFeatures ?? MAX_GEO_FEATURES;
  const maxVertices = options.maxVertices ?? MAX_GEO_VERTICES;
  const document: ParsedGeoDocument = createDocument('gpx');
  const budget = createBudget(maxVertices);
  const root = parseXmlDocument(stripBom(text));
  if (localName(root.name) !== 'gpx') {
    throw new GeoParseError('INVALID_XML', '文件不是有效的 GPX 文档（缺少 <gpx> 根元素）');
  }

  const metadata = firstChild(root, 'metadata');
  document.name = sanitizeGeoText(nodeText(firstChild(metadata ?? root, 'name')), 160);
  document.description = sanitizeGeoText(nodeText(firstChild(metadata ?? root, 'desc')));

  let featureAttempts = 0;
  const pushFeature = (feature: GeoFeature): void => {
    featureAttempts += 1;
    if (featureAttempts > maxFeatures) {
      throw new GeoParseError(
        'TOO_MANY_FEATURES',
        `GPX 要素数量超过 ${maxFeatures.toLocaleString('en-US')} 上限`,
      );
    }
    document.features.push(feature);
  };

  for (const node of root.children) {
    if (budget.exceeded) break;
    const name = localName(node.name);
    if (name === 'wpt') {
      const position = readGpxPoint(node);
      if (!position) {
        document.skippedFeatureCount += 1;
        continue;
      }
      const positionOrDefault = readPosition(position, budget);
      if (!positionOrDefault) continue;
      pushFeature({
        id: null,
        name: sanitizeGeoText(nodeText(firstChild(node, 'name')), 160),
        description: sanitizeGeoText(
          nodeText(firstChild(node, 'desc')) || nodeText(firstChild(node, 'cmt')),
        ),
        color: null,
        links: readLinkItemsFromElement(node),
        geometry: { type: 'Point', coordinates: positionOrDefault },
      });
      continue;
    }
    if (name === 'trk') {
      const segments: GeoPosition[][] = [];
      for (const segmentNode of childElements(node, 'trkseg')) {
        if (budget.exceeded) break;
        const positions: GeoPosition[] = [];
        for (const pointNode of childElements(segmentNode, 'trkpt')) {
          if (budget.exceeded) break;
          const position = readGpxPoint(pointNode);
          if (!position) {
            budget.skipped += 1;
            continue;
          }
          const valid = readPosition(position, budget);
          if (valid) positions.push(valid);
        }
        if (positions.length >= 2) segments.push(positions);
      }
      if (segments.length === 0) {
        document.skippedFeatureCount += 1;
        continue;
      }
      pushFeature({
        id: null,
        name: sanitizeGeoText(nodeText(firstChild(node, 'name')), 160),
        description: sanitizeGeoText(
          nodeText(firstChild(node, 'desc')) || nodeText(firstChild(node, 'cmt')),
        ),
        color: null,
        links: readLinkItemsFromElement(node),
        geometry: { type: 'MultiLineString', coordinates: segments },
      });
      continue;
    }
    if (name === 'rte') {
      const positions: GeoPosition[] = [];
      for (const pointNode of childElements(node, 'rtept')) {
        if (budget.exceeded) break;
        const position = readGpxPoint(pointNode);
        if (!position) {
          budget.skipped += 1;
          continue;
        }
        const valid = readPosition(position, budget);
        if (valid) positions.push(valid);
      }
      if (positions.length < 2) {
        document.skippedFeatureCount += 1;
        continue;
      }
      pushFeature({
        id: null,
        name: sanitizeGeoText(nodeText(firstChild(node, 'name')), 160),
        description: sanitizeGeoText(
          nodeText(firstChild(node, 'desc')) || nodeText(firstChild(node, 'cmt')),
        ),
        color: null,
        links: readLinkItemsFromElement(node),
        geometry: { type: 'LineString', coordinates: positions },
      });
    }
  }

  if (budget.exceeded) {
    throw new GeoParseError(
      'TOO_MANY_VERTICES',
      `地标顶点数超过 ${maxVertices.toLocaleString('en-US')} 上限，已中止解析`,
    );
  }
  document.vertexCount = budget.used;
  document.skippedVertexCount = budget.skipped;
  return finalizeDocument(document);
}

/* ------------------------------------------------------------------------------------------------
 * Format detection and entry points
 * ---------------------------------------------------------------------------------------------- */

function createDocument(format: GeoFormat): ParsedGeoDocument {
  return {
    format,
    name: null,
    description: null,
    features: [],
    vertexCount: 0,
    skippedVertexCount: 0,
    skippedFeatureCount: 0,
    skippedNetworkLinks: 0,
    byteLength: 0,
    warnings: [],
  };
}

function finalizeDocument(document: ParsedGeoDocument): ParsedGeoDocument {
  document.warnings = Array.from(new Set(document.warnings));
  return document;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function detectFormat(text: string, fileName?: string): GeoFormat | null {
  const head = text.trimStart().slice(0, 4_096);
  if (head.startsWith('{') || head.startsWith('[')) return 'geojson';
  if (/<kml[\s>]/i.test(head)) return 'kml';
  if (/<gpx[\s>]/i.test(head)) return 'gpx';
  const lower = (fileName ?? '').toLowerCase();
  if (lower.endsWith('.kml')) return 'kml';
  if (lower.endsWith('.gpx')) return 'gpx';
  if (lower.endsWith('.geojson') || lower.endsWith('.json')) return 'geojson';
  return null;
}

/** Measure UTF-8 bytes without holding onto an extra copy for long documents. */
function measureUtf8Bytes(text: string): number {
  if (typeof TextEncoder === 'undefined') return text.length;
  return new TextEncoder().encode(text).byteLength;
}

export function parseGeoDocument(
  text: string,
  options: GeoParseOptions = {},
): ParsedGeoDocument {
  const maxBytes = options.maxBytes ?? MAX_GEO_FILE_BYTES;
  const byteLength = options.byteLength ?? measureUtf8Bytes(text);
  if (byteLength > maxBytes) {
    throw new GeoParseError(
      'FILE_TOO_LARGE',
      `文件体积超过 ${formatMiB(maxBytes)} 上限（当前 ${formatMiB(byteLength)}），请拆分后再导入`,
    );
  }
  const format = options.format ?? detectFormat(text, options.fileName);
  if (!format) {
    throw new GeoParseError(
      'UNSUPPORTED_FORMAT',
      '无法识别文件格式，仅支持 GeoJSON、KML 与 GPX',
    );
  }
  const document =
    format === 'kml'
      ? parseKmlText(text, options)
      : format === 'gpx'
        ? parseGpxText(text, options)
        : parseGeoJsonText(text, options);
  document.byteLength = byteLength;
  return document;
}

export async function readGeoFile(
  file: File,
  options: GeoParseOptions = {},
): Promise<ParsedGeoDocument> {
  const maxBytes = options.maxBytes ?? MAX_GEO_FILE_BYTES;
  if (typeof file.size === 'number' && file.size > maxBytes) {
    throw new GeoParseError(
      'FILE_TOO_LARGE',
      `文件体积超过 ${formatMiB(maxBytes)} 上限（当前 ${formatMiB(file.size)}），请拆分后再导入`,
    );
  }
  const text = await file.text();
  return parseGeoDocument(text, { ...options, byteLength: file.size, fileName: file.name });
}

/* ------------------------------------------------------------------------------------------------
 * Point extraction for NEED-06
 * ---------------------------------------------------------------------------------------------- */

export interface ExtractedGeoPoint {
  name: string;
  description: string | null;
  links: LinkItem[];
  lng: number;
  lat: number;
  sourceFeatureIndex: number;
  /** `Point`/`MultiPoint` are stored verbatim; other values are the source geometry type. */
  derivedFrom: GeoGeometryType;
}

export interface ExtractPointsOptions {
  /**
   * Also emit one pin at the bounding-box centre of line/polygon features (boundaries, tracks).
   * Off by default so importing a boundary layer never silently creates a fake place.
   */
  includeGeometryCentroids?: boolean;
  maxPoints?: number;
}

export function extractPointsFromGeoDocument(
  document: ParsedGeoDocument,
  options: ExtractPointsOptions = {},
): ExtractedGeoPoint[] {
  const maxPoints = options.maxPoints ?? MAX_GEO_FEATURES;
  const points: ExtractedGeoPoint[] = [];

  const push = (
    feature: GeoFeature,
    index: number,
    position: GeoPosition,
    derivedFrom: GeoGeometryType,
  ): void => {
    if (points.length >= maxPoints) return;
    points.push({
      name: feature.name ?? '导入点位',
      description: feature.description,
      links: feature.links,
      lng: position[0],
      lat: position[1],
      sourceFeatureIndex: index,
      derivedFrom,
    });
  };

  document.features.forEach((feature, index) => {
    if (points.length >= maxPoints) return;
    const geometry = feature.geometry;
    if (geometry.type === 'Point') {
      push(feature, index, geometry.coordinates, 'Point');
      return;
    }
    if (geometry.type === 'MultiPoint') {
      for (const position of geometry.coordinates) {
        if (points.length >= maxPoints) break;
        push(feature, index, position, 'MultiPoint');
      }
      return;
    }
    if (options.includeGeometryCentroids) {
      const center = geometryCenter(geometry);
      if (center) push(feature, index, center, geometry.type);
    }
  });

  return points;
}

/* ------------------------------------------------------------------------------------------------
 * Export for NEED-06
 * ---------------------------------------------------------------------------------------------- */

export interface GeoExportPoint {
  name: string;
  lng: number;
  lat: number;
  description?: string | null;
  links?: readonly LinkItem[];
}

const XML_TEXT_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
};

const XML_ATTRIBUTE_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

export function escapeXmlText(value: string): string {
  return value.replace(/[&<>]/g, (char) => XML_TEXT_ESCAPES[char] ?? char);
}

export function escapeXmlAttribute(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ATTRIBUTE_ESCAPES[char] ?? char);
}

function formatCoordinateNumber(value: number): string {
  const fixed = value.toFixed(7);
  const trimmed = fixed.replace(/0+$/, '').replace(/\.$/, '');
  return trimmed === '' || trimmed === '-' ? '0' : trimmed;
}

function assertExportablePoints(points: readonly GeoExportPoint[]): void {
  points.forEach((point, index) => {
    if (
      !Number.isFinite(point.lng) ||
      !Number.isFinite(point.lat) ||
      point.lng < -180 ||
      point.lng > 180 ||
      point.lat < -90 ||
      point.lat > 90
    ) {
      throw new GeoParseError('INVALID_POINT', `第 ${index + 1} 个点位的坐标无效，无法导出`);
    }
  });
}

function joinExportDescription(point: GeoExportPoint): string | null {
  const chunks: string[] = [];
  const description = point.description ?? '';
  if (description.trim()) chunks.push(description.trim());
  for (const link of point.links ?? []) {
    if (!link.url) continue;
    chunks.push(link.title ? `${link.title} ${link.url}` : link.url);
  }
  return chunks.length > 0 ? chunks.join('\n') : null;
}

/** Export places as a standards-compliant KML 2.2 document (WGS-84, XML escaped). */
export function exportPlacesToKml(
  points: readonly GeoExportPoint[],
  documentName = 'CocoDot 地点',
): string {
  assertExportablePoints(points);
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${escapeXmlText(documentName)}</name>`,
  ];
  for (const point of points) {
    lines.push('    <Placemark>');
    lines.push(`      <name>${escapeXmlText(point.name)}</name>`);
    const description = joinExportDescription(point);
    if (description) {
      lines.push(`      <description>${escapeXmlText(description)}</description>`);
    }
    lines.push('      <Point>');
    lines.push(
      `        <coordinates>${formatCoordinateNumber(point.lng)},${formatCoordinateNumber(point.lat)},0</coordinates>`,
    );
    lines.push('      </Point>');
    lines.push('    </Placemark>');
  }
  lines.push('  </Document>', '</kml>');
  return lines.join('\n');
}

/** Export places as a standards-compliant GPX 1.1 document (WGS-84, XML escaped). */
export function exportPlacesToGpx(
  points: readonly GeoExportPoint[],
  documentName = 'CocoDot 地点',
): string {
  assertExportablePoints(points);
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="CocoDot" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${escapeXmlText(documentName)}</name>`,
    '  </metadata>',
  ];
  for (const point of points) {
    lines.push(
      `  <wpt lat="${escapeXmlAttribute(formatCoordinateNumber(point.lat))}" lon="${escapeXmlAttribute(formatCoordinateNumber(point.lng))}">`,
    );
    lines.push(`    <name>${escapeXmlText(point.name)}</name>`);
    const description = joinExportDescription(point);
    if (description) {
      lines.push(`    <desc>${escapeXmlText(description)}</desc>`);
    }
    lines.push('  </wpt>');
  }
  lines.push('</gpx>');
  return lines.join('\n');
}
