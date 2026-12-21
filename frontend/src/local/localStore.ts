// SPDX-License-Identifier: AGPL-3.0-only
import { CapacitorHttp } from '@capacitor/core';
import JSZip from 'jszip';
import type {
  AccessStatus,
  BackupSummary,
  Basket,
  CollectionDraft,
  CoordinateInput,
  DepartureDraft,
  DeparturePoint,
  FeedbackPayload,
  FeedbackResponse,
  GeoJsonImportResult,
  LinkExtractResult,
  LinkItem,
  LinkParseResult,
  MapConfig,
  MapLayer,
  NearbyPlace,
  NearbyPlaces,
  PlaceCollection,
  PlaceCreatePayload,
  PlaceDetail,
  PlaceFilters,
  PlaceImage,
  PlaceList,
  PlacePatchPayload,
  PlaceQueryParams,
  PlaceStatus,
  PlaceSummary,
  PoiPage,
  RouteDetail,
  RouteDraft,
  RouteLeg,
  RouteLegRequest,
  RouteLocation,
  RoutePlan,
  RouteWrite,
  SavedRoute,
} from '../api/types';
import { ApiClientError } from '../api/client';
import {
  loadPinnedPlaceIds,
  loadSavedPlaceOrder,
  savePinnedPlaceIds,
  saveSavedPlaceOrder,
} from '../utils/userProfile';
import {
  createRouteLegEstimator,
  reverseGeocodeDirect,
  reverseGeocodeViaJsSdk,
  searchPoiDirect,
  type AmapReverseGeocode,
} from './amapDirect';
import {
  hasExplicitlyClearedAmapKeys,
  hasLocalAmapJsKey,
  hasLocalAmapWebServiceKey,
  isNativeApp,
  loadLocalAmapConfig,
  resolveGatewayBaseUrl,
  type PreferredMapEngine,
} from './amapKeys';
import {
  generateUuid,
  haversineMeters,
  toAmapGcj02,
  toWgs84,
} from './coords';
import { DEMO_SEED_PLACES, generateDemoCoverBlob } from './seedDemo';
import { MAX_LINK_TITLE_LENGTH, sanitizeExternalUrl, sanitizeLinkItems } from './urlSafety';
import { validateDraftBatch, validateDraftItem, type DraftBatch, type DraftItem } from './draftExchange';
import type { RelayConfig, RelayOrigin } from './draftRelay';

const DB_NAME = 'urbex-route-local-v1';
const DB_VERSION = 2;
const LIBRARY_STORE_NAMES = [
  'places',
  'images',
  'collections',
  'departures',
  'routes',
  'state',
] as const;
const DRAFT_STORE_NAMES = ['drafts', 'draftReceipts', 'draftRelay'] as const;
const DRAFT_RECEIPT_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

export const DEMO_SEED_VERSION = 2;
export const DEMO_COLLECTION_ID = '22222222-2222-4222-8222-222222222201';
export const DEMO_COLLECTION_NAME = '示例 · 重庆';
export const DEMO_DEPARTURE_ID = '33333333-3333-4333-8333-333333333301';
export const DEMO_ROUTE_ID = '44444444-4444-4444-8444-444444444401';

export const BACKUP_FORMAT_VERSION = 4 as const;
export const LEGACY_LOCAL_BACKUP_FORMAT = 'urbex-local-backup-v1';
export const MAX_IMAGES_PER_PLACE = 5;
export const MAX_PLACES_LIMIT = 20_000;
export const MAX_BACKUP_BYTES = 256 * 1024 * 1024; // 256 MiB
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MiB
const MAX_MANIFEST_JSON_BYTES = 1 * 1024 * 1024; // 1 MiB
const MAX_DATA_JSON_BYTES = 64 * 1024 * 1024; // 64 MiB

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const ADCODE_RE = /^\d{6}$/;

const OPEN_VECTOR_LAYER: MapLayer = {
  id: 'open-freemap',
  name: 'OpenFreeMap 开源矢量底图（WGS84）',
  kind: 'vector',
  coordinateSystem: 'WGS84',
};

export interface LocalGeoJsonImportResult extends GeoJsonImportResult {
  importedCount: number;
  duplicateCount: number;
  invalidCount: number;
  rejectedLinkCount: number;
}

export interface LocalBackupSummary extends BackupSummary {
  pinnedCount?: number;
  savedOrderCount?: number;
}

export interface LocalMapEngineStatus {
  preferredEngine: PreferredMapEngine;
  activeEngine: 'amap' | 'open';
  usingLocalKey: boolean;
  usingServerSdk: boolean;
  missingForcedAmapKey: boolean;
}

export type DraftOrigin = { kind: 'file' | 'paste' } | RelayOrigin;

export interface InboxDraft {
  id: string;
  item: DraftItem;
  origin: DraftOrigin;
  createdAt: string;
  selectedCoordinate?: CoordinateInput;
  remotePending?: boolean;
}

interface StoredDraft extends Omit<InboxDraft, 'id'> {
  id: number;
}

interface StoredDraftReceipt {
  relayUrl: string;
  batchId: string;
  retainedUntil: number;
}

interface StoredPlace {
  id: string;
  name: string;
  wgsLng: number;
  wgsLat: number;
  address: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  adcode: string | null;
  category: string | null;
  additionalCategories: string[];
  tags: string[];
  status: PlaceStatus;
  accessStatus: AccessStatus;
  accessInfoDate: string | null;
  note: string | null;
  transportNote: string | null;
  links: LinkItem[];
  imageIds: string[];
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Set when a legacy record's stored position is outside the WGS-84 range. The original numbers
   * stay in `wgsLng`/`wgsLat` (nothing is deleted or clamped); the row is only kept out of the
   * map-facing queries so MapLibre never receives a coordinate it rejects.
   */
  coordinateQuarantine?: { lng: number; lat: number; at: string };
}

interface StoredImage {
  id: string;
  placeId: string;
  blob: Blob;
  mediaType?: string;
  width: number;
  height: number;
  byteSize: number;
  createdAt: string;
}

interface StoredCollection {
  id: string;
  name: string;
  placeIds: string[];
  updatedAt: string;
}

interface StoredDeparture {
  id: string;
  name: string;
  wgsLng: number;
  wgsLat: number;
  updatedAt: string;
  coordinateQuarantine?: { lng: number; lat: number; at: string };
}

interface StoredRoute {
  id: string;
  name: string;
  draft: RouteDraft;
  completedStopIds: string[];
  createdAt: string;
  updatedAt: string;
}

interface StoredStateDoc {
  key: 'singleton';
  basketIds: string[];
  seeded: boolean;
  seedVersion?: number;
  /** Result of the one-time legacy coordinate quarantine (see `quarantineInvalidCoordinates`). */
  coordinateQuarantine?: { version: number; count: number; notified: boolean };
}

interface ArchivedPlacePayload {
  id: string;
  name: string;
  coordinate: { lng: number; lat: number; coordinateSystem: 'WGS84' };
  address: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  adcode: string | null;
  category: string | null;
  additionalCategories: string[];
  tags: string[];
  status: PlaceStatus;
  accessStatus: AccessStatus;
  accessInfoDate: string | null;
  note: string | null;
  transportNote: string | null;
  links: LinkItem[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

interface ArchivedImagePayload {
  id: string;
  placeId: string;
  blobKey: string;
  position: number;
  width: number;
  height: number;
  byteSize: number;
  createdAt: string;
}

interface ValidatedBackupBundle {
  summary: LocalBackupSummary;
  places: StoredPlace[];
  images: StoredImage[];
  basketIds: string[];
  collections: StoredCollection[];
  departures: StoredDeparture[];
  routes: StoredRoute[];
  pinnedIds: string[];
  savedOrderIds: string[];
}

let dbPromise: Promise<IDBDatabase> | null = null;
let initPromise: Promise<void> | null = null;
let storeLockTail: Promise<void> = Promise.resolve();
const blobUrlCache = new Map<string, string>();
let serverMapConfigCache: MapConfig | null = null;

/**
 * Serialize mutating local store operations so bulk imports, backup restores,
 * demo merges, image writes, and route progress updates cannot interleave.
 */
function withStoreLock<T>(task: () => Promise<T>): Promise<T> {
  const run = storeLockTail.then(task, task);
  storeLockTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('places')) {
        db.createObjectStore('places', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('images')) {
        const imgStore = db.createObjectStore('images', { keyPath: 'id' });
        imgStore.createIndex('placeId', 'placeId', { unique: false });
      }
      if (!db.objectStoreNames.contains('collections')) {
        db.createObjectStore('collections', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('departures')) {
        db.createObjectStore('departures', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('routes')) {
        db.createObjectStore('routes', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('state')) {
        db.createObjectStore('state', { keyPath: 'key' });
      }
      if (event.oldVersion < 2) {
        db.createObjectStore('drafts', { keyPath: 'id', autoIncrement: true });
        const receipts = db.createObjectStore('draftReceipts', { keyPath: ['relayUrl', 'batchId'] });
        receipts.createIndex('retainedUntil', 'retainedUntil');
        db.createObjectStore('draftRelay', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        if (dbPromise) dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('无法打开本地 IndexedDB 数据库'));
    };
  });
  return dbPromise;
}

/**
 * Internal test helper to simulate a cold application restart without deleting IndexedDB data.
 */
export async function __resetLocalStoreRuntimeForTests(): Promise<void> {
  await storeLockTail;
  if (dbPromise) {
    try {
      const db = await dbPromise;
      db.close();
    } catch {
      // ignore close errors during test teardown
    }
    dbPromise = null;
  }
  initPromise = null;
  serverMapConfigCache = null;
  revokeAllBlobUrls();
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('本地数据库操作失败'));
  });
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('本地数据库事务提交失败'));
    tx.onabort = () => reject(tx.error ?? new Error('本地数据库事务已中止'));
  });
}

function writeLocalTransaction<T>(
  storeNames: string | string[],
  write: (tx: IDBTransaction) => Promise<T>,
  options?: IDBTransactionOptions,
): Promise<T> {
  return withStoreLock(async () => {
    const db = await openDb();
    const tx = db.transaction(storeNames, 'readwrite', options);
    const done = waitTransaction(tx);
    try {
      const [result] = await Promise.all([write(tx), done]);
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // A request failure may have already aborted the transaction.
      }
      await done.catch(() => {});
      throw error;
    }
  });
}

async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readonly');
  return idbReq<T[]>(tx.objectStore(storeName).getAll());
}

async function getOne<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readonly');
  return idbReq<T | undefined>(tx.objectStore(storeName).get(key));
}

async function putOne<T>(storeName: string, value: T): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).put(value);
  await waitTransaction(tx);
}

async function deleteOne(storeName: string, key: IDBValidKey): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).delete(key);
  await waitTransaction(tx);
}

function getBlobUrl(img: StoredImage): string {
  const existing = blobUrlCache.get(img.id);
  if (existing) return existing;
  const created = URL.createObjectURL(img.blob);
  blobUrlCache.set(img.id, created);
  return created;
}

function revokeBlobUrl(imageId: string): void {
  const existing = blobUrlCache.get(imageId);
  if (existing) {
    URL.revokeObjectURL(existing);
    blobUrlCache.delete(imageId);
  }
}

function revokeAllBlobUrls(): void {
  for (const id of Array.from(blobUrlCache.keys())) {
    revokeBlobUrl(id);
  }
}

async function getSingletonState(): Promise<StoredStateDoc> {
  const state = await getOne<StoredStateDoc>('state', 'singleton');
  if (state) return state;
  const fresh: StoredStateDoc = { key: 'singleton', basketIds: [], seeded: false };
  await putOne('state', fresh);
  return fresh;
}

async function saveSingletonState(state: StoredStateDoc): Promise<void> {
  await putOne('state', state);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isValidCoordinate(lng: unknown, lat: unknown): boolean {
  return isFiniteInRange(lng, -180, 180) && isFiniteInRange(lat, -90, 90);
}

const COORDINATE_QUARANTINE_VERSION = 1;

/** A stored row whose position is safe to hand to a map library. */
function hasUsableCoordinate(row: { wgsLng: number; wgsLat: number; coordinateQuarantine?: unknown }): boolean {
  return !row.coordinateQuarantine && isValidCoordinate(row.wgsLng, row.wgsLat);
}

/**
 * Legacy libraries written before coordinates were validated can hold positions MapLibre rejects
 * (`lng: 181, lat: 91`). Quarantine those rows instead of deleting or clamping them: the numbers
 * stay where they are, and every map-facing query skips the row until the user edits it.
 *
 * This runs on every launch (the places are already read for seeding, so the scan is free) so a
 * row that appears later -- restored by hand, written by an older build that was never upgraded --
 * is quarantined too, not only the ones present on the first launch after the hotfix.
 */
async function quarantineInvalidCoordinates(
  state: StoredStateDoc,
  places: StoredPlace[],
): Promise<StoredStateDoc> {
  const at = new Date().toISOString();
  let total = 0;
  let newlyQuarantined = 0;
  for (const place of places) {
    if (hasUsableCoordinate(place)) continue;
    total += 1;
    if (!place.coordinateQuarantine) {
      newlyQuarantined += 1;
      await putOne('places', {
        ...place,
        coordinateQuarantine: { lng: place.wgsLng, lat: place.wgsLat, at },
      });
    }
  }
  for (const departure of await getAll<StoredDeparture>('departures')) {
    if (hasUsableCoordinate(departure)) continue;
    total += 1;
    if (!departure.coordinateQuarantine) {
      newlyQuarantined += 1;
      await putOne('departures', {
        ...departure,
        coordinateQuarantine: { lng: departure.wgsLng, lat: departure.wgsLat, at },
      });
    }
  }
  const known = state.coordinateQuarantine;
  // Nothing new and the report is already on disk: leave the state alone.
  if (newlyQuarantined === 0 && known?.version === COORDINATE_QUARANTINE_VERSION && known.count === total) {
    return state;
  }
  const next: StoredStateDoc = {
    ...state,
    coordinateQuarantine: {
      version: COORDINATE_QUARANTINE_VERSION,
      count: total,
      // A row found later is news again, even if the first notice was already shown.
      notified: newlyQuarantined > 0 ? false : (known?.notified ?? false),
    },
  };
  await saveSingletonState(next);
  return next;
}

/** How many legacy rows were quarantined, and whether the user has already been told. */
export async function getCoordinateQuarantineReport(): Promise<{ count: number; notified: boolean }> {
  await ensureLocalInitialized();
  const state = await getSingletonState();
  return {
    count: state.coordinateQuarantine?.count ?? 0,
    notified: state.coordinateQuarantine?.notified ?? true,
  };
}

/** Remember that the one-time quarantine notice was shown, so it does not repeat every launch. */
export async function markCoordinateQuarantineNotified(): Promise<void> {
  const state = await getSingletonState();
  const quarantine = state.coordinateQuarantine;
  if (!quarantine || quarantine.notified) return;
  await saveSingletonState({ ...state, coordinateQuarantine: { ...quarantine, notified: true } });
}

function isValidIsoTimestamp(value: unknown): value is string {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Inspect image file magic bytes to verify genuine supported raster formats.
 * Returns the canonical MIME type or null when bytes are empty or unrecognized.
 */
export function detectImageMediaType(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 3) return null;

  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }

  // AVIF: ....ftypavif / ....ftypavis
  if (
    bytes.byteLength >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69 &&
    (bytes[11] === 0x66 || bytes[11] === 0x73)
  ) {
    return 'image/avif';
  }

  return null;
}

