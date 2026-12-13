// SPDX-License-Identifier: AGPL-3.0-only
import type {
  GeoFeature,
  GeoFormat,
  GeoJsonFeatureCollection,
  ParsedGeoDocument,
} from './geoParsers';
import { toGeoJsonFeatureCollection } from './geoParsers';
import { generateUuid } from './coords';

/**
 * Neutral airspace / map overlay sources (v1.3 板块 A).
 *
 * Three source kinds live here:
 *
 * 1. `LocalFileSource` — user-imported GeoJSON / KML / GPX layers, normalised to WGS-84 and kept
 *    in a dedicated IndexedDB database. It never touches the `places` tables or the ZIP backup.
 * 2. `CustomTileSource` — user-supplied XYZ URL templates. HTTPS-only, no private/intranet hosts,
 *    and the token / extra headers live in a separate object store that is never serialised,
 *    never logged and never included in an export.
 * 3. `ExternalCheckSource` — the two Chinese official verification portals plus the shared
 *    disclaimer. WGS-84 in, plain official URL out (no undocumented deep-link parameters).
 */

const DB_NAME = 'urbex-route-overlays-v1';
const DB_VERSION = 1;
const LOCAL_LAYER_STORE = 'localLayers';
const TILE_LAYER_STORE = 'tileLayers';
const TILE_SECRET_STORE = 'tileSecrets';

export const MAX_LOCAL_OVERLAYS = 40;
export const MAX_TILE_SOURCES = 40;
export const MAX_OVERLAY_FEATURES = 5_000;
export const MIN_OVERLAY_OPACITY = 0.1;
export const MAX_OVERLAY_OPACITY = 1;
export const MAX_OVERLAY_NAME_LENGTH = 80;
export const MAX_OVERLAY_NOTE_LENGTH = 1_000;
export const MAX_TILE_URL_LENGTH = 1_024;
export const MAX_ATTRIBUTION_LENGTH = 200;
export const MAX_TOKEN_LENGTH = 4_096;
export const MAX_TILE_HEADERS = 12;

export const AIRSPACE_DISCLAIMER =
  '空域图层仅供辅助参考，不构成飞行许可或空域批准。中国大陆请以民航 UOM 及最新临时管控信息为准；DJI GEO 仅代表设备厂商的飞行提示。';

export type OverlaySourceErrorCode =
  | 'INVALID_INPUT'
  | 'UNSAFE_URL'
  | 'LIMIT_EXCEEDED'
  | 'NOT_FOUND'
  | 'INVALID_SECRET'
  | 'STORAGE_ERROR';

export class OverlaySourceError extends Error {
  readonly code: OverlaySourceErrorCode;
  readonly status: number;

  constructor(code: OverlaySourceErrorCode, message: string) {
    super(message);
    this.name = 'OverlaySourceError';
    this.code = code;
    this.status =
      code === 'LIMIT_EXCEEDED' ? 413 : code === 'NOT_FOUND' ? 404 : 422;
  }
}

/* ------------------------------------------------------------------------------------------------
 * IndexedDB plumbing (separate database on purpose)
 * ---------------------------------------------------------------------------------------------- */

let dbPromise: Promise<IDBDatabase> | null = null;

function openOverlayDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new OverlaySourceError('STORAGE_ERROR', '当前环境不支持本地 IndexedDB 叠层存储'),
    );
  }
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LOCAL_LAYER_STORE)) {
        db.createObjectStore(LOCAL_LAYER_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(TILE_LAYER_STORE)) {
        db.createObjectStore(TILE_LAYER_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(TILE_SECRET_STORE)) {
        db.createObjectStore(TILE_SECRET_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(new OverlaySourceError('STORAGE_ERROR', '无法打开本地叠层数据库'));
    };
  });
  return dbPromise;
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new OverlaySourceError('STORAGE_ERROR', '本地叠层数据库操作失败'));
  });
}

function waitTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(new OverlaySourceError('STORAGE_ERROR', '本地叠层数据库事务提交失败'));
    transaction.onabort = () =>
      reject(new OverlaySourceError('STORAGE_ERROR', '本地叠层数据库事务已中止'));
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  const db = await openOverlayDb();
  const transaction = db.transaction(storeName, 'readonly');
  return idbRequest<T[]>(transaction.objectStore(storeName).getAll());
}

async function getOneFromStore<T>(storeName: string, id: string): Promise<T | null> {
  const db = await openOverlayDb();
  const transaction = db.transaction(storeName, 'readonly');
  const result = await idbRequest<T | undefined>(transaction.objectStore(storeName).get(id));
  return result ?? null;
}

async function writeInStores(
  writes: ReadonlyArray<{ store: string; value: unknown }>,
  deletes: ReadonlyArray<{ store: string; id: string }> = [],
): Promise<void> {
  const db = await openOverlayDb();
  const storeNames = Array.from(
    new Set([
      ...writes.map((entry) => entry.store),
      ...deletes.map((entry) => entry.store),
    ]),
  );
  if (storeNames.length === 0) return;
  const transaction = db.transaction(storeNames, 'readwrite');
  for (const write of writes) {
    transaction.objectStore(write.store).put(write.value);
  }
  for (const removal of deletes) {
    transaction.objectStore(removal.store).delete(removal.id);
  }
  await waitTransaction(transaction);
}

async function clearStores(storeNames: readonly string[]): Promise<void> {
  const db = await openOverlayDb();
  const transaction = db.transaction([...storeNames], 'readwrite');
  for (const storeName of storeNames) {
    transaction.objectStore(storeName).clear();
  }
  await waitTransaction(transaction);
}

/** Test helper: drop the cached connection so a fresh IndexedDB can be opened. */
export async function __resetOverlayStoreRuntimeForTests(): Promise<void> {
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    db.close();
  } catch {
    // ignore close failures during teardown
  }
  dbPromise = null;
}

/* ------------------------------------------------------------------------------------------------
 * Shared validation helpers
 * ---------------------------------------------------------------------------------------------- */

function clampOpacity(value: unknown, fallback = 1): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const clamped = Math.min(MAX_OVERLAY_OPACITY, Math.max(MIN_OVERLAY_OPACITY, numeric));
  return Math.round(clamped * 100) / 100;
}

function normalizeName(raw: unknown, fallback: string): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const name = text || fallback;
  if (name.length > MAX_OVERLAY_NAME_LENGTH) {
    throw new OverlaySourceError(
      'INVALID_INPUT',
      `图层名称不能超过 ${MAX_OVERLAY_NAME_LENGTH} 个字符`,
    );
  }
  return name;
}

function normalizeNote(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new OverlaySourceError('INVALID_INPUT', '图层备注必须是文本');
  }
  const note = raw.trim();
  if (!note) return null;
  if (note.length > MAX_OVERLAY_NOTE_LENGTH) {
    throw new OverlaySourceError(
      'INVALID_INPUT',
      `图层备注不能超过 ${MAX_OVERLAY_NOTE_LENGTH} 个字符`,
    );
  }
  return note;
}

function normalizeAttribution(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '自定义图层（用户自填）';
  if (text.length > MAX_ATTRIBUTION_LENGTH) {
    throw new OverlaySourceError(
      'INVALID_INPUT',
      `署名文案不能超过 ${MAX_ATTRIBUTION_LENGTH} 个字符`,
    );
  }
  return text;
}

function normalizeZoom(raw: unknown, fallback: number): number {
  const numeric = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  return Math.min(24, Math.max(0, Math.round(numeric)));
}

function normalizeTileType(raw: unknown): CustomTileType {
  return raw === 'vector' ? 'vector' : 'raster';
}

function compareByCreatedAt<T extends { createdAt: string; id: string }>(left: T, right: T): number {
  if (left.createdAt === right.createdAt) return left.id.localeCompare(right.id);
  return left.createdAt.localeCompare(right.createdAt);
}

/* ------------------------------------------------------------------------------------------------
 * 1. Local file overlays
 * ---------------------------------------------------------------------------------------------- */