function normalizeValidatedLinks(
  rawLinks: unknown,
  errorCode: 'VALIDATION_ERROR' | 'INVALID_BACKUP',
  { strictTitleLength = false }: { strictTitleLength?: boolean } = {},
): LinkItem[] {
  if (rawLinks === undefined) return [];
  if (!Array.isArray(rawLinks)) {
    throw new ApiClientError(422, errorCode, '链接列表格式无效');
  }
  const result: LinkItem[] = [];
  for (const item of rawLinks) {
    if (!isPlainObject(item)) {
      throw new ApiClientError(422, errorCode, '链接项格式无效');
    }
    const safeUrl = sanitizeExternalUrl(item.url);
    if (!safeUrl) {
      throw new ApiClientError(422, errorCode, '链接包含不允许的协议，仅支持 http:// 或 https://');
    }
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (strictTitleLength && Array.from(title).length > MAX_LINK_TITLE_LENGTH) {
      throw new ApiClientError(422, errorCode, '链接标题最多 160 字');
    }
    const normalizedTitle = strictTitleLength ? title : title.slice(0, MAX_LINK_TITLE_LENGTH);
    result.push({ url: safeUrl, title: normalizedTitle || null });
  }
  return result;
}

function isSafeArchiveEntryPath(entryPath: string, isDir: boolean): boolean {
  if (!entryPath || entryPath.length > 256) return false;
  if (entryPath.startsWith('/') || entryPath.startsWith('\\')) return false;
  if (entryPath.includes('\\') || /[\u0000-\u001f\u007f]/.test(entryPath)) return false;
  if (/^[a-zA-Z]:/.test(entryPath)) return false;

  if (isDir) {
    return entryPath === 'images/';
  }

  const segments = entryPath.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return false;
  }
  if (entryPath === 'manifest.json' || entryPath === 'data.json') {
    return true;
  }
  return segments.length === 2 && segments[0] === 'images';
}

function getDeclaredUncompressedSize(entry: JSZip.JSZipObject): number {
  const internal = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
  const size = internal?.uncompressedSize;
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : 0;
}

async function seedDemoDatasetUnlocked(): Promise<void> {
  const [existingPlaces, existingCollections, existingDepartures, existingRoutes, state] =
    await Promise.all([
      getAll<StoredPlace>('places'),
      getAll<StoredCollection>('collections'),
      getAll<StoredDeparture>('departures'),
      getAll<StoredRoute>('routes'),
      getSingletonState(),
    ]);

  const wasEmpty =
    existingPlaces.length === 0 &&
    existingCollections.length === 0 &&
    existingRoutes.length === 0;

  const existingPlaceMap = new Map(existingPlaces.map((p) => [p.id, p]));
  const existingCollectionMap = new Map(existingCollections.map((c) => [c.id, c]));
  const existingDepartureIds = new Set(existingDepartures.map((d) => d.id));
  const existingRouteIds = new Set(existingRoutes.map((r) => r.id));

  const now = new Date().toISOString();
  const placesToPut: StoredPlace[] = [];
  const imagesToPut: StoredImage[] = [];

  for (const seed of DEMO_SEED_PLACES) {
    const existing = existingPlaceMap.get(seed.id);
    if (existing) {
      // Idempotent merge: keep active user edits intact; revive soft-deleted demo item without overwriting fields.
      if (existing.deletedAt !== null) {
        placesToPut.push({
          ...existing,
          deletedAt: null,
          updatedAt: now,
        });
      }
      continue;
    }

    const cover = await generateDemoCoverBlob(seed.coverPalette, seed.name, seed.coverLabel);
    const imageIds: string[] = [];
    if (cover.blob.size > 0) {
      const coverId = generateUuid();
      imagesToPut.push({
        id: coverId,
        placeId: seed.id,
        blob: cover.blob,
        mediaType: cover.blob.type || 'image/webp',
        width: cover.width,
        height: cover.height,
        byteSize: cover.blob.size,
        createdAt: now,
      });
      imageIds.push(coverId);
    }

    placesToPut.push({
      id: seed.id,
      name: seed.name,
      wgsLng: seed.wgsLng,
      wgsLat: seed.wgsLat,
      address: seed.address,
      province: seed.province,
      city: seed.city,
      district: seed.district,
      adcode: seed.adcode,
      category: seed.category,
      additionalCategories: [...seed.additionalCategories],
      tags: [...seed.tags],
      status: seed.status,
      accessStatus: seed.accessStatus,
      accessInfoDate: seed.accessInfoDate,
      note: seed.note,
      transportNote: seed.transportNote,
      links: sanitizeLinkItems(seed.links).links,
      imageIds,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  const demoPlaceIds = DEMO_SEED_PLACES.map((seed) => seed.id);
  const existingDemoCol = existingCollectionMap.get(DEMO_COLLECTION_ID);
  const mergedDemoColPlaceIds = existingDemoCol
    ? Array.from(new Set([...existingDemoCol.placeIds, ...demoPlaceIds]))
    : demoPlaceIds;
  const demoCollectionToPut: StoredCollection = {
    id: DEMO_COLLECTION_ID,
    name: DEMO_COLLECTION_NAME,
    placeIds: mergedDemoColPlaceIds,
    updatedAt: now,
  };

  const demoDepartureToPut: StoredDeparture | null = existingDepartureIds.has(DEMO_DEPARTURE_ID)
    ? null
    : {
        id: DEMO_DEPARTURE_ID,
        name: '解放碑地铁站',
        wgsLng: 106.5772,
        wgsLat: 29.5572,
        updatedAt: now,
      };

  const demoRouteToPut: StoredRoute | null = existingRouteIds.has(DEMO_ROUTE_ID)
    ? null
    : {
        id: DEMO_ROUTE_ID,
        name: '周末南岸城市探索线',
        draft: {
          mode: 'transit',
          origin: {
            kind: 'pin',
            name: '解放碑地铁站',
            coordinate: { lng: 106.5772, lat: 29.5572, coordinateSystem: 'WGS84' },
          },
          stopIds: [DEMO_SEED_PLACES[0].id, DEMO_SEED_PLACES[1].id, DEMO_SEED_PLACES[2].id],
          endKind: 'last_stop',
          destination: null,
        },
        completedStopIds: [DEMO_SEED_PLACES[1].id],
        createdAt: now,
        updatedAt: now,
      };

  const nextState: StoredStateDoc = {
    key: 'singleton',
    basketIds:
      wasEmpty && state.basketIds.length === 0
        ? [DEMO_SEED_PLACES[0].id, DEMO_SEED_PLACES[2].id]
        : state.basketIds,
    seeded: true,
    seedVersion: DEMO_SEED_VERSION,
  };

  // Single atomic readwrite transaction across all 6 stores (never clears existing user data).
  const db = await openDb();
  const tx = db.transaction([...LIBRARY_STORE_NAMES], 'readwrite');
  const placeStore = tx.objectStore('places');
  const imageStore = tx.objectStore('images');
  const collectionStore = tx.objectStore('collections');
  const departureStore = tx.objectStore('departures');
  const routeStore = tx.objectStore('routes');
  const stateStore = tx.objectStore('state');

  for (const img of imagesToPut) imageStore.put(img);
  for (const place of placesToPut) placeStore.put(place);
  collectionStore.put(demoCollectionToPut);
  if (demoDepartureToPut) departureStore.put(demoDepartureToPut);
  if (demoRouteToPut) routeStore.put(demoRouteToPut);
  stateStore.put(nextState);

  await waitTransaction(tx);
}

/**
 * Non-destructively merge curated Chongqing demo places into an independent
 * collection ("示例 · 重庆") with idempotent deduplication.
 * Never overwrites or deletes existing user places, collections, departures, routes, images, or pins.
 */
export async function seedDemoDataset(): Promise<void> {
  return withStoreLock(seedDemoDatasetUnlocked);
}

export const importDemoDataset = seedDemoDataset;

/**
 * Destructively reset the local library and draft inbox in a single transaction.
 * Intended only for explicit danger-zone actions guarded by secondary confirmation in UI.
 */
export async function resetLocalLibrary(
  options: { reseedDemo?: boolean } = {},
): Promise<void> {
  return withStoreLock(async () => {
    const db = await openDb();
    const storeNames = [...LIBRARY_STORE_NAMES, ...DRAFT_STORE_NAMES];
    const tx = db.transaction(storeNames, 'readwrite');
    for (const name of storeNames) tx.objectStore(name).clear();
    tx.objectStore('state').put({
      key: 'singleton',
      basketIds: [],
      seeded: true,
      seedVersion: DEMO_SEED_VERSION,
    } satisfies StoredStateDoc);
    await waitTransaction(tx);

    revokeAllBlobUrls();
    savePinnedPlaceIds([]);
    saveSavedPlaceOrder([]);

    if (options.reseedDemo) {
      await seedDemoDatasetUnlocked();
    }
  });
}

export async function clearAllLocalData(): Promise<void> {
  return resetLocalLibrary({ reseedDemo: false });
}

export async function ensureLocalInitialized(): Promise<void> {
  if (initPromise) return initPromise;
  const run = (async () => {
    const state = await getSingletonState();
    const existingPlaces = await getAll<StoredPlace>('places');
    if (!state.seeded && existingPlaces.length === 0) {
      if (!isNativeApp()) {
        // Web public demo: auto-seed curated Chongqing demo places on first visit.
        await seedDemoDataset();
      } else {
        // Native Android APK: start clean for user's own private collection.
        await saveSingletonState({
          key: 'singleton',
          basketIds: [],
          seeded: true,
          seedVersion: DEMO_SEED_VERSION,
        });
      }
    } else if (!isNativeApp() && (state.seedVersion ?? 1) < DEMO_SEED_VERSION) {
      // Incrementally merge newly added demo places without overwriting user data.
      await seedDemoDataset();
    }
    // Runs after the reads above: an upgrade keeps rows written by older builds, and those may
    // hold positions the vector map rejects.
    await quarantineInvalidCoordinates(await getSingletonState(), existingPlaces);
  })().catch((err) => {
    if (initPromise === run) initPromise = null;
    throw err;
  });
  initPromise = run;
  return run;
}

async function resolvePlaceImages(place: StoredPlace): Promise<PlaceImage[]> {
  const result: PlaceImage[] = [];
  for (const imgId of place.imageIds) {
    const img = await getOne<StoredImage>('images', imgId);
    if (!img) continue;
    const resolvedMediaType = (img.mediaType || img.blob.type || 'image/webp') as PlaceImage['mediaType'];
    result.push({
      id: img.id,
      url: getBlobUrl(img),
      mediaType: resolvedMediaType,
      width: img.width,
      height: img.height,
      byteSize: img.byteSize,
      createdAt: img.createdAt,
    });
  }
  return result;
}

async function toPlaceSummary(place: StoredPlace): Promise<PlaceSummary> {
  const wgs = { lng: place.wgsLng, lat: place.wgsLat, coordinateSystem: 'WGS84' as const };
  const gcj = toAmapGcj02(wgs);
  let coverImageUrl: string | null = null;
  if (place.imageIds.length > 0) {
    const first = await getOne<StoredImage>('images', place.imageIds[0]);
    if (first) coverImageUrl = getBlobUrl(first);
  }
  return {
    id: place.id,
    name: place.name,
    coordinate: wgs,
    amapCoordinate: gcj,
    address: place.address,
    category: place.category,
    additionalCategories: place.additionalCategories,
    tags: place.tags,
    status: place.status,
    accessStatus: place.accessStatus,
    coverImageUrl,
    updatedAt: place.updatedAt,
  };
}

async function toPlaceDetail(place: StoredPlace): Promise<PlaceDetail> {
  const summary = await toPlaceSummary(place);
  const images = await resolvePlaceImages(place);
  return {
    ...summary,
    province: place.province,
    city: place.city,
    district: place.district,
    adcode: place.adcode,
    accessInfoDate: place.accessInfoDate,
    note: place.note,
    transportNote: place.transportNote,
    links: place.links,
    images,
    createdAt: place.createdAt,
  };
}

function buildStoredPlace(payload: PlaceCreatePayload): StoredPlace {
  if (!isValidCoordinate(payload.coordinate?.lng, payload.coordinate?.lat)) {
    throw new ApiClientError(422, 'VALIDATION_ERROR', '地点坐标无效');
  }
  const safeLinks = normalizeValidatedLinks(payload.links, 'VALIDATION_ERROR');
  const wgs = toWgs84(payload.coordinate);
  const now = new Date().toISOString();
  return {
    id: generateUuid(),
    name: payload.name.trim(),
    wgsLng: wgs.lng,
    wgsLat: wgs.lat,
    address: payload.address?.trim() || null,
    province: payload.province?.trim() || null,
    city: payload.city?.trim() || null,
    district: payload.district?.trim() || null,
    adcode: payload.adcode?.trim() || null,
    category: payload.category?.trim() || null,
    additionalCategories: (payload.additionalCategories ?? []).filter(Boolean),
    tags: (payload.tags ?? []).filter(Boolean),
    status: payload.status ?? 'want_to_go',
    accessStatus: payload.accessStatus ?? 'unknown',
    accessInfoDate: payload.accessInfoDate?.trim() || null,
    note: payload.note?.trim() || null,
    transportNote: payload.transportNote?.trim() || null,
    links: safeLinks,
    imageIds: [],
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

type DraftMergePatch = Pick<PlacePatchPayload, 'note' | 'tags' | 'links'>;

// Use the same limits as the PlacePatch API so the approved additions can be
// applied to either local or private server places without truncating them.
export function buildDraftMergePatch(
  existing: Pick<PlaceDetail, 'note' | 'tags' | 'links'>,
  delta: PlacePatchPayload,
): DraftMergePatch {
  const patch: DraftMergePatch = {};
  const addition = delta.note?.trim();
  const originalNote = existing.note ?? '';
  if (addition && !('\n\n' + originalNote.trim() + '\n\n').includes('\n\n' + addition + '\n\n')) {
    const note = originalNote ? originalNote + '\n\n' + addition : addition;
    if (Array.from(note).length > 10_000) {
      throw new ApiClientError(422, 'VALIDATION_ERROR', '合并后的备注最多 10,000 字');
    }
    patch.note = note;
  }

  const tags = [...existing.tags];
  const seenTags = new Set(tags.map((tag) => tag.trim()));
  for (const rawTag of delta.tags ?? []) {
    const tag = rawTag.trim();
    if (!tag || seenTags.has(tag)) continue;
    if (Array.from(tag).length > 64) {
      throw new ApiClientError(422, 'VALIDATION_ERROR', '每个标签最多 64 字');
    }
    seenTags.add(tag);
    tags.push(tag);
  }
  if (tags.length > existing.tags.length) {
    if (tags.length > 50) throw new ApiClientError(422, 'VALIDATION_ERROR', '每个地点最多有 50 个标签');
    patch.tags = tags;
  }

  const links = [...existing.links];
  for (const link of normalizeValidatedLinks(delta.links, 'VALIDATION_ERROR', { strictTitleLength: true })) {
    if (!links.some((current) => current.url.trim() === link.url)) links.push(link);
  }
  if (links.length > existing.links.length) {
    if (links.length > 50) throw new ApiClientError(422, 'VALIDATION_ERROR', '每个地点最多有 50 个链接');
    patch.links = links;
  }
  return patch;
}

async function getActiveStoredPlace(store: IDBObjectStore, placeId: string): Promise<StoredPlace> {
  const place = await idbReq<StoredPlace | undefined>(store.get(placeId));
  if (!place || place.deletedAt) {
    throw new ApiClientError(404, 'NOT_FOUND', '找不到对应地点');
  }
  return place;
}

function getDraftKey(id: string): number | null {
  const key = Number(id);
  return Number.isSafeInteger(key) && key > 0 && String(key) === id ? key : null;
}

async function requireDraft(store: IDBObjectStore, id: string): Promise<StoredDraft> {
  const key = getDraftKey(id);
  const draft = key === null ? undefined : await idbReq<StoredDraft | undefined>(store.get(key));
  if (!draft) throw new ApiClientError(404, 'NOT_FOUND', '找不到待确认草稿');
  return draft;
}

function requireDraftReady(draft: StoredDraft): void {
  if (draft.remotePending) {
    throw new ApiClientError(409, 'REQUEST_ERROR', '这条草稿的保存结果待核对');
  }
}

function updateStoredDraft(
  id: string,
  update: (draft: StoredDraft) => void,
  options?: IDBTransactionOptions,
): Promise<void> {
  return writeLocalTransaction('drafts', async (tx) => {
    const store = tx.objectStore('drafts');
    const draft = await requireDraft(store, id);
    update(draft);
    store.put(draft);
  }, options);
}

export const draftInbox = {
  async receive(batch: DraftBatch, origin: DraftOrigin): Promise<number> {
    const { items } = validateDraftBatch(batch);
    const storedOrigin: DraftOrigin = origin.kind === 'relay'
      ? {
        kind: 'relay',
        relayUrl: origin.relayUrl,
        batchId: origin.batchId,
        senderId: origin.senderId,
        ...(origin.senderName ? { senderName: origin.senderName } : {}),
        receivedAt: origin.receivedAt,
      }
      : { kind: origin.kind };
    const stores = storedOrigin.kind === 'relay' ? ['drafts', 'draftReceipts'] : 'drafts';
    // The caller may acknowledge the relay only after durable local receipt.
    return writeLocalTransaction(stores, async (tx) => {
      const now = Date.now();
      if (storedOrigin.kind === 'relay') {
        const receipts = tx.objectStore('draftReceipts');
        const { relayUrl, batchId } = storedOrigin;
        const previous = await idbReq<StoredDraftReceipt | undefined>(receipts.get([relayUrl, batchId]));
        if (previous && previous.retainedUntil > now) return 0;
        const expired = await idbReq(receipts.index('retainedUntil').getAllKeys(IDBKeyRange.upperBound(now)));
        for (const key of expired) receipts.delete(key);
        receipts.put({
          relayUrl,
          batchId,
          retainedUntil: now + DRAFT_RECEIPT_RETENTION_MS,
        } satisfies StoredDraftReceipt);
      }
      const drafts = tx.objectStore('drafts');
      const createdAt = new Date(now).toISOString();
      for (const item of items) {
        drafts.add({ item, origin: storedOrigin, createdAt } satisfies Omit<StoredDraft, 'id'>);
      }
      return items.length;
    }, { durability: 'strict' });
  },

  async list(): Promise<InboxDraft[]> {
    const drafts = await getAll<StoredDraft>('drafts');
    return drafts.map((draft) => ({ ...draft, id: String(draft.id) }));
  },

  async edit(id: string, item: DraftItem): Promise<void> {
    const validated = validateDraftItem(item);
    await updateStoredDraft(id, (draft) => {
      draft.item = validated;
      delete draft.selectedCoordinate;
    });
  },

  async selectCoordinate(id: string, coordinate: CoordinateInput | null): Promise<void> {
    if (coordinate && (!isValidCoordinate(coordinate.lng, coordinate.lat)
      || (coordinate.coordinateSystem !== 'WGS84' && coordinate.coordinateSystem !== 'GCJ02'))) {
      throw new ApiClientError(422, 'VALIDATION_ERROR', '地点坐标无效');
    }
    await updateStoredDraft(id, (draft) => {
      if (coordinate) {
        draft.selectedCoordinate = {
          lng: coordinate.lng,
          lat: coordinate.lat,
          coordinateSystem: coordinate.coordinateSystem,
        };
      } else {
        delete draft.selectedCoordinate;
      }
    });
  },

  async markRemotePending(id: string, pending: boolean): Promise<void> {
    await updateStoredDraft(id, (draft) => {
      if (pending) {
        requireDraftReady(draft);
        draft.remotePending = true;
      } else {
        delete draft.remotePending;
      }
    }, { durability: 'strict' });
  },

  async discard(id: string): Promise<void> {
    const key = getDraftKey(id);
    if (key !== null) await withStoreLock(() => deleteOne('drafts', key));
  },

  async commitPlace(id: string, payload: PlaceCreatePayload): Promise<PlaceDetail> {
    await ensureLocalInitialized();
    const place = await writeLocalTransaction(['drafts', 'places'], async (tx) => {
      const drafts = tx.objectStore('drafts');
      const draft = await requireDraft(drafts, id);
      requireDraftReady(draft);
      const record = buildStoredPlace(payload);
      tx.objectStore('places').add(record);
      drafts.delete(draft.id);
      return record;
    });
    return toPlaceDetail(place);
  },

  async mergePlace(id: string, placeId: string, delta: PlacePatchPayload): Promise<PlaceDetail> {
    await ensureLocalInitialized();
    const place = await writeLocalTransaction(['drafts', 'places'], async (tx) => {
      const drafts = tx.objectStore('drafts');
      const places = tx.objectStore('places');
      const draft = await requireDraft(drafts, id);
      requireDraftReady(draft);
      const existing = await getActiveStoredPlace(places, placeId);
      const patch = buildDraftMergePatch(existing, delta);
      const next = Object.keys(patch).length
        ? { ...existing, ...patch, updatedAt: new Date().toISOString() }
        : existing;
      if (next !== existing) places.put(next);
      drafts.delete(draft.id);
      return next;
    });
    return toPlaceDetail(place);
  },

  async getRelay(): Promise<RelayConfig | null> {
    const config = await getOne<RelayConfig>('draftRelay', 'singleton');
    return config ? { relayUrl: config.relayUrl, receiverToken: config.receiverToken } : null;
  },

  async setRelay(config: RelayConfig | null): Promise<void> {
    await withStoreLock(async () => {
      if (config) {
        const { relayUrl, receiverToken } = config;
        await putOne('draftRelay', { key: 'singleton', relayUrl, receiverToken });
      } else {
        await deleteOne('draftRelay', 'singleton');
      }
    });
  },
};

async function compressImageFile(
  file: File,
  detectedMediaType: string,
): Promise<{ blob: Blob; mediaType: string; width: number; height: number }> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      blob: file,
      mediaType: file.type || detectedMediaType,
      width: 1,
      height: 1,
    };
  }
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new ApiClientError(422, 'INVALID_IMAGE', '无法读取所选图片文件'));
      el.src = bitmapUrl;
    });
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 600) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, mediaType: file.type || detectedMediaType, width, height };
    }
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve) => {
      canvas.toBlob(
        (res) => resolve(res ?? file),
        'image/webp',
        0.84,
      );
    });
    const mediaType = blob === file ? file.type || detectedMediaType : blob.type || 'image/webp';
    return { blob, mediaType, width, height };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function resolveRouteEndpoint(
  endpoint: RouteDraft['origin'],
  placeMap: Map<string, StoredPlace>,
): RouteLocation {
  if (endpoint.kind === 'pin') {
    const gcj = toAmapGcj02(endpoint.coordinate);
    return {
      endpoint,
      name: endpoint.name,
      amapCoordinate: gcj,
    };
  }
  const found = placeMap.get(endpoint.placeId);
  if (!found || found.deletedAt) {
    return {
      endpoint,
      name: '已删除地点',
      amapCoordinate: null,
    };
  }
  const gcj = toAmapGcj02({
    lng: found.wgsLng,
    lat: found.wgsLat,
    coordinateSystem: 'WGS84',
  });
  return {
    endpoint,
    name: found.name,
    amapCoordinate: gcj,
  };
}