export interface LocalFileSource {
  id: string;
  name: string;
  note: string | null;
  format: GeoFormat;
  visible: boolean;
  opacity: number;
  featureCount: number;
  vertexCount: number;
  geojson: GeoJsonFeatureCollection;
  importedAt: string;
  updatedAt: string;
}

export interface LocalFileSourceDraft {
  name: string;
  note?: string | null;
  format: GeoFormat;
  visible?: boolean;
  opacity?: number;
  features: readonly GeoFeature[];
  vertexCount?: number;
}

export interface LocalFileSourcePatch {
  name?: string;
  note?: string | null;
  visible?: boolean;
  opacity?: number;
}

function validateFeatures(features: readonly GeoFeature[]): GeoJsonFeatureCollection {
  if (!Array.isArray(features)) {
    throw new OverlaySourceError('INVALID_INPUT', '图层数据缺少要素列表');
  }
  if (features.length > MAX_OVERLAY_FEATURES) {
    throw new OverlaySourceError(
      'LIMIT_EXCEEDED',
      `单个图层要素数量不能超过 ${MAX_OVERLAY_FEATURES.toLocaleString('en-US')} 个`,
    );
  }
  return toGeoJsonFeatureCollection(features);
}

export async function createLocalFileSource(
  draft: LocalFileSourceDraft,
): Promise<LocalFileSource> {
  const existing = await getAllFromStore<LocalFileSource>(LOCAL_LAYER_STORE);
  if (existing.length >= MAX_LOCAL_OVERLAYS) {
    throw new OverlaySourceError(
      'LIMIT_EXCEEDED',
      `最多只能保存 ${MAX_LOCAL_OVERLAYS} 个本地图层，请先删除不用的图层`,
    );
  }
  const now = new Date().toISOString();
  const geojson = validateFeatures(draft.features);
  const source: LocalFileSource = {
    id: generateUuid(),
    name: normalizeName(draft.name, '导入图层'),
    note: normalizeNote(draft.note),
    format: draft.format,
    visible: draft.visible ?? true,
    opacity: clampOpacity(draft.opacity, 1),
    featureCount: geojson.features.length,
    vertexCount:
      typeof draft.vertexCount === 'number' && Number.isFinite(draft.vertexCount)
        ? Math.max(0, Math.round(draft.vertexCount))
        : 0,
    geojson,
    importedAt: now,
    updatedAt: now,
  };
  await writeInStores([{ store: LOCAL_LAYER_STORE, value: source }]);
  return source;
}

export interface LocalFileSourceFromDocumentOptions {
  name?: string;
  note?: string | null;
  visible?: boolean;
  opacity?: number;
}

export async function createLocalFileSourceFromDocument(
  document: Pick<ParsedGeoDocument, 'format' | 'name' | 'features' | 'vertexCount'>,
  options: LocalFileSourceFromDocumentOptions = {},
): Promise<LocalFileSource> {
  return createLocalFileSource({
    name: options.name ?? document.name ?? '导入图层',
    note: options.note,
    format: document.format,
    visible: options.visible,
    opacity: options.opacity,
    features: document.features,
    vertexCount: document.vertexCount,
  });
}

export async function listLocalFileSources(): Promise<LocalFileSource[]> {
  const sources = await getAllFromStore<LocalFileSource>(LOCAL_LAYER_STORE);
  return sources.sort((left, right) =>
    left.importedAt === right.importedAt
      ? left.id.localeCompare(right.id)
      : left.importedAt.localeCompare(right.importedAt),
  );
}

export async function getLocalFileSource(id: string): Promise<LocalFileSource | null> {
  return getOneFromStore<LocalFileSource>(LOCAL_LAYER_STORE, id);
}

export async function updateLocalFileSource(
  id: string,
  patch: LocalFileSourcePatch,
): Promise<LocalFileSource> {
  const existing = await getOneFromStore<LocalFileSource>(LOCAL_LAYER_STORE, id);
  if (!existing) throw new OverlaySourceError('NOT_FOUND', '要更新的图层不存在');
  const updated: LocalFileSource = {
    ...existing,
    name: patch.name === undefined ? existing.name : normalizeName(patch.name, existing.name),
    note: patch.note === undefined ? existing.note : normalizeNote(patch.note),
    visible: patch.visible === undefined ? existing.visible : Boolean(patch.visible),
    opacity: patch.opacity === undefined ? existing.opacity : clampOpacity(patch.opacity),
    updatedAt: new Date().toISOString(),
  };
  await writeInStores([{ store: LOCAL_LAYER_STORE, value: updated }]);
  return updated;
}

export async function deleteLocalFileSource(id: string): Promise<void> {
  await writeInStores([], [{ store: LOCAL_LAYER_STORE, id }]);
}

export async function clearLocalFileSources(): Promise<void> {
  await clearStores([LOCAL_LAYER_STORE]);
}

/* ------------------------------------------------------------------------------------------------
 * 2. Custom XYZ tile sources
 * ---------------------------------------------------------------------------------------------- */

export type CustomTileType = 'raster' | 'vector';

export interface CustomTileSource {
  id: string;
  name: string;
  urlTemplate: string;
  tileType: CustomTileType;
  attribution: string;
  /** Whether a token / custom header is required; the secret itself never appears on this object. */
  requiresToken: boolean;
  visible: boolean;
  opacity: number;
  minZoom: number;
  maxZoom: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomTileSecret {
  /** Token / API key; sent as the `{token}` placeholder substitution or an `apiKey` query param. */
  token: string | null;
  headers: Record<string, string>;
}

export interface CustomTileSourceDraft {
  name: string;
  urlTemplate: string;
  tileType?: CustomTileType;
  attribution?: string;
  token?: string | null;
  headers?: Record<string, string> | null;
  visible?: boolean;
  opacity?: number;
  minZoom?: number;
  maxZoom?: number;
}

export interface CustomTileSourcePatch {
  name?: string;
  urlTemplate?: string;
  tileType?: CustomTileType;
  attribution?: string;
  token?: string | null;
  headers?: Record<string, string> | null;
  visible?: boolean;
  opacity?: number;
  minZoom?: number;
  maxZoom?: number;
}

interface StoredTileSecret extends CustomTileSecret {
  id: string;
}

export interface TileUrlValidation {
  urlTemplate: string | null;
  error: string | null;
}

const TILE_URL_PLACEHOLDERS = ['{z}', '{x}', '{y}'] as const;
const UNSAFE_URL_CHARS_RE = /[\u0000-\u001f\u007f\s\\]/;
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const FORBIDDEN_HEADERS = new Set([
  'cookie',
  'host',
  'content-length',
  'referer',
  'origin',
  'connection',
  'upgrade',
]);

function isPrivateIpv4(address: number[]): boolean {
  const [a, b, c] = address;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function isPrivateIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
  if (host === '::' || host === '::1') return true;
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice('::ffff:'.length);
    const parts = mapped.split('.').map((part) => Number(part));
    if (parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
      return isPrivateIpv4(parts);
    }
    return true;
  }
  return false;
}

/**
 * Reject loopback / intranet / link-local / CGNAT hosts so a user-supplied tile template cannot
 * be pointed at a LAN device or a Tailscale peer.
 */
export function isPublicTileHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  if (host.startsWith('[')) return !isPrivateIpv6(host);
  if (host.includes(':')) return !isPrivateIpv6(host);
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const parts = ipv4.slice(1).map((part) => Number(part));
    if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
    return !isPrivateIpv4(parts);
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  for (const suffix of ['.local', '.internal', '.lan', '.home', '.corp', '.intranet', '.localdomain']) {
    if (host.endsWith(suffix)) return false;
  }
  // A single-label host is an intranet name, not a public tile server.
  if (!host.includes('.')) return false;
  return true;
}