export function localExtractAndParseLink(text: string): LinkParseResult {
  const urlMatch = text.match(/https?:\/\/[^\s"'<>）)】]+/i);
  const rawUrl = urlMatch ? urlMatch[0].replace(/[.,;!?，。！？]+$/, '') : null;
  const url = rawUrl ? sanitizeExternalUrl(rawUrl) : null;
  const cleaned = text
    .replace(/https?:\/\/[^\s"'<>）)】]+/gi, ' ')
    .replace(/复制打开小红书|小红书|抖音|大众点评|打开看看|点击链接/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const bracketTitle = cleaned.match(/[「【《]([^」】》]{2,40})[」】》]/)?.[1]?.trim() || null;
  const firstSentence = cleaned.split(/[。！？!\n|｜]/)[0]?.trim() || '';
  const rawTitle = bracketTitle || (firstSentence.length >= 2 ? firstSentence : null);
  const strippedTitle = rawTitle
    ? rawTitle
        .replace(/#[^\s#「」【】《》()（）[\],，。！？!?；;：:]{1,16}#?/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-–—·•,，、;；:：|｜/]+|[\s\-–—·•,，、;；:：|｜/]+$/g, '')
        .trim()
    : '';
  const resolvedTitle = strippedTitle || rawTitle;
  const title = resolvedTitle ? resolvedTitle.slice(0, 42) : null;

  const textWithoutUrls = text.replace(/https?:\/\/[^\s"'<>）)】]+/gi, ' ');
  const hashTags = Array.from(
    textWithoutUrls.matchAll(/#([^\s#「」【】《》()（）[\],，。！？!?；;：:]{1,16})/g),
  ).map((m) => m[1]);
  let suggestedCategory: string | null = null;
  if (/废墟|废弃|烂尾|荒废/.test(text)) suggestedCategory = '废墟';
  else if (/厂|工业|矿|窑|电站|仓库/.test(text)) suggestedCategory = '工业遗址';
  else if (/公园|植物园|湿地/.test(text)) suggestedCategory = '公园';
  else if (/机位|拍照|摄影|日落|蓝调/.test(text)) suggestedCategory = '摄影点';
  else if (/博物|美术馆/.test(text)) suggestedCategory = '博物馆';
  else if (/展/.test(text)) suggestedCategory = '展览';
  else if (/咖啡|小店|书店/.test(text)) suggestedCategory = '店铺';
  else if (/建筑|老街|塔|桥/.test(text)) suggestedCategory = '建筑';

  return {
    url,
    title,
    suggestedName: title,
    suggestedAddress: null,
    suggestedCategory,
    suggestedTags: Array.from(new Set(hashTags)).slice(0, 6),
    suggestedNote: cleaned && cleaned !== title ? cleaned.slice(0, 300) : null,
    aiEnhanced: false,
  };
}

async function postGatewayJson<T>(
  path: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const base = resolveGatewayBaseUrl();
  const url = `${base}${path}`;

  if (isNativeApp()) {
    const res = await CapacitorHttp.post({
      url,
      headers: { 'Content-Type': 'application/json' },
      data: body,
      connectTimeout: 8000,
      readTimeout: 10000,
    });
    const parsed =
      typeof res.data === 'string'
        ? (() => {
            try {
              return JSON.parse(res.data);
            } catch {
              return {};
            }
          })()
        : (res.data ?? {});
    if (res.status < 200 || res.status >= 300) {
      const errObj = (parsed as { error?: { code?: string; message?: string } })?.error;
      throw new ApiClientError(
        res.status,
        (errObj?.code as ApiClientError['code']) || 'UNKNOWN_ERROR',
        errObj?.message || `HTTP ${res.status}`,
      );
    }
    return parsed as T;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      signal,
    });
  } catch (err) {
    if (
      signal?.aborted ||
      (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError')
    ) {
      throw err;
    }
    throw new ApiClientError(0, 'NETWORK_ERROR', '无法连接远程网关服务');
  }
  const ct = response.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await response.json() : {};
  if (!response.ok) {
    const errObj = (data as { error?: { code?: string; message?: string } })?.error;
    throw new ApiClientError(
      response.status,
      (errObj?.code as ApiClientError['code']) || 'UNKNOWN_ERROR',
      errObj?.message || `HTTP ${response.status}`,
    );
  }
  return data as T;
}

export function setCachedServerMapConfig(cfg: MapConfig | null): void {
  serverMapConfigCache = cfg;
}

function getLocalAmapSdk(config: ReturnType<typeof loadLocalAmapConfig>): MapConfig['sdk'] {
  if (!hasLocalAmapJsKey(config)) return null;
  return { version: '2.0', key: config.webJsKey, securityProxyPath: '/_AMapService' };
}

export function getLocalMapEngineStatus(): LocalMapEngineStatus {
  const localCfg = loadLocalAmapConfig();
  if (localCfg.preferredEngine === 'open') {
    return {
      preferredEngine: 'open',
      activeEngine: 'open',
      usingLocalKey: false,
      usingServerSdk: false,
      missingForcedAmapKey: false,
    };
  }
  if (hasLocalAmapJsKey(localCfg)) {
    return {
      preferredEngine: localCfg.preferredEngine,
      activeEngine: 'amap',
      usingLocalKey: true,
      usingServerSdk: false,
      missingForcedAmapKey: false,
    };
  }
  if (!isNativeApp() && !hasExplicitlyClearedAmapKeys() && serverMapConfigCache?.sdk) {
    return {
      preferredEngine: localCfg.preferredEngine,
      activeEngine: 'amap',
      usingLocalKey: false,
      usingServerSdk: true,
      missingForcedAmapKey: false,
    };
  }
  return {
    preferredEngine: localCfg.preferredEngine,
    activeEngine: 'open',
    usingLocalKey: false,
    usingServerSdk: false,
    missingForcedAmapKey: localCfg.preferredEngine === 'amap',
  };
}

function validateCoordinateObject(raw: unknown, label: string): { lng: number; lat: number } {
  if (!isPlainObject(raw)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', `${label}缺少有效坐标`);
  }
  const lng = raw.lng;
  const lat = raw.lat;
  const cs = raw.coordinateSystem;
  if (
    !isFiniteInRange(lng, -180, 180) ||
    !isFiniteInRange(lat, -90, 90) ||
    (cs !== 'WGS84' && cs !== 'GCJ02')
  ) {
    throw new ApiClientError(422, 'INVALID_BACKUP', `${label}坐标格式或范围无效`);
  }
  const wgs = toWgs84({ lng, lat, coordinateSystem: cs });
  return { lng: wgs.lng, lat: wgs.lat };
}

function validateRouteEndpointPayload(
  raw: unknown,
  placeIds: Set<string>,
  label: string,
): RouteDraft['origin'] {
  if (!isPlainObject(raw)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', `${label}格式无效`);
  }
  if (raw.kind === 'place') {
    if (!isNonEmptyString(raw.placeId) || !placeIds.has(raw.placeId)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `${label}引用了不存在的地点`);
    }
    return { kind: 'place', placeId: raw.placeId };
  }
  if (raw.kind === 'pin') {
    if (!isNonEmptyString(raw.name)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `${label}缺少名称`);
    }
    if (!isPlainObject(raw.coordinate)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `${label}缺少有效坐标`);
    }
    const { lng, lat, coordinateSystem } = raw.coordinate;
    if (
      !isFiniteInRange(lng, -180, 180) ||
      !isFiniteInRange(lat, -90, 90) ||
      (coordinateSystem !== 'WGS84' && coordinateSystem !== 'GCJ02')
    ) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `${label}坐标无效`);
    }
    return {
      kind: 'pin',
      name: raw.name.trim(),
      coordinate: { lng, lat, coordinateSystem },
    };
  }
  throw new ApiClientError(422, 'INVALID_BACKUP', `${label}类型无效`);
}

function validateUniquePlaceIdList(
  raw: unknown,
  placeIds: Set<string>,
  label: string,
): string[] {
  if (!Array.isArray(raw)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', `${label}必须为数组`);
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of raw) {
    if (!isNonEmptyString(id)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `${label}包含无效地点 ID`);
    }
    if (seen.has(id)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `${label}存在重复地点 ID`);
    }
    if (!placeIds.has(id)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `${label}引用了不存在的地点`);
    }
    seen.add(id);
    result.push(id);
  }
  return result;
}

function parseJsonObjectSafe(text: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiClientError(422, 'INVALID_BACKUP', `${label} 不是有效的 JSON`);
  }
  if (!isPlainObject(parsed)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', `${label} 根结构必须为对象`);
  }
  return parsed;
}

/**
 * Phase 1 full backup verification. Reads the archive once, checks every table,
 * primary key, foreign key, path safety, attachment magic bytes, URL allowlist,
 * and size caps without touching IndexedDB or localStorage.
 */