function substituteSampleTileValues(template: string): string {
  return template
    .replace(/\{s\}/g, 'a')
    .replace(/\{z\}/g, '3')
    .replace(/\{x\}/g, '1')
    .replace(/\{y\}/g, '2')
    .replace(/\{token\}/g, 'sample');
}

/**
 * Validate a user-supplied XYZ tile template.
 * Only `https://` public hosts are accepted; `http:`, `javascript:`, `file:`, `data:` and any
 * loopback / private / intranet host are rejected with a Chinese reason.
 */
export function validateCustomTileUrlTemplate(raw: unknown): TileUrlValidation {
  if (typeof raw !== 'string') {
    return { urlTemplate: null, error: '瓦片地址必须是文本' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { urlTemplate: null, error: '瓦片地址不能为空' };
  if (trimmed.length > MAX_TILE_URL_LENGTH) {
    return { urlTemplate: null, error: `瓦片地址不能超过 ${MAX_TILE_URL_LENGTH} 个字符` };
  }
  if (UNSAFE_URL_CHARS_RE.test(trimmed)) {
    return { urlTemplate: null, error: '瓦片地址不能包含空格、反斜杠或控制字符' };
  }
  for (const placeholder of TILE_URL_PLACEHOLDERS) {
    if (!trimmed.includes(placeholder)) {
      return { urlTemplate: null, error: `瓦片地址必须包含 ${placeholder} 占位符` };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(substituteSampleTileValues(trimmed));
  } catch {
    return { urlTemplate: null, error: '瓦片地址不是合法的 URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { urlTemplate: null, error: '仅允许 https:// 瓦片地址，已拒绝非加密的 http:// 及其他协议' };
  }
  if (parsed.username || parsed.password) {
    return { urlTemplate: null, error: '瓦片地址不能内嵌账号密码' };
  }
  if (!isPublicTileHostname(parsed.hostname)) {
    return {
      urlTemplate: null,
      error: '瓦片地址不能指向本机、内网或私有地址（如 localhost、192.168.x、10.x）',
    };
  }
  return {
    urlTemplate: trimmed.replace(/^https:/i, 'https:'),
    error: null,
  };
}

function normalizeToken(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new OverlaySourceError('INVALID_SECRET', 'Token 必须是文本');
  }
  const token = raw.trim();
  if (!token) return null;
  if (token.length > MAX_TOKEN_LENGTH) {
    throw new OverlaySourceError('INVALID_SECRET', `Token 不能超过 ${MAX_TOKEN_LENGTH} 个字符`);
  }
  if (/[\s\u0000-\u001f\u007f]/.test(token)) {
    throw new OverlaySourceError('INVALID_SECRET', 'Token 不能包含空格、换行或控制字符');
  }
  return token;
}

function normalizeHeaders(raw: unknown): Record<string, string> {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new OverlaySourceError('INVALID_SECRET', '自定义 Header 必须是键值对象');
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_TILE_HEADERS) {
    throw new OverlaySourceError(
      'INVALID_SECRET',
      `自定义 Header 最多 ${MAX_TILE_HEADERS} 条`,
    );
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (!HEADER_NAME_RE.test(name)) {
      throw new OverlaySourceError('INVALID_SECRET', `Header 名称非法：${name}`);
    }
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) {
      throw new OverlaySourceError('INVALID_SECRET', `不允许自定义 Header：${name}`);
    }
    if (typeof value !== 'string') {
      throw new OverlaySourceError('INVALID_SECRET', `Header ${name} 的值必须是文本`);
    }
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 1_024) {
      throw new OverlaySourceError('INVALID_SECRET', `Header ${name} 的值长度不合法`);
    }
    if (!/^[\u0020-\u007e]+$/.test(trimmed)) {
      throw new OverlaySourceError('INVALID_SECRET', `Header ${name} 的值只能是可见 ASCII 字符`);
    }
    headers[name] = trimmed;
  }
  return headers;
}

function normalizeSecret(token: unknown, headers: unknown): CustomTileSecret {
  return { token: normalizeToken(token), headers: normalizeHeaders(headers) };
}

function hasSecret(secret: CustomTileSecret): boolean {
  return Boolean(secret.token) || Object.keys(secret.headers).length > 0;
}

export async function createCustomTileSource(
  draft: CustomTileSourceDraft,
): Promise<CustomTileSource> {
  const existing = await getAllFromStore<CustomTileSource>(TILE_LAYER_STORE);
  if (existing.length >= MAX_TILE_SOURCES) {
    throw new OverlaySourceError(
      'LIMIT_EXCEEDED',
      `最多只能保存 ${MAX_TILE_SOURCES} 个自定义瓦片图层，请先删除不用的图层`,
    );
  }
  const validation = validateCustomTileUrlTemplate(draft.urlTemplate);
  if (!validation.urlTemplate) {
    throw new OverlaySourceError('UNSAFE_URL', validation.error ?? '瓦片地址不合法');
  }
  const secret = normalizeSecret(draft.token, draft.headers);
  const now = new Date().toISOString();
  const source: CustomTileSource = {
    id: generateUuid(),
    name: normalizeName(draft.name, '自定义瓦片'),
    urlTemplate: validation.urlTemplate,
    tileType: normalizeTileType(draft.tileType),
    attribution: normalizeAttribution(draft.attribution),
    requiresToken: hasSecret(secret),
    visible: draft.visible ?? true,
    opacity: clampOpacity(draft.opacity, 1),
    minZoom: normalizeZoom(draft.minZoom, 0),
    maxZoom: normalizeZoom(draft.maxZoom, 22),
    createdAt: now,
    updatedAt: now,
  };
  if (source.maxZoom < source.minZoom) {
    throw new OverlaySourceError('INVALID_INPUT', '最大缩放级别不能小于最小缩放级别');
  }
  const writes: Array<{ store: string; value: unknown }> = [
    { store: TILE_LAYER_STORE, value: source },
  ];
  if (hasSecret(secret)) {
    writes.push({ store: TILE_SECRET_STORE, value: { id: source.id, ...secret } });
  }
  await writeInStores(writes);
  return source;
}

export async function listCustomTileSources(): Promise<CustomTileSource[]> {
  const sources = await getAllFromStore<CustomTileSource>(TILE_LAYER_STORE);
  return sources.sort(compareByCreatedAt);
}

export async function getCustomTileSource(id: string): Promise<CustomTileSource | null> {
  return getOneFromStore<CustomTileSource>(TILE_LAYER_STORE, id);
}

export async function updateCustomTileSource(
  id: string,
  patch: CustomTileSourcePatch,
): Promise<CustomTileSource> {
  const existing = await getOneFromStore<CustomTileSource>(TILE_LAYER_STORE, id);
  if (!existing) throw new OverlaySourceError('NOT_FOUND', '要更新的瓦片图层不存在');

  let urlTemplate = existing.urlTemplate;
  if (patch.urlTemplate !== undefined) {
    const validation = validateCustomTileUrlTemplate(patch.urlTemplate);
    if (!validation.urlTemplate) {
      throw new OverlaySourceError('UNSAFE_URL', validation.error ?? '瓦片地址不合法');
    }
    urlTemplate = validation.urlTemplate;
  }

  const secretTouched = patch.token !== undefined || patch.headers !== undefined;
  let nextSecret: CustomTileSecret | null = null;
  if (secretTouched) {
    const current = await getOneFromStore<StoredTileSecret>(TILE_SECRET_STORE, id);
    nextSecret = normalizeSecret(
      patch.token === undefined ? current?.token : patch.token,
      patch.headers === undefined ? current?.headers : patch.headers,
    );
  }

  const updated: CustomTileSource = {
    ...existing,
    name: patch.name === undefined ? existing.name : normalizeName(patch.name, existing.name),
    urlTemplate,
    tileType: patch.tileType === undefined ? existing.tileType : normalizeTileType(patch.tileType),
    attribution:
      patch.attribution === undefined
        ? existing.attribution
        : normalizeAttribution(patch.attribution),
    requiresToken: nextSecret ? hasSecret(nextSecret) : existing.requiresToken,
    visible: patch.visible === undefined ? existing.visible : Boolean(patch.visible),
    opacity: patch.opacity === undefined ? existing.opacity : clampOpacity(patch.opacity),
    minZoom: patch.minZoom === undefined ? existing.minZoom : normalizeZoom(patch.minZoom, existing.minZoom),
    maxZoom: patch.maxZoom === undefined ? existing.maxZoom : normalizeZoom(patch.maxZoom, existing.maxZoom),
    updatedAt: new Date().toISOString(),
  };
  if (updated.maxZoom < updated.minZoom) {
    throw new OverlaySourceError('INVALID_INPUT', '最大缩放级别不能小于最小缩放级别');
  }

  const writes: Array<{ store: string; value: unknown }> = [
    { store: TILE_LAYER_STORE, value: updated },
  ];
  const removals: Array<{ store: string; id: string }> = [];
  if (nextSecret) {
    if (hasSecret(nextSecret)) {
      writes.push({ store: TILE_SECRET_STORE, value: { id, ...nextSecret } });
    } else {
      removals.push({ store: TILE_SECRET_STORE, id });
    }
  }
  await writeInStores(writes, removals);
  return updated;
}