async function parseAndValidateBackupZip(
  file: File,
  expectedSha256?: string,
): Promise<ValidatedBackupBundle> {
  if (file.size > MAX_BACKUP_BYTES) {
    throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '备份文件超过 256 MiB 上限');
  }

  const buffer = await file.arrayBuffer();
  if (buffer.byteLength > MAX_BACKUP_BYTES) {
    throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '备份文件超过 256 MiB 上限');
  }

  const hash = await sha256Hex(buffer);
  if (expectedSha256 !== undefined && hash !== expectedSha256) {
    throw new ApiClientError(409, 'BACKUP_MISMATCH', '备份文件已变化，请重新校验');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new ApiClientError(422, 'INVALID_BACKUP', '不是有效的 ZIP 备份文件');
  }

  const allEntries = Object.values(zip.files);
  let declaredTotalUncompressed = 0;
  for (const entry of allEntries) {
    if (!isSafeArchiveEntryPath(entry.name, entry.dir)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `备份包包含非法文件路径：${entry.name}`);
    }
    declaredTotalUncompressed += getDeclaredUncompressedSize(entry);
    if (declaredTotalUncompressed > MAX_BACKUP_BYTES) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '备份包解压总大小超过 256 MiB 上限');
    }
  }

  const manifestEntry = zip.file('manifest.json');
  const dataEntry = zip.file('data.json');
  if (!manifestEntry || manifestEntry.dir || !dataEntry || dataEntry.dir) {
    throw new ApiClientError(422, 'INVALID_BACKUP', '备份包缺少 manifest.json 或 data.json');
  }

  let actualUncompressedBytes = 0;
  const readBoundedBytes = async (
    entry: JSZip.JSZipObject,
    maxEntryBytes: number,
    label: string,
  ): Promise<Uint8Array> => {
    const declared = getDeclaredUncompressedSize(entry);
    if (declared > maxEntryBytes || actualUncompressedBytes + declared > MAX_BACKUP_BYTES) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', `${label} 超出体积上限`);
    }
    const bytes = await entry.async('uint8array');
    if (bytes.byteLength > maxEntryBytes) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', `${label} 超出体积上限`);
    }
    actualUncompressedBytes += bytes.byteLength;
    if (actualUncompressedBytes > MAX_BACKUP_BYTES) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '备份包解压总大小超过 256 MiB 上限');
    }
    return bytes;
  };

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let manifestText: string;
  let dataText: string;
  try {
    manifestText = decoder.decode(
      await readBoundedBytes(manifestEntry, MAX_MANIFEST_JSON_BYTES, 'manifest.json'),
    );
    dataText = decoder.decode(
      await readBoundedBytes(dataEntry, MAX_DATA_JSON_BYTES, 'data.json'),
    );
  } catch (err) {
    if (err instanceof ApiClientError) throw err;
    throw new ApiClientError(422, 'INVALID_BACKUP', '备份元数据 UTF-8 编码无效');
  }

  const manifest = parseJsonObjectSafe(manifestText, 'manifest.json');
  const data = parseJsonObjectSafe(dataText, 'data.json');

  let archiveKind: 'standard' | 'legacy';
  let formatVersion: 1 | 2 | 3 | 4;
  if ('formatVersion' in manifest) {
    const ver = manifest.formatVersion;
    if (ver !== 1 && ver !== 2 && ver !== 3 && ver !== 4) {
      throw new ApiClientError(422, 'BACKUP_VERSION_UNSUPPORTED', '不支持的备份包格式版本');
    }
    archiveKind = 'standard';
    formatVersion = ver;
  } else if ('format' in manifest) {
    if (manifest.format !== LEGACY_LOCAL_BACKUP_FORMAT) {
      throw new ApiClientError(422, 'BACKUP_VERSION_UNSUPPORTED', '不支持的备份包格式版本');
    }
    archiveKind = 'legacy';
    formatVersion = 3;
  } else {
    throw new ApiClientError(422, 'INVALID_BACKUP', '备份清单缺少格式版本字段');
  }

  if (!isValidIsoTimestamp(manifest.createdAt)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', '备份清单时间戳无效');
  }

  // Table 1: places
  if (!Array.isArray(data.places)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', '备份缺少 places 表');
  }
  if (data.places.length > MAX_PLACES_LIMIT) {
    throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '备份地点数量超过 20,000 条上限');
  }

  const placeIds = new Set<string>();
  const places: StoredPlace[] = [];
  const legacyDeclaredPlaceImageIds = new Map<string, string[]>();

  for (let i = 0; i < data.places.length; i += 1) {
    const raw = data.places[i];
    if (!isPlainObject(raw)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条地点记录格式无效`);
    }
    if (!isNonEmptyString(raw.id) || raw.id.trim().length > 128) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条地点记录缺少有效主键 ID`);
    }
    const id = raw.id.trim();
    if (placeIds.has(id)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `备份存在重复的地点主键 ID：${id}`);
    }
    if (!isNonEmptyString(raw.name)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 缺少有效名称`);
    }

    let wgsLng: number;
    let wgsLat: number;
    if (archiveKind === 'standard') {
      const coord = validateCoordinateObject(raw.coordinate, `地点 ${id}`);
      wgsLng = coord.lng;
      wgsLat = coord.lat;
    } else {
      if (!isFiniteInRange(raw.wgsLng, -180, 180) || !isFiniteInRange(raw.wgsLat, -90, 90)) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 坐标无效`);
      }
      wgsLng = raw.wgsLng;
      wgsLat = raw.wgsLat;
    }

    if (raw.status !== 'want_to_go' && raw.status !== 'visited' && raw.status !== 'on_hold') {
      throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 的状态字段无效`);
    }
    if (
      raw.accessStatus !== 'unknown' &&
      raw.accessStatus !== 'allowed' &&
      raw.accessStatus !== 'blocked'
    ) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 的可达性状态无效`);
    }
    if (!isValidIsoTimestamp(raw.createdAt) || !isValidIsoTimestamp(raw.updatedAt)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 的时间字段无效`);
    }
    if (raw.deletedAt !== null && raw.deletedAt !== undefined && !isValidIsoTimestamp(raw.deletedAt)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 的删除时间字段无效`);
    }

    const additionalCategories = raw.additionalCategories ?? [];
    const tags = raw.tags ?? [];
    if (
      !Array.isArray(additionalCategories) ||
      !additionalCategories.every((v) => typeof v === 'string')
    ) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 的附加分类格式无效`);
    }
    if (!Array.isArray(tags) || !tags.every((v) => typeof v === 'string')) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 的标签格式无效`);
    }

    const links = normalizeValidatedLinks(raw.links, 'INVALID_BACKUP');

    if (archiveKind === 'legacy') {
      const rawImgIds = raw.imageIds ?? [];
      if (!Array.isArray(rawImgIds) || !rawImgIds.every((v) => isNonEmptyString(v))) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${id} 的图片引用列表无效`);
      }
      legacyDeclaredPlaceImageIds.set(id, rawImgIds.map((v) => v.trim()));
    }

    placeIds.add(id);
    places.push({
      id,
      name: raw.name.trim(),
      wgsLng,
      wgsLat,
      address: typeof raw.address === 'string' && raw.address.trim() ? raw.address.trim() : null,
      province: typeof raw.province === 'string' && raw.province.trim() ? raw.province.trim() : null,
      city: typeof raw.city === 'string' && raw.city.trim() ? raw.city.trim() : null,
      district: typeof raw.district === 'string' && raw.district.trim() ? raw.district.trim() : null,
      adcode: typeof raw.adcode === 'string' && raw.adcode.trim() ? raw.adcode.trim() : null,
      category: typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : null,
      additionalCategories: additionalCategories.filter(Boolean),
      tags: tags.filter(Boolean),
      status: raw.status,
      accessStatus: raw.accessStatus,
      accessInfoDate:
        typeof raw.accessInfoDate === 'string' && raw.accessInfoDate.trim()
          ? raw.accessInfoDate.trim()
          : null,
      note: typeof raw.note === 'string' ? raw.note : null,
      transportNote: typeof raw.transportNote === 'string' ? raw.transportNote : null,
      links,
      imageIds: [],
      deletedAt: typeof raw.deletedAt === 'string' ? raw.deletedAt : null,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    });
  }

  // Table 2: images / imageMeta
  const rawImages = archiveKind === 'standard' ? data.images : data.imageMeta;
  if (!Array.isArray(rawImages)) {
    throw new ApiClientError(
      422,
      'INVALID_BACKUP',
      archiveKind === 'standard' ? '备份缺少 images 表' : '备份缺少 imageMeta 表',
    );
  }

  const imageIds = new Set<string>();
  const imagesPerPlaceCount = new Map<string, number>();
  const placeImageEntries = new Map<string, Array<{ id: string; position: number }>>();
  const seenPositions = new Set<string>();
  const blobCache = new Map<
    string,
    { bytes: Uint8Array; mediaType: string; width: number; height: number; byteSize: number }
  >();
  const expectedArchiveFiles = new Set<string>(['manifest.json', 'data.json']);
  const images: StoredImage[] = [];

  for (let i = 0; i < rawImages.length; i += 1) {
    const raw = rawImages[i];
    if (!isPlainObject(raw)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条图片元数据格式无效`);
    }
    if (!isNonEmptyString(raw.id) || raw.id.trim().length > 128) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条图片记录缺少主键 ID`);
    }
    const imgId = raw.id.trim();
    if (imageIds.has(imgId)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `备份存在重复的图片 ID：${imgId}`);
    }
    if (!isNonEmptyString(raw.placeId) || !placeIds.has(raw.placeId.trim())) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 引用了不存在的地点`);
    }
    const placeId = raw.placeId.trim();
    const countForPlace = (imagesPerPlaceCount.get(placeId) ?? 0) + 1;
    if (countForPlace > MAX_IMAGES_PER_PLACE) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${placeId} 的图片数量超过上限`);
    }
    imagesPerPlaceCount.set(placeId, countForPlace);

    if (!isPositiveInt(raw.width) || !isPositiveInt(raw.height)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 的尺寸元数据无效`);
    }
    if (!isPositiveInt(raw.byteSize) || raw.byteSize > MAX_IMAGE_BYTES) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 的大小元数据无效或超过 20 MiB`);
    }
    if (!isValidIsoTimestamp(raw.createdAt)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 的创建时间无效`);
    }

    let entryPath: string;
    let position: number;
    let expectedBlobKey: string | null = null;

    if (archiveKind === 'standard') {
      if (typeof raw.blobKey !== 'string' || !SHA256_HEX_RE.test(raw.blobKey)) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 缺少有效的 SHA-256 blobKey`);
      }
      if (!isNonNegativeInt(raw.position)) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 的排序位置无效`);
      }
      const posKey = `${placeId}:${raw.position}`;
      if (seenPositions.has(posKey)) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${placeId} 存在重复的图片序号`);
      }
      seenPositions.add(posKey);
      expectedBlobKey = raw.blobKey;
      position = raw.position;
      entryPath = `images/${raw.blobKey}.webp`;
    } else {
      if (!isNonEmptyString(raw.fileName) || !isSafeArchiveEntryPath(raw.fileName, false) || !raw.fileName.startsWith('images/')) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 的附件路径不安全或无效`);
      }
      entryPath = raw.fileName;
      position = i;
    }

    expectedArchiveFiles.add(entryPath);

    let cachedBlob = blobCache.get(entryPath);
    if (!cachedBlob) {
      const binEntry = zip.file(entryPath);
      if (!binEntry || binEntry.dir) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `备份缺少图片附件：${entryPath}`);
      }
      const bytes = await readBoundedBytes(binEntry, MAX_IMAGE_BYTES, entryPath);
      if (bytes.byteLength === 0) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `图片附件为空（0 字节）：${entryPath}`);
      }
      if (bytes.byteLength > MAX_IMAGE_BYTES) {
        throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', `单张图片超过 20 MiB 上限：${entryPath}`);
      }
      const detectedMediaType = detectImageMediaType(bytes);
      if (!detectedMediaType) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `图片附件魔数无效或文件损坏：${entryPath}`);
      }
      if (expectedBlobKey !== null) {
        const sliceBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const actualKey = await sha256Hex(sliceBuffer);
        if (actualKey !== expectedBlobKey) {
          throw new ApiClientError(422, 'INVALID_BACKUP', `图片附件 SHA-256 校验不匹配：${entryPath}`);
        }
      }
      cachedBlob = {
        bytes,
        mediaType: detectedMediaType,
        width: raw.width,
        height: raw.height,
        byteSize: raw.byteSize,
      };
      blobCache.set(entryPath, cachedBlob);
    } else if (
      archiveKind === 'standard' &&
      (cachedBlob.width !== raw.width ||
        cachedBlob.height !== raw.height ||
        cachedBlob.byteSize !== raw.byteSize)
    ) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 元数据与同内容附件不一致`);
    }

    if (archiveKind === 'standard' && cachedBlob.bytes.byteLength !== raw.byteSize) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `图片 ${imgId} 字节数与元数据不一致`);
    }

    const blobBytesCopy = new Uint8Array(cachedBlob.bytes);
    const blob = new Blob([blobBytesCopy], { type: cachedBlob.mediaType });

    imageIds.add(imgId);
    const list = placeImageEntries.get(placeId) ?? [];
    list.push({ id: imgId, position });
    placeImageEntries.set(placeId, list);

    images.push({
      id: imgId,
      placeId,
      blob,
      mediaType: cachedBlob.mediaType,
      width: raw.width,
      height: raw.height,
      byteSize: blob.size,
      createdAt: raw.createdAt,
    });
  }

  // Verify archive inventory has no unexpected extra files.
  for (const entry of allEntries) {
    if (entry.dir) continue;
    if (!expectedArchiveFiles.has(entry.name)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `备份包含未登记的冗余文件：${entry.name}`);
    }
  }

  // Bind validated imageIds back onto places (and verify legacy place.imageIds integrity).
  const imageOwnerMap = new Map(images.map((img) => [img.id, img.placeId]));
  for (const place of places) {
    if (archiveKind === 'legacy') {
      const declaredIds = legacyDeclaredPlaceImageIds.get(place.id) ?? [];
      for (const imgId of declaredIds) {
        if (imageOwnerMap.get(imgId) !== place.id) {
          throw new ApiClientError(422, 'INVALID_BACKUP', `地点 ${place.id} 引用了缺失或错配的图片 ${imgId}`);
        }
      }
      place.imageIds = declaredIds;
    } else {
      const ordered = (placeImageEntries.get(place.id) ?? []).sort((a, b) => a.position - b.position);
      place.imageIds = ordered.map((item) => item.id);
    }
  }

  // Table 3: basket / basketIds
  const rawBasket = archiveKind === 'standard' ? data.basket : data.basketIds;
  const basketIds = validateUniquePlaceIdList(rawBasket, placeIds, '待规划清单');

  // Table 4: collections
  const rawCollections =
    archiveKind === 'standard' && formatVersion < 3 ? (data.collections ?? []) : data.collections;
  if (!Array.isArray(rawCollections)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', '备份缺少 collections 表');
  }
  const collectionIds = new Set<string>();
  const collections: StoredCollection[] = [];
  for (let i = 0; i < rawCollections.length; i += 1) {
    const raw = rawCollections[i];
    if (!isPlainObject(raw)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条合集记录格式无效`);
    }
    if (!isNonEmptyString(raw.id) || raw.id.trim().length > 128) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条合集记录缺少主键 ID`);
    }
    const id = raw.id.trim();
    if (collectionIds.has(id)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `备份存在重复的合集 ID：${id}`);
    }
    if (!isNonEmptyString(raw.name)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `合集 ${id} 缺少名称`);
    }
    if (!isValidIsoTimestamp(raw.updatedAt)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `合集 ${id} 的更新时间无效`);
    }
    const colPlaceIds = validateUniquePlaceIdList(raw.placeIds, placeIds, `合集 ${id}`);
    collectionIds.add(id);
    collections.push({
      id,
      name: raw.name.trim(),
      placeIds: colPlaceIds,
      updatedAt: raw.updatedAt,
    });
  }

  // Table 5: departurePoints / departures
  const rawDepartures =
    archiveKind === 'standard'
      ? formatVersion < 3
        ? (data.departurePoints ?? [])
        : data.departurePoints
      : data.departures;
  if (!Array.isArray(rawDepartures)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', '备份缺少 departurePoints 表');
  }
  const departureIds = new Set<string>();
  const departures: StoredDeparture[] = [];
  for (let i = 0; i < rawDepartures.length; i += 1) {
    const raw = rawDepartures[i];
    if (!isPlainObject(raw)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条出发点记录格式无效`);
    }
    if (!isNonEmptyString(raw.id) || raw.id.trim().length > 128) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条出发点缺少主键 ID`);
    }
    const id = raw.id.trim();
    if (departureIds.has(id)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `备份存在重复的出发点 ID：${id}`);
    }
    if (!isNonEmptyString(raw.name)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `出发点 ${id} 缺少名称`);
    }
    if (!isValidIsoTimestamp(raw.updatedAt)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `出发点 ${id} 的更新时间无效`);
    }
    let wgsLng: number;
    let wgsLat: number;
    if (archiveKind === 'standard') {
      const coord = validateCoordinateObject(raw.coordinate, `出发点 ${id}`);
      wgsLng = coord.lng;
      wgsLat = coord.lat;
    } else {
      if (!isFiniteInRange(raw.wgsLng, -180, 180) || !isFiniteInRange(raw.wgsLat, -90, 90)) {
        throw new ApiClientError(422, 'INVALID_BACKUP', `出发点 ${id} 坐标无效`);
      }
      wgsLng = raw.wgsLng;
      wgsLat = raw.wgsLat;
    }
    departureIds.add(id);
    departures.push({
      id,
      name: raw.name.trim(),
      wgsLng,
      wgsLat,
      updatedAt: raw.updatedAt,
    });
  }

  // Table 6: routes
  const rawRoutes =
    archiveKind === 'standard' && formatVersion < 2 ? (data.routes ?? []) : data.routes;
  if (!Array.isArray(rawRoutes)) {
    throw new ApiClientError(422, 'INVALID_BACKUP', '备份缺少 routes 表');
  }
  const routeIds = new Set<string>();
  const routes: StoredRoute[] = [];
  for (let i = 0; i < rawRoutes.length; i += 1) {
    const raw = rawRoutes[i];
    if (!isPlainObject(raw)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条路线记录格式无效`);
    }
    if (!isNonEmptyString(raw.id) || raw.id.trim().length > 128) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `第 ${i + 1} 条路线缺少主键 ID`);
    }
    const id = raw.id.trim();
    if (routeIds.has(id)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `备份存在重复的路线 ID：${id}`);
    }
    if (!isNonEmptyString(raw.name)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `路线 ${id} 缺少名称`);
    }
    if (!isValidIsoTimestamp(raw.createdAt) || !isValidIsoTimestamp(raw.updatedAt)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `路线 ${id} 的时间字段无效`);
    }
    if (!isPlainObject(raw.draft)) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `路线 ${id} 缺少 draft 配置`);
    }
    const draftRaw = raw.draft;
    if (draftRaw.mode !== 'transit' && draftRaw.mode !== 'walking' && draftRaw.mode !== 'driving') {
      throw new ApiClientError(422, 'INVALID_BACKUP', `路线 ${id} 的出行方式无效`);
    }
    const origin = validateRouteEndpointPayload(draftRaw.origin, placeIds, `路线 ${id} 起点`);
    const stopIds = validateUniquePlaceIdList(draftRaw.stopIds, placeIds, `路线 ${id} 站点`);
    if (stopIds.length === 0) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `路线 ${id} 至少需要包含 1 个有效站点`);
    }
    if (
      draftRaw.endKind !== 'last_stop' &&
      draftRaw.endKind !== 'return_to_origin' &&
      draftRaw.endKind !== 'custom'
    ) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `路线 ${id} 的终点类型无效`);
    }
    let destination: RouteDraft['destination'] = null;
    if (draftRaw.endKind === 'custom') {
      destination = validateRouteEndpointPayload(draftRaw.destination, placeIds, `路线 ${id} 终点`);
    } else if (draftRaw.destination !== null && draftRaw.destination !== undefined) {
      throw new ApiClientError(422, 'INVALID_BACKUP', `路线 ${id} 的终点配置与 endKind 冲突`);
    }

    const stopIdSet = new Set(stopIds);
    const completedStopIds = validateUniquePlaceIdList(
      raw.completedStopIds ?? [],
      stopIdSet,
      `路线 ${id} 打卡记录`,
    );

    routeIds.add(id);
    routes.push({
      id,
      name: raw.name.trim(),
      draft: {
        mode: draftRaw.mode,
        origin,
        stopIds,
        endKind: draftRaw.endKind,
        destination,
      },
      completedStopIds,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    });
  }

  // Format v4 user organization state: pinnedIds & savedOrderIds (compatible with v1/v2/v3/legacy).
  const pinnedIds =
    archiveKind === 'standard' && formatVersion >= 4
      ? validateUniquePlaceIdList(data.pinnedIds, placeIds, '置顶地点列表')
      : data.pinnedIds !== undefined
        ? validateUniquePlaceIdList(data.pinnedIds, placeIds, '置顶地点列表')
        : [];
  const savedOrderIds =
    archiveKind === 'standard' && formatVersion >= 4
      ? validateUniquePlaceIdList(data.savedOrderIds, placeIds, '已存地点自定义排序')
      : data.savedOrderIds !== undefined
        ? validateUniquePlaceIdList(data.savedOrderIds, placeIds, '已存地点自定义排序')
        : [];

  const summary: LocalBackupSummary = {
    // contracts/api.d.ts currently narrows formatVersion to 1|2|3 prior to Merge Gate 1;
    // runtime value faithfully carries 1, 2, 3, or 4.
    formatVersion: formatVersion as BackupSummary['formatVersion'],
    createdAt: manifest.createdAt,
    sha256: hash,
    places: places.filter((p) => !p.deletedAt).length,
    images: images.length,
    basketItems: basketIds.length,
    savedRoutes: routes.length,
    collections: collections.length,
    departurePoints: departures.length,
    pinnedCount: pinnedIds.length,
    savedOrderCount: savedOrderIds.length,
  };

  return {
    summary,
    places,
    images,
    basketIds,
    collections,
    departures,
    routes,
    pinnedIds,
    savedOrderIds,
  };
}