export async function deleteCustomTileSource(id: string): Promise<void> {
  await writeInStores([], [
    { store: TILE_LAYER_STORE, id },
    { store: TILE_SECRET_STORE, id },
  ]);
}

export async function setCustomTileSourceAuth(
  id: string,
  auth: { token?: string | null; headers?: Record<string, string> | null },
): Promise<CustomTileSource> {
  return updateCustomTileSource(id, { token: auth.token, headers: auth.headers });
}

export async function clearCustomTileSourceAuth(id: string): Promise<void> {
  const existing = await getOneFromStore<CustomTileSource>(TILE_LAYER_STORE, id);
  if (!existing) throw new OverlaySourceError('NOT_FOUND', '瓦片图层不存在');
  const deletes = [{ store: TILE_SECRET_STORE, id }];
  if (existing.requiresToken) {
    await writeInStores(
      [
        {
          store: TILE_LAYER_STORE,
          value: { ...existing, requiresToken: false, updatedAt: new Date().toISOString() },
        },
      ],
      deletes,
    );
    return;
  }
  await writeInStores([], deletes);
}

export async function hasCustomTileSourceAuth(id: string): Promise<boolean> {
  const secret = await getOneFromStore<StoredTileSecret>(TILE_SECRET_STORE, id);
  return secret ? hasSecret({ token: secret.token, headers: secret.headers }) : false;
}

/**
 * Read the secret for a tile request. Deliberately separate from `listCustomTileSources()` so a
 * settings page, a plain `JSON.stringify` or a shared config never sees the token.
 */
export async function getCustomTileSourceAuth(id: string): Promise<CustomTileSecret | null> {
  const secret = await getOneFromStore<StoredTileSecret>(TILE_SECRET_STORE, id);
  if (!secret) return null;
  return { token: secret.token, headers: { ...secret.headers } };
}

export interface BuildCustomTileUrlOptions {
  z: number;
  x: number;
  y: number;
  auth?: CustomTileSecret | null;
}

/**
 * Build the concrete tile request URL for a source. Re-validates the final URL so a hostile
 * template or token cannot smuggle in a different scheme or host.
 */
export function buildCustomTileRequestUrl(
  source: Pick<CustomTileSource, 'urlTemplate'>,
  options: BuildCustomTileUrlOptions,
): string {
  const { z, x, y, auth } = options;
  if (!Number.isInteger(z) || z < 0 || z > 24) {
    throw new OverlaySourceError('INVALID_INPUT', '瓦片 z 级别不合法');
  }
  const tilesPerAxis = 2 ** z;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= tilesPerAxis || y >= tilesPerAxis) {
    throw new OverlaySourceError('INVALID_INPUT', '瓦片 x/y 坐标不合法');
  }
  const template = source.urlTemplate;
  const needsToken = template.includes('{token}');
  const token = auth?.token ?? null;
  if (needsToken && !token) {
    throw new OverlaySourceError('INVALID_SECRET', '该瓦片图层需要 Token，请先在设置中填入');
  }
  const url = template
    .replace(/\{s\}/g, 'a')
    .replace(/\{z\}/g, String(z))
    .replace(/\{x\}/g, String(x))
    .replace(/\{y\}/g, String(y))
    .replace(/\{token\}/g, encodeURIComponent(token ?? ''));

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new OverlaySourceError('INVALID_INPUT', '生成的瓦片地址不合法');
  }
  if (parsed.protocol !== 'https:' || !isPublicTileHostname(parsed.hostname)) {
    throw new OverlaySourceError('UNSAFE_URL', '生成的瓦片地址不在允许的 https 公网范围内');
  }
  return url;
}

/* ------------------------------------------------------------------------------------------------
 * Shareable overlay config (secrets always stripped)
 * ---------------------------------------------------------------------------------------------- */

export interface ShareableOverlayConfig {
  format: 'cocodot-overlays-v1';
  exportedAt: string;
  localFileSources: LocalFileSource[];
  customTileSources: CustomTileSource[];
}

/**
 * Snapshot of every overlay setting that is safe to export or show in a sharing dialog.
 * Tokens/headers live in their own store and are not part of this object by construction.
 */
export async function getShareableOverlayConfig(): Promise<ShareableOverlayConfig> {
  return {
    format: 'cocodot-overlays-v1',
    exportedAt: new Date().toISOString(),
    localFileSources: await listLocalFileSources(),
    customTileSources: await listCustomTileSources(),
  };
}

export async function exportOverlayConfigForSharing(): Promise<string> {
  return JSON.stringify(await getShareableOverlayConfig(), null, 2);
}

export async function clearAllOverlaySources(): Promise<void> {
  await clearStores([LOCAL_LAYER_STORE, TILE_LAYER_STORE, TILE_SECRET_STORE]);
}

/* ------------------------------------------------------------------------------------------------
 * 3. External official verification sources (China mainland)
 * ---------------------------------------------------------------------------------------------- */

export type ExternalCheckSourceId = 'caac-uom' | 'dji-geo';

export interface ExternalCheckSource {
  id: ExternalCheckSourceId;
  name: string;
  /** Official portal entry point; no undocumented deep-link parameters are appended. */
  url: string;
  region: 'CN';
  coordinateSystem: 'WGS84';
  attribution: string;
  note: string;
}

export const EXTERNAL_CHECK_SOURCES: readonly ExternalCheckSource[] = [
  {
    id: 'caac-uom',
    name: '民航局 UOM 空域核验',
    url: 'https://uom.caac.gov.cn/',
    region: 'CN',
    coordinateSystem: 'WGS84',
    attribution: '中国民用航空局 · UOM 无人驾驶航空器一体化监管服务平台',
    note: '中国大陆的飞行活动与空域信息请以此处的官方要求为准。',
  },
  {
    id: 'dji-geo',
    name: 'DJI GEO 飞行提示参考',
    url: 'https://fly-safe.dji.com/',
    region: 'CN',
    coordinateSystem: 'WGS84',
    attribution: '大疆创新 · DJI GEO 地理围栏查询',
    note: '仅代表设备厂商的飞行提示，不构成空域批准。',
  },
];

export function getExternalCheckSources(): ExternalCheckSource[] {
  return EXTERNAL_CHECK_SOURCES.map((source) => ({ ...source }));
}

export function getExternalCheckSource(id: ExternalCheckSourceId): ExternalCheckSource | null {
  const found = EXTERNAL_CHECK_SOURCES.find((source) => source.id === id);
  return found ? { ...found } : null;
}

/** Clipboard text for "复制坐标去核验": plain WGS-84 pair, six decimals. */
export function formatWgs84ClipboardText(point: { lng: number; lat: number }): string {
  return `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}（WGS-84）`;
}