export const localStore = {
  async listPlaces(query: PlaceQueryParams = {}): Promise<PlaceList> {
    await ensureLocalInitialized();
    const all = (await getAll<StoredPlace>('places')).filter(
      (p) => !p.deletedAt && !p.coordinateQuarantine,
    );
    let colPlaceSet: Set<string> | null = null;
    if (query.collectionId) {
      const col = await getOne<StoredCollection>('collections', query.collectionId);
      colPlaceSet = new Set(col?.placeIds ?? []);
    }

    const q = query.q?.trim().toLowerCase() ?? '';
    const cutoffMs = query.updatedWithinDays
      ? Date.now() - query.updatedWithinDays * 86400 * 1000
      : null;
    const centerWgs = query.distanceCenter ? toWgs84(query.distanceCenter) : null;

    const filtered = all.filter((p) => {
      if (q) {
        const hay = [
          p.name,
          p.address,
          p.city,
          p.district,
          p.category,
          ...p.additionalCategories,
          ...p.tags,
          p.note,
          p.transportNote,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (query.status?.length && !query.status.includes(p.status)) return false;
      if (query.accessStatus?.length && !query.accessStatus.includes(p.accessStatus)) return false;
      if (query.category?.length) {
        const cats = [p.category, ...p.additionalCategories].filter(Boolean) as string[];
        if (!query.category.some((c) => cats.includes(c))) return false;
      }
      if (query.tag?.length && !query.tag.some((t) => p.tags.includes(t))) return false;
      if (query.city?.length && (!p.city || !query.city.includes(p.city))) return false;
      if (query.district?.length && (!p.district || !query.district.includes(p.district))) return false;
      if (colPlaceSet && !colPlaceSet.has(p.id)) return false;
      if (cutoffMs !== null && Date.parse(p.updatedAt) < cutoffMs) return false;
      if (query.radiusMeters && centerWgs) {
        const dist = haversineMeters(centerWgs, { lng: p.wgsLng, lat: p.wgsLat });
        if (dist > query.radiusMeters) return false;
      }
      return true;
    });

    filtered.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    const items = await Promise.all(filtered.map(toPlaceSummary));
    return { items };
  },

  async getPlaceFilters(): Promise<PlaceFilters> {
    await ensureLocalInitialized();
    const all = (await getAll<StoredPlace>('places')).filter(
      (p) => !p.deletedAt && !p.coordinateQuarantine,
    );
    const categories = new Set<string>();
    const tags = new Set<string>();
    const areaMap = new Map<string, { city: string | null; district: string | null }>();

    for (const p of all) {
      if (p.category) categories.add(p.category);
      p.additionalCategories.forEach((c) => c && categories.add(c));
      p.tags.forEach((t) => t && tags.add(t));
      if (p.city || p.district) {
        const key = `${p.city || ''}|${p.district || ''}`;
        if (!areaMap.has(key)) {
          areaMap.set(key, { city: p.city, district: p.district });
        }
      }
    }

    return {
      categories: Array.from(categories).sort((a, b) => a.localeCompare(b, 'zh-CN')),
      tags: Array.from(tags).sort((a, b) => a.localeCompare(b, 'zh-CN')),
      areas: Array.from(areaMap.values()),
    };
  },

  async getPlace(placeId: string): Promise<PlaceDetail> {
    await ensureLocalInitialized();
    const found = await getOne<StoredPlace>('places', placeId);
    if (!found || found.deletedAt) {
      throw new ApiClientError(404, 'NOT_FOUND', '找不到对应地点');
    }
    return toPlaceDetail(found);
  },

  async createPlace(payload: PlaceCreatePayload): Promise<PlaceDetail> {
    await ensureLocalInitialized();
    const record = buildStoredPlace(payload);
    await putOne('places', record);
    return toPlaceDetail(record);
  },

  async updatePlace(placeId: string, payload: PlacePatchPayload): Promise<PlaceDetail> {
    await ensureLocalInitialized();
    const place = await writeLocalTransaction('places', async (tx) => {
      const places = tx.objectStore('places');
      const existing = await getActiveStoredPlace(places, placeId);
      const next: StoredPlace = { ...existing, updatedAt: new Date().toISOString() };
      if (payload.name !== undefined) next.name = payload.name.trim();
      if (payload.coordinate !== undefined) {
        if (!isValidCoordinate(payload.coordinate.lng, payload.coordinate.lat)) {
          throw new ApiClientError(422, 'VALIDATION_ERROR', '地点坐标无效');
        }
        const wgs = toWgs84(payload.coordinate);
        next.wgsLng = wgs.lng;
        next.wgsLat = wgs.lat;
        // A user-picked position is validated above, so the row is usable again.
        delete next.coordinateQuarantine;
      }
      if (payload.address !== undefined) next.address = payload.address?.trim() || null;
      if (payload.province !== undefined) next.province = payload.province?.trim() || null;
      if (payload.city !== undefined) next.city = payload.city?.trim() || null;
      if (payload.district !== undefined) next.district = payload.district?.trim() || null;
      if (payload.adcode !== undefined) next.adcode = payload.adcode?.trim() || null;
      if (payload.category !== undefined) next.category = payload.category?.trim() || null;
      if (payload.additionalCategories !== undefined) {
        next.additionalCategories = payload.additionalCategories.filter(Boolean);
      }
      if (payload.tags !== undefined) next.tags = payload.tags.filter(Boolean);
      if (payload.status !== undefined) next.status = payload.status;
      if (payload.accessStatus !== undefined) next.accessStatus = payload.accessStatus;
      if (payload.accessInfoDate !== undefined) {
        next.accessInfoDate = payload.accessInfoDate?.trim() || null;
      }
      if (payload.note !== undefined) next.note = payload.note?.trim() || null;
      if (payload.transportNote !== undefined) {
        next.transportNote = payload.transportNote?.trim() || null;
      }
      if (payload.links !== undefined) {
        next.links = normalizeValidatedLinks(payload.links, 'VALIDATION_ERROR');
      }
      places.put(next);
      return next;
    });
    return toPlaceDetail(place);
  },

  async deletePlace(placeId: string): Promise<void> {
    await ensureLocalInitialized();
    await withStoreLock(async () => {
      const db = await openDb();
      const tx = db.transaction(['places', 'state'], 'readwrite');
      const placeStore = tx.objectStore('places');
      const stateStore = tx.objectStore('state');
      const existing = await idbReq<StoredPlace | undefined>(placeStore.get(placeId));
      if (!existing) {
        await waitTransaction(tx);
        return;
      }
      const deletedAt = new Date().toISOString();
      const updated: StoredPlace = { ...existing, deletedAt, updatedAt: deletedAt };
      placeStore.put(updated);

      const state = await idbReq<StoredStateDoc | undefined>(stateStore.get('singleton'));
      if (state && state.basketIds.includes(placeId)) {
        stateStore.put({
          ...state,
          basketIds: state.basketIds.filter((id) => id !== placeId),
        });
      }
      await waitTransaction(tx);

      // Reclaim cached blob: URLs for soft-deleted place images (CD-24).
      for (const imgId of existing.imageIds) {
        revokeBlobUrl(imgId);
      }
    });
  },

  async restorePlace(placeId: string): Promise<PlaceDetail> {
    await ensureLocalInitialized();
    const existing = await getOne<StoredPlace>('places', placeId);
    if (!existing) {
      throw new ApiClientError(404, 'NOT_FOUND', '找不到可恢复的地点');
    }
    existing.deletedAt = null;
    existing.updatedAt = new Date().toISOString();
    await putOne('places', existing);
    return toPlaceDetail(existing);
  },

  async getNearbyPlaces(
    placeId: string,
    options: { radiusMeters?: number; limit?: number } = {},
  ): Promise<NearbyPlaces> {
    await ensureLocalInitialized();
    const radius = options.radiusMeters ?? 5000;
    const limit = options.limit ?? 10;
    const anchor = await getOne<StoredPlace>('places', placeId);
    if (!anchor || anchor.deletedAt || !hasUsableCoordinate(anchor)) {
      return { items: [], radiusMeters: radius };
    }

    const all = (await getAll<StoredPlace>('places')).filter(
      (p) => !p.deletedAt && p.id !== placeId && !p.coordinateQuarantine,
    );
    const ranked = all
      .map((p) => ({
        place: p,
        distanceMeters: haversineMeters(
          { lng: anchor.wgsLng, lat: anchor.wgsLat },
          { lng: p.wgsLng, lat: p.wgsLat },
        ),
      }))
      .filter((entry) => entry.distanceMeters <= radius)
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, limit);

    const items: NearbyPlace[] = await Promise.all(
      ranked.map(async ({ place, distanceMeters }) => ({
        ...(await toPlaceSummary(place)),
        distanceMeters: Math.round(distanceMeters),
      })),
    );
    return { items, radiusMeters: radius };
  },

  async findDuplicates(
    coordinate: CoordinateInput,
    options: { radiusMeters?: number; limit?: number } = {},
  ): Promise<NearbyPlaces> {
    await ensureLocalInitialized();
    const radius = options.radiusMeters ?? 250;
    const limit = options.limit ?? 5;
    const wgs = toWgs84(coordinate);
    const all = (await getAll<StoredPlace>('places')).filter(
      (p) => !p.deletedAt && !p.coordinateQuarantine,
    );
    const ranked = all
      .map((p) => ({
        place: p,
        distanceMeters: haversineMeters(wgs, { lng: p.wgsLng, lat: p.wgsLat }),
      }))
      .filter((entry) => entry.distanceMeters <= radius)
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, limit);

    const items: NearbyPlace[] = await Promise.all(
      ranked.map(async ({ place, distanceMeters }) => ({
        ...(await toPlaceSummary(place)),
        distanceMeters: Math.round(distanceMeters),
      })),
    );
    return { items, radiusMeters: radius };
  },

  async uploadPlaceImage(placeId: string, file: File): Promise<PlaceImage> {
    await ensureLocalInitialized();
    if (file.size === 0) {
      throw new ApiClientError(422, 'INVALID_IMAGE', '所选图片文件为空');
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '单张参考图不能超过 20 MiB');
    }
    const headerBytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const detectedMediaType = detectImageMediaType(headerBytes);
    if (!detectedMediaType) {
      throw new ApiClientError(422, 'INVALID_IMAGE', '图片格式不受支持或文件已损坏');
    }

    const { blob, mediaType, width, height } = await compressImageFile(file, detectedMediaType);
    if (blob.size === 0) {
      throw new ApiClientError(422, 'INVALID_IMAGE', '压缩后的图片数据为空');
    }
    if (blob.size > MAX_IMAGE_BYTES) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '单张参考图不能超过 20 MiB');
    }

    return withStoreLock(async () => {
      const db = await openDb();
      const tx = db.transaction(['places', 'images'], 'readwrite');
      const placeStore = tx.objectStore('places');
      const imageStore = tx.objectStore('images');
      const place = await idbReq<StoredPlace | undefined>(placeStore.get(placeId));
      if (!place || place.deletedAt) {
        tx.abort();
        throw new ApiClientError(404, 'NOT_FOUND', '找不到对应地点');
      }
      if (place.imageIds.length >= MAX_IMAGES_PER_PLACE) {
        tx.abort();
        throw new ApiClientError(409, 'IMAGE_LIMIT_REACHED', '单个地点最多上传 5 张参考图');
      }

      const now = new Date().toISOString();
      const record: StoredImage = {
        id: generateUuid(),
        placeId,
        blob,
        mediaType,
        width,
        height,
        byteSize: blob.size,
        createdAt: now,
      };
      imageStore.put(record);
      placeStore.put({
        ...place,
        imageIds: [...place.imageIds, record.id],
        updatedAt: now,
      });
      await waitTransaction(tx);

      return {
        id: record.id,
        url: getBlobUrl(record),
        mediaType: mediaType as PlaceImage['mediaType'],
        width: record.width,
        height: record.height,
        byteSize: record.byteSize,
        createdAt: record.createdAt,
      };
    });
  },

  async deletePlaceImage(placeId: string, imageId: string): Promise<void> {
    await ensureLocalInitialized();
    await withStoreLock(async () => {
      const db = await openDb();
      const tx = db.transaction(['places', 'images'], 'readwrite');
      const placeStore = tx.objectStore('places');
      const imageStore = tx.objectStore('images');
      const place = await idbReq<StoredPlace | undefined>(placeStore.get(placeId));
      if (place) {
        placeStore.put({
          ...place,
          imageIds: place.imageIds.filter((id) => id !== imageId),
          updatedAt: new Date().toISOString(),
        });
      }
      imageStore.delete(imageId);
      await waitTransaction(tx);
      revokeBlobUrl(imageId);
    });
  },

  async extractLink(text: string): Promise<LinkExtractResult> {
    const parsed = localExtractAndParseLink(text);
    return {
      link: parsed.url ? { url: parsed.url, title: parsed.title } : null,
      fallbackNote: parsed.url ? null : text.trim() || null,
    };
  },

  async parseLink(text: string, signal?: AbortSignal): Promise<LinkParseResult> {
    try {
      const remote = await postGatewayJson<LinkParseResult>('/api/v1/links/parse', { text }, signal);
      return {
        ...remote,
        url: remote.url ? sanitizeExternalUrl(remote.url) : null,
        aiEnhanced: true,
      };
    } catch (err) {
      if (
        signal?.aborted ||
        (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError')
      ) {
        throw err;
      }
      return localExtractAndParseLink(text);
    }
  },

  async submitFeedback(payload: FeedbackPayload): Promise<FeedbackResponse> {
    return postGatewayJson<FeedbackResponse>('/api/v1/feedback', {
      email: payload.email,
      message: payload.message,
      _trap: payload._trap ?? '',
    });
  },

  async getBasket(): Promise<Basket> {
    await ensureLocalInitialized();
    const state = await getSingletonState();
    const items: PlaceSummary[] = [];
    const validIds: string[] = [];
    for (const id of state.basketIds) {
      const place = await getOne<StoredPlace>('places', id);
      if (place && !place.deletedAt) {
        validIds.push(id);
        items.push(await toPlaceSummary(place));
      }
    }
    if (validIds.length !== state.basketIds.length) {
      state.basketIds = validIds;
      await saveSingletonState(state);
    }
    return { items, count: items.length };
  },

  async addToBasket(placeId: string): Promise<Basket> {
    await ensureLocalInitialized();
    await withStoreLock(async () => {
      const db = await openDb();
      const tx = db.transaction('state', 'readwrite');
      const stateStore = tx.objectStore('state');
      const current =
        (await idbReq<StoredStateDoc | undefined>(stateStore.get('singleton'))) ?? {
          key: 'singleton',
          basketIds: [],
          seeded: true,
          seedVersion: DEMO_SEED_VERSION,
        };
      if (!current.basketIds.includes(placeId)) {
        stateStore.put({ ...current, basketIds: [...current.basketIds, placeId] });
      }
      await waitTransaction(tx);
    });
    return this.getBasket();
  },

  async removeFromBasket(placeId: string): Promise<Basket> {
    await ensureLocalInitialized();
    await withStoreLock(async () => {
      const db = await openDb();
      const tx = db.transaction('state', 'readwrite');
      const stateStore = tx.objectStore('state');
      const current = await idbReq<StoredStateDoc | undefined>(stateStore.get('singleton'));
      if (current && current.basketIds.includes(placeId)) {
        stateStore.put({
          ...current,
          basketIds: current.basketIds.filter((id) => id !== placeId),
        });
      }
      await waitTransaction(tx);
    });
    return this.getBasket();
  },

  async listCollections(): Promise<PlaceCollection[]> {
    await ensureLocalInitialized();
    const list = await getAll<StoredCollection>('collections');
    list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return list;
  },

  async saveCollection(body: CollectionDraft, id?: string): Promise<PlaceCollection> {
    await ensureLocalInitialized();
    const record: StoredCollection = {
      id: id || generateUuid(),
      name: body.name.trim(),
      placeIds: Array.from(new Set(body.placeIds)),
      updatedAt: new Date().toISOString(),
    };
    await putOne('collections', record);
    return record;
  },

  async deleteCollection(id: string): Promise<void> {
    await ensureLocalInitialized();
    await deleteOne('collections', id);
  },

  async listDeparturePoints(): Promise<DeparturePoint[]> {
    await ensureLocalInitialized();
    const list = (await getAll<StoredDeparture>('departures')).filter((d) => !d.coordinateQuarantine);
    list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return list.map((d) => ({
      id: d.id,
      name: d.name,
      coordinate: { lng: d.wgsLng, lat: d.wgsLat, coordinateSystem: 'WGS84' },
      updatedAt: d.updatedAt,
    }));
  },

  async saveDeparturePoint(body: DepartureDraft, id?: string): Promise<DeparturePoint> {
    await ensureLocalInitialized();
    if (!isValidCoordinate(body.coordinate?.lng, body.coordinate?.lat)) {
      throw new ApiClientError(422, 'VALIDATION_ERROR', '出发点坐标无效');
    }
    const wgs = toWgs84(body.coordinate);
    const record: StoredDeparture = {
      id: id || generateUuid(),
      name: body.name.trim(),
      wgsLng: wgs.lng,
      wgsLat: wgs.lat,
      updatedAt: new Date().toISOString(),
    };
    await putOne('departures', record);
    return {
      id: record.id,
      name: record.name,
      coordinate: wgs,
      updatedAt: record.updatedAt,
    };
  },

  async deleteDeparturePoint(id: string): Promise<void> {
    await ensureLocalInitialized();
    await deleteOne('departures', id);
  },

  async listSavedRoutes(): Promise<SavedRoute[]> {
    await ensureLocalInitialized();
    const list = await getAll<StoredRoute>('routes');
    list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return list;
  },

  async getSavedRoute(id: string): Promise<RouteDetail> {
    await ensureLocalInitialized();
    const found = await getOne<StoredRoute>('routes', id);
    if (!found) throw new ApiClientError(404, 'NOT_FOUND', '找不到保存的路线');
    const allPlaces = (await getAll<StoredPlace>('places')).filter((p) => !p.coordinateQuarantine);
    const placeMap = new Map(allPlaces.map((p) => [p.id, p]));
    const origin = resolveRouteEndpoint(found.draft.origin, placeMap);
    const stops = found.draft.stopIds.map((pid) =>
      resolveRouteEndpoint({ kind: 'place', placeId: pid }, placeMap),
    );
    const destination =
      found.draft.endKind === 'custom' && found.draft.destination
        ? resolveRouteEndpoint(found.draft.destination, placeMap)
        : found.draft.endKind === 'return_to_origin'
          ? origin
          : null;
    return {
      ...found,
      origin,
      stops,
      destination,
    };
  },

  async saveRoute(body: RouteWrite, id?: string): Promise<RouteDetail> {
    await ensureLocalInitialized();
    const existing = id ? await getOne<StoredRoute>('routes', id) : undefined;
    const now = new Date().toISOString();
    const record: StoredRoute = {
      id: id || generateUuid(),
      name: body.name.trim(),
      draft: body.draft,
      completedStopIds: existing?.completedStopIds ?? [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await putOne('routes', record);
    return this.getSavedRoute(record.id);
  },

  async deleteSavedRoute(id: string): Promise<void> {
    await ensureLocalInitialized();
    await deleteOne('routes', id);
  },

  async setRouteProgress(id: string, placeId: string, completed: boolean): Promise<RouteDetail> {
    await ensureLocalInitialized();
    await withStoreLock(async () => {
      const db = await openDb();
      const tx = db.transaction('routes', 'readwrite');
      const routeStore = tx.objectStore('routes');
      const existing = await idbReq<StoredRoute | undefined>(routeStore.get(id));
      if (!existing) {
        tx.abort();
        throw new ApiClientError(404, 'NOT_FOUND', '找不到保存的路线');
      }
      const set = new Set(existing.completedStopIds);
      if (completed) set.add(placeId);
      else set.delete(placeId);
      routeStore.put({
        ...existing,
        completedStopIds: Array.from(set),
        updatedAt: new Date().toISOString(),
      });
      await waitTransaction(tx);
    });
    return this.getSavedRoute(id);
  },

  async planRoute(body: RouteDraft, signal?: AbortSignal): Promise<RoutePlan> {
    await ensureLocalInitialized();
    const allPlaces = (await getAll<StoredPlace>('places')).filter((p) => !p.coordinateQuarantine);
    const placeMap = new Map(allPlaces.map((p) => [p.id, p]));
    const origin = resolveRouteEndpoint(body.origin, placeMap);
    const omittedStopIds: string[] = [];
    const validStops: RouteLocation[] = [];

    for (const pid of body.stopIds) {
      const loc = resolveRouteEndpoint({ kind: 'place', placeId: pid }, placeMap);
      if (loc.amapCoordinate) {
        validStops.push(loc);
      } else {
        omittedStopIds.push(pid);
      }
    }

    const sequence: RouteLocation[] = [origin, ...validStops];
    if (body.endKind === 'return_to_origin') {
      sequence.push(origin);
    } else if (body.endKind === 'custom' && body.destination) {
      sequence.push(resolveRouteEndpoint(body.destination, placeMap));
    }

    const cityHint =
      validStops
        .map((s) => (s.endpoint.kind === 'place' ? placeMap.get(s.endpoint.placeId)?.city : null))
        .find(Boolean) ?? '重庆';
    const estimateLeg = createRouteLegEstimator(
      body.mode,
      cityHint,
      serverMapConfigCache?.sdk ?? null,
      signal,
    );

    const legs: RouteLeg[] = [];
    for (let i = 0; i < sequence.length - 1; i += 1) {
      const from = sequence[i];
      const to = sequence[i + 1];
      if (!from.amapCoordinate || !to.amapCoordinate) {
        legs.push({
          origin: from,
          destination: to,
          waypoints: [],
          estimate: null,
          issue: { code: 'ROUTE_POINT_UNAVAILABLE', message: '起终点缺少有效坐标' },
        });
        continue;
      }
      const estimate = await estimateLeg(from.amapCoordinate, to.amapCoordinate);
      legs.push({
        origin: from,
        destination: to,
        waypoints: [],
        estimate,
        issue: null,
      });
    }

    return { legs, omittedStopIds };
  },

  async planRouteLeg(body: RouteLegRequest, signal?: AbortSignal): Promise<RouteLeg> {
    await ensureLocalInitialized();
    const allPlaces = (await getAll<StoredPlace>('places')).filter((p) => !p.coordinateQuarantine);
    const placeMap = new Map(allPlaces.map((p) => [p.id, p]));
    const origin = resolveRouteEndpoint(body.origin, placeMap);
    const destination = resolveRouteEndpoint(body.destination, placeMap);
    const waypoints = (body.waypoints ?? []).map((ep) => resolveRouteEndpoint(ep, placeMap));

    if (!origin.amapCoordinate || !destination.amapCoordinate) {
      return {
        origin,
        destination,
        waypoints,
        estimate: null,
        issue: { code: 'ROUTE_POINT_UNAVAILABLE', message: '起终点缺少有效坐标' },
      };
    }

    const cityHint =
      (destination.endpoint.kind === 'place'
        ? placeMap.get(destination.endpoint.placeId)?.city
        : null) ?? '重庆';

    const estimateLeg = createRouteLegEstimator(
      body.mode,
      cityHint,
      serverMapConfigCache?.sdk ?? null,
      signal,
    );
    const estimate = await estimateLeg(origin.amapCoordinate, destination.amapCoordinate);
    return {
      origin,
      destination,
      waypoints,
      estimate,
      issue: null,
    };
  },

  async getMapConfig(): Promise<MapConfig> {
    const localCfg = loadLocalAmapConfig();
    const webServiceReady = hasLocalAmapWebServiceKey(localCfg);
    const localSdk = getLocalAmapSdk(localCfg);

    // Keep the open basemap while allowing explicitly configured address lookup credentials.
    if (localCfg.preferredEngine === 'open') {
      return {
        mode: 'live',
        baseMap: OPEN_VECTOR_LAYER,
        satelliteLayers: [],
        sdk: null,
        placeSearchAvailable: webServiceReady,
        reverseGeocodeAvailable: webServiceReady || Boolean(localSdk),
        duplicateRadiusMeters: 250,
      };
    }

    // User-provided local Amap JS Key + securityJsCode (Android APK or Web Demo BYO Key).
    if (localSdk) {
      return {
        mode: 'live',
        baseMap: { id: 'amap-vector', name: '高德标准地图', kind: 'vector', coordinateSystem: 'GCJ02' },
        satelliteLayers: [
          { id: 'amap-satellite', name: '高德卫星影像', kind: 'satellite', coordinateSystem: 'GCJ02' },
        ],
        sdk: localSdk,
        placeSearchAvailable: true,
        reverseGeocodeAvailable: true,
        duplicateRadiusMeters: 250,
      };
    }

    // Hosted server Amap SDK when available and user has not explicitly cleared keys.
    if (!isNativeApp() && !hasExplicitlyClearedAmapKeys() && serverMapConfigCache?.sdk) {
      return {
        ...serverMapConfigCache,
        placeSearchAvailable: true,
        reverseGeocodeAvailable: true,
      };
    }

    // Default open-source map fallback (no key required; no misleading Esri commercial satellite label).
    return {
      mode: 'live',
      baseMap: OPEN_VECTOR_LAYER,
      satelliteLayers: [],
      sdk: null,
      placeSearchAvailable: webServiceReady,
      reverseGeocodeAvailable: webServiceReady,
      duplicateRadiusMeters: 250,
    };
  },

  async searchPoi(
    params: { q: string; region?: string; page?: number; pageSize?: number },
    signal?: AbortSignal,
  ): Promise<PoiPage> {
    const config = await this.getMapConfig();
    return searchPoiDirect(params, signal, config.sdk);
  },

  async reverseGeocode(coordinate: CoordinateInput, signal?: AbortSignal): Promise<AmapReverseGeocode> {
    signal?.throwIfAborted();
    const localCfg = loadLocalAmapConfig();
    const sdk = getLocalAmapSdk(localCfg) ?? (await this.getMapConfig()).sdk;
    if (!sdk) return reverseGeocodeDirect(coordinate, signal);

    if (hasLocalAmapWebServiceKey(localCfg)) {
      // Leave time for the JS result when the direct service stalls or browser CORS blocks it.
      const direct = new AbortController();
      const cancelDirect = () => direct.abort(signal?.reason);
      signal?.throwIfAborted();
      signal?.addEventListener('abort', cancelDirect, { once: true });
      const timer = globalThis.setTimeout(cancelDirect, 1500);
      try {
        const result = await reverseGeocodeDirect(coordinate, direct.signal);
        if (result.address || result.landmark || result.road || result.province || result.city || result.district) {
          return result;
        }
      } catch {
        signal?.throwIfAborted();
      } finally {
        globalThis.clearTimeout(timer);
        signal?.removeEventListener('abort', cancelDirect);
      }
    }
    return reverseGeocodeViaJsSdk(sdk, coordinate, signal);
  },

  async exportGeoJson(): Promise<Blob> {
    await ensureLocalInitialized();
    const all = (await getAll<StoredPlace>('places')).filter((p) => !p.deletedAt);
    if (all.length > MAX_PLACES_LIMIT) {
      throw new ApiClientError(
        413,
        'PAYLOAD_TOO_LARGE',
        '地点数量超过 GeoJSON 导出上限（20,000），请导出完整 ZIP 备份',
      );
    }
    const fc = {
      type: 'FeatureCollection',
      features: all.map((p) => ({
        type: 'Feature',
        id: p.id,
        geometry: {
          type: 'Point',
          coordinates: [p.wgsLng, p.wgsLat],
        },
        properties: {
          name: p.name,
          address: p.address,
          province: p.province,
          city: p.city,
          district: p.district,
          adcode: p.adcode,
          category: p.category,
          additionalCategories: p.additionalCategories,
          tags: p.tags,
          status: p.status,
          accessStatus: p.accessStatus,
          accessInfoDate: p.accessInfoDate,
          note: p.note,
          transportNote: p.transportNote,
          links: sanitizeLinkItems(p.links).links,
        },
      })),
    };
    return new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' });
  },

  async importGeoJson(body: unknown): Promise<LocalGeoJsonImportResult> {
    await ensureLocalInitialized();
    const doc = body as { type?: unknown; features?: unknown };
    if (!isPlainObject(doc) || doc.type !== 'FeatureCollection' || !Array.isArray(doc.features)) {
      throw new ApiClientError(422, 'VALIDATION_ERROR', '需要有效的 GeoJSON FeatureCollection');
    }
    if (doc.features.length > MAX_PLACES_LIMIT) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '单次 GeoJSON 导入不能超过 20,000 个地点');
    }

    const features = doc.features;
    return withStoreLock(async () => {
      const existing = (await getAll<StoredPlace>('places')).filter((p) => !p.deletedAt);
      const coordsByName = new Map<string, Array<{ lng: number; lat: number }>>();
      for (const place of existing) {
        const list = coordsByName.get(place.name) ?? [];
        list.push({ lng: place.wgsLng, lat: place.wgsLat });
        coordsByName.set(place.name, list);
      }

      let importedCount = 0;
      let duplicateCount = 0;
      let invalidCount = 0;
      let rejectedLinkCount = 0;
      const toInsert: StoredPlace[] = [];

      for (const rawFeat of features) {
        if (!isPlainObject(rawFeat) || rawFeat.type !== 'Feature') {
          invalidCount += 1;
          continue;
        }
        const geom = rawFeat.geometry;
        if (
          !isPlainObject(geom) ||
          geom.type !== 'Point' ||
          !Array.isArray(geom.coordinates) ||
          geom.coordinates.length < 2
        ) {
          invalidCount += 1;
          continue;
        }

        const rawLng = geom.coordinates[0];
        const rawLat = geom.coordinates[1];
        if (!isFiniteInRange(rawLng, -180, 180) || !isFiniteInRange(rawLat, -90, 90)) {
          invalidCount += 1;
          continue;
        }
        const lng = rawLng;
        const lat = rawLat;

        const props = isPlainObject(rawFeat.properties) ? rawFeat.properties : {};
        const name =
          typeof props.name === 'string' && props.name.trim() ? props.name.trim() : '导入地点';

        const sameNamePoints = coordsByName.get(name);
        const isDup = Boolean(
          sameNamePoints?.some((pt) => haversineMeters(pt, { lng, lat }) < 40),
        );
        if (isDup) {
          duplicateCount += 1;
          continue;
        }

        if (existing.length + toInsert.length >= MAX_PLACES_LIMIT) {
          throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '地点总数超过 20,000 条上限');
        }

        const sanitizedLinks = sanitizeLinkItems(props.links);
        rejectedLinkCount += sanitizedLinks.rejectedCount;

        const now = new Date().toISOString();
        const record: StoredPlace = {
          id: generateUuid(),
          name,
          wgsLng: lng,
          wgsLat: lat,
          address: typeof props.address === 'string' && props.address.trim() ? props.address.trim() : null,
          province: typeof props.province === 'string' && props.province.trim() ? props.province.trim() : null,
          city: typeof props.city === 'string' && props.city.trim() ? props.city.trim() : null,
          district: typeof props.district === 'string' && props.district.trim() ? props.district.trim() : null,
          adcode: typeof props.adcode === 'string' && props.adcode.trim() ? props.adcode.trim() : null,
          category: typeof props.category === 'string' && props.category.trim() ? props.category.trim() : null,
          additionalCategories: Array.isArray(props.additionalCategories)
            ? props.additionalCategories.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
            : [],
          tags: Array.isArray(props.tags)
            ? props.tags.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
            : [],
          status:
            props.status === 'visited' || props.status === 'on_hold' ? props.status : 'want_to_go',
          accessStatus:
            props.accessStatus === 'allowed' || props.accessStatus === 'blocked'
              ? props.accessStatus
              : 'unknown',
          accessInfoDate:
            typeof props.accessInfoDate === 'string' && props.accessInfoDate.trim()
              ? props.accessInfoDate.trim()
              : null,
          note: typeof props.note === 'string' ? props.note : null,
          transportNote: typeof props.transportNote === 'string' ? props.transportNote : null,
          links: sanitizedLinks.links,
          imageIds: [],
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        };

        toInsert.push(record);
        if (sameNamePoints) {
          sameNamePoints.push({ lng, lat });
        } else {
          coordsByName.set(name, [{ lng, lat }]);
        }
        importedCount += 1;
      }

      if (toInsert.length > 0) {
        const db = await openDb();
        const tx = db.transaction('places', 'readwrite');
        const placeStore = tx.objectStore('places');
        for (const record of toInsert) {
          placeStore.put(record);
        }
        await waitTransaction(tx);
      }

      return {
        created: importedCount,
        skipped: duplicateCount + invalidCount,
        importedCount,
        duplicateCount,
        invalidCount,
        rejectedLinkCount,
      };
    });
  },

  async exportBackupBlob(): Promise<Blob> {
    await ensureLocalInitialized();
    const [places, images, collections, departures, routes, state] = await Promise.all([
      getAll<StoredPlace>('places'),
      getAll<StoredImage>('images'),
      getAll<StoredCollection>('collections'),
      getAll<StoredDeparture>('departures'),
      getAll<StoredRoute>('routes'),
      getSingletonState(),
    ]);

    if (places.length > MAX_PLACES_LIMIT) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '地点数量超过 20,000 条备份上限');
    }

    const placeIdSet = new Set(places.map((p) => p.id));
    const imageMap = new Map(images.map((img) => [img.id, img]));

    const archivedPlaces: ArchivedPlacePayload[] = places.map((p) => ({
      id: p.id,
      name: p.name,
      coordinate: { lng: p.wgsLng, lat: p.wgsLat, coordinateSystem: 'WGS84' },
      address: p.address,
      province: p.province,
      city: p.city,
      district: p.district,
      adcode: p.adcode && ADCODE_RE.test(p.adcode) ? p.adcode : null,
      category: p.category,
      additionalCategories: p.additionalCategories,
      tags: p.tags,
      status: p.status,
      accessStatus: p.accessStatus,
      // Keep strict parity with backend/urbex/backups.py which forbids accessInfoDate when accessStatus === 'unknown'.
      accessInfoDate: p.accessStatus === 'unknown' ? null : p.accessInfoDate,
      note: p.note,
      transportNote: p.transportNote,
      links: sanitizeLinkItems(p.links).links,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      deletedAt: p.deletedAt,
    }));

    const archivedImages: ArchivedImagePayload[] = [];
    const blobPayloads = new Map<string, Uint8Array>();

    for (const place of places) {
      let position = 0;
      for (const imgId of place.imageIds) {
        const img = imageMap.get(imgId);
        if (!img || img.placeId !== place.id) continue;
        const arrBuf = await img.blob.arrayBuffer();
        if (arrBuf.byteLength === 0) continue;
        if (arrBuf.byteLength > MAX_IMAGE_BYTES) {
          throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '单张图片超过 20 MiB 备份上限');
        }
        const blobKey = await sha256Hex(arrBuf);
        if (!blobPayloads.has(blobKey)) {
          blobPayloads.set(blobKey, new Uint8Array(arrBuf));
        }
        archivedImages.push({
          id: img.id,
          placeId: img.placeId,
          blobKey,
          position,
          width: Math.max(1, Math.round(img.width)),
          height: Math.max(1, Math.round(img.height)),
          byteSize: arrBuf.byteLength,
          createdAt: img.createdAt,
        });
        position += 1;
      }
    }

    const filterValidPlaceIds = (ids: string[]) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const id of ids) {
        if (placeIdSet.has(id) && !seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
      return out;
    };

    const basket = filterValidPlaceIds(state.basketIds);
    const pinnedIds = filterValidPlaceIds(loadPinnedPlaceIds());
    const savedOrderIds = filterValidPlaceIds(loadSavedPlaceOrder());

    const archivedCollections: PlaceCollection[] = collections.map((col) => ({
      id: col.id,
      name: col.name,
      placeIds: filterValidPlaceIds(col.placeIds),
      updatedAt: col.updatedAt,
    }));

    const archivedDepartures: DeparturePoint[] = departures.map((dep) => ({
      id: dep.id,
      name: dep.name,
      coordinate: { lng: dep.wgsLng, lat: dep.wgsLat, coordinateSystem: 'WGS84' },
      updatedAt: dep.updatedAt,
    }));

    const archivedRoutes: SavedRoute[] = routes.map((route) => {
      const stopSet = new Set(route.draft.stopIds);
      const seenCompleted = new Set<string>();
      const completedStopIds = route.completedStopIds.filter((id) => {
        if (!stopSet.has(id) || seenCompleted.has(id)) return false;
        seenCompleted.add(id);
        return true;
      });
      return {
        id: route.id,
        name: route.name,
        draft: route.draft,
        completedStopIds,
        createdAt: route.createdAt,
        updatedAt: route.updatedAt,
      };
    });

    const createdAt = new Date().toISOString();
    const manifestJson = JSON.stringify(
      {
        formatVersion: BACKUP_FORMAT_VERSION,
        createdAt,
      },
      null,
      2,
    );
    const dataJson = JSON.stringify(
      {
        places: archivedPlaces,
        images: archivedImages,
        basket,
        routes: archivedRoutes,
        collections: archivedCollections,
        departurePoints: archivedDepartures,
        pinnedIds,
        savedOrderIds,
      },
      null,
      2,
    );

    const encoder = new TextEncoder();
    const manifestBytes = encoder.encode(manifestJson);
    const dataBytes = encoder.encode(dataJson);
    let totalBytes = manifestBytes.byteLength + dataBytes.byteLength;
    for (const payload of blobPayloads.values()) {
      totalBytes += payload.byteLength;
    }
    if (totalBytes > MAX_BACKUP_BYTES) {
      throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', '备份体积超过 256 MiB 上限');
    }

    const zip = new JSZip();
    zip.file('manifest.json', manifestBytes, { compression: 'DEFLATE' });
    zip.file('data.json', dataBytes, { compression: 'DEFLATE' });
    zip.folder('images');
    for (const [blobKey, payload] of blobPayloads.entries()) {
      zip.file(`images/${blobKey}.webp`, payload, { compression: 'STORE' });
    }

    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  },

  async validateBackup(file: File): Promise<LocalBackupSummary> {
    const validated = await parseAndValidateBackupZip(file);
    return validated.summary;
  },

  async restoreBackup(file: File, expectedSha256: string): Promise<LocalBackupSummary> {
    return withStoreLock(async () => {
      // Phase 1: full pre-validation in memory (0 bytes touched in IndexedDB or localStorage on failure).
      const validated = await parseAndValidateBackupZip(file, expectedSha256);

      // Phase 2: single atomic readwrite transaction across all 6 stores with latest seedVersion.
      const db = await openDb();
      const tx = db.transaction([...LIBRARY_STORE_NAMES], 'readwrite');
      const placeStore = tx.objectStore('places');
      const imageStore = tx.objectStore('images');
      const collectionStore = tx.objectStore('collections');
      const departureStore = tx.objectStore('departures');
      const routeStore = tx.objectStore('routes');
      const stateStore = tx.objectStore('state');

      placeStore.clear();
      imageStore.clear();
      collectionStore.clear();
      departureStore.clear();
      routeStore.clear();
      stateStore.clear();

      for (const img of validated.images) imageStore.put(img);
      for (const place of validated.places) placeStore.put(place);
      for (const col of validated.collections) collectionStore.put(col);
      for (const dep of validated.departures) departureStore.put(dep);
      for (const route of validated.routes) routeStore.put(route);
      stateStore.put({
        key: 'singleton',
        basketIds: validated.basketIds,
        seeded: true,
        seedVersion: DEMO_SEED_VERSION,
      } satisfies StoredStateDoc);

      await waitTransaction(tx);

      // Commit succeeded: reclaim previous blob URLs and sync user profile organization state.
      revokeAllBlobUrls();
      savePinnedPlaceIds(validated.pinnedIds);
      saveSavedPlaceOrder(validated.savedOrderIds);

      return validated.summary;
    });
  },
};
