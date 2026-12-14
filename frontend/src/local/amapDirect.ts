// SPDX-License-Identifier: AGPL-3.0-only
import { CapacitorHttp } from '@capacitor/core';
import type {
  AmapSdk,
  CoordinateInput,
  Gcj02,
  Poi,
  PoiPage,
  ReverseGeocode,
  RouteEstimate,
  RouteMode,
} from '../api/types';
import { ApiClientError } from '../api/client';
import { hasLocalAmapJsKey, isNativeApp, loadLocalAmapConfig } from './amapKeys';
import { loadAmapSdk } from './amapSdk';
import { gcj02ToWgs84, haversineMeters, isValidWgs84, toAmapGcj02 } from './coords';

/**
 * Ephemeral GCJ-02 polyline vertex `[lng, lat]` for live session rendering only.
 *
 * COMPLIANCE BOUNDARY (AMap Terms of Service §3.5 / §7.3):
 * Any route geometry returned by AMap is strictly ephemeral in-memory render state for the
 * active session ONLY. It MUST NEVER be persisted to IndexedDB, SQLite, localStorage,
 * ZIP backups, or exported to GeoJSON / KML / GPX files. Always call
 * `stripEphemeralRouteEstimate` / `stripEphemeralRoutePlan` before any persistence or export.
 */
export type EphemeralGcj02Point = readonly [number, number];

export type EphemeralSegmentMode =
  | RouteMode
  | 'bus'
  | 'subway'
  | 'railway'
  | 'taxi'
  | 'other';

export interface EphemeralRouteSegmentSummary {
  instruction: string;
  distanceMeters?: number;
  durationSeconds?: number;
  road?: string | null;
  mode?: EphemeralSegmentMode;
}

/**
 * Extended live route estimate returned for real-time map display.
 *
 * COMPLIANCE BOUNDARY (AMap Terms of Service §3.5 / §7.3):
 * `ephemeralPathGcj02` and `ephemeralSegments` are strictly session-only ephemeral render data
 * and MUST be stripped via `stripEphemeralRouteEstimate` before writing to IndexedDB, SQLite,
 * ZIP backups, or GeoJSON / KML / GPX exports.
 */
export interface EphemeralRouteEstimate extends RouteEstimate {
  /** Strictly ephemeral in-memory GCJ-02 polyline for live rendering only; never persist or export. */
  ephemeralPathGcj02?: EphemeralGcj02Point[];
  /** Ephemeral step-by-step summaries for live route cards; never persist or export. */
  ephemeralSegments?: EphemeralRouteSegmentSummary[];
  /** True when real routing could not run and a straight-line fallback estimate was produced. */
  isStraightFallback?: boolean;
  /** Non-fatal diagnostic describing why fallback estimation was used, if applicable. */
  fallbackReason?: string | null;
}

export interface RouteViaJsSdkParams {
  mode: RouteMode;
  origin: Gcj02;
  destination: Gcj02;
  /** Optional city hint for transit routing; never falls back to a hardcoded city name. */
  city?: string | null;
}

export const EPHEMERAL_ROUTE_FIELDS = [
  'ephemeralPathGcj02',
  'ephemeralSegments',
] as const;

/**
 * Strip all ephemeral AMap route geometry and transient metadata so the returned object is safe
 * to write into IndexedDB, SQLite, ZIP backups, or GeoJSON / KML / GPX exports
 * (enforces AMap Terms of Service §3.5 / §7.3).
 */
export function stripEphemeralRouteEstimate(
  estimate: RouteEstimate | EphemeralRouteEstimate,
): RouteEstimate {
  const clean: RouteEstimate = {
    distanceMeters: estimate.distanceMeters,
    durationSeconds: estimate.durationSeconds,
    transitLines: Array.isArray(estimate.transitLines) ? [...estimate.transitLines] : [],
  };
  if (estimate.source) {
    clean.source = estimate.source;
  }
  return clean;
}

export function stripEphemeralRouteLeg<
  T extends { estimate: RouteEstimate | EphemeralRouteEstimate | null },
>(leg: T): Omit<T, 'estimate'> & { estimate: RouteEstimate | null } {
  return {
    ...leg,
    estimate: leg.estimate ? stripEphemeralRouteEstimate(leg.estimate) : null,
  };
}

export function stripEphemeralRoutePlan<
  T extends { legs: Array<{ estimate: RouteEstimate | EphemeralRouteEstimate | null }> },
>(plan: T): Omit<T, 'legs'> & { legs: Array<Omit<T['legs'][number], 'estimate'> & { estimate: RouteEstimate | null }> } {
  return {
    ...plan,
    legs: plan.legs.map((leg) => stripEphemeralRouteLeg(leg)),
  };
}

/**
 * Recursively verify whether an arbitrary payload still carries any prohibited ephemeral AMap
 * polyline/segment fields before persistence or export.
 */
export function hasEphemeralRouteData(value: unknown): boolean {
  const seen = new WeakSet<object>();
  const walk = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) {
      return node.some((item) => walk(item));
    }
    const record = node as Record<string, unknown>;
    for (const field of EPHEMERAL_ROUTE_FIELDS) {
      if (field in record && record[field] !== undefined) {
        return true;
      }
    }
    return Object.values(record).some((val) => walk(val));
  };
  return walk(value);
}

async function getJson(url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (isNativeApp()) {
    const res = await CapacitorHttp.get({
      url,
      connectTimeout: 8000,
      readTimeout: 10000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', `高德接口 HTTP ${res.status}`);
    }
    if (typeof res.data === 'string') {
      return JSON.parse(res.data) as Record<string, unknown>;
    }
    return (res.data ?? {}) as Record<string, unknown>;
  }

  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', '浏览器无法直连高德 Web 服务，请在安卓 App 内使用');
  }
  if (!response.ok) {
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', `高德接口 HTTP ${response.status}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

function asNonEmptyString(val: unknown): string | null {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'string' && val[0].trim()) {
    return val[0].trim();
  }
  return null;
}

function asFiniteNonNegativeNumber(val: unknown): number | undefined {
  const num = typeof val === 'number' ? val : Number(asNonEmptyString(val) ?? NaN);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function parseAmapLocation(raw: unknown): { lng: number; lat: number } | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 2 || !isValidWgs84(parts[0], parts[1])) {
    return null;
  }
  return { lng: parts[0], lat: parts[1] };
}

function parseAmapJsLocation(raw: unknown): { lng: number; lat: number } | null {
  if (!raw) return null;
  if (typeof raw === 'string') return parseAmapLocation(raw);
  if (Array.isArray(raw) && raw.length >= 2) {
    const lng = typeof raw[0] === 'number' ? raw[0] : Number(raw[0]);
    const lat = typeof raw[1] === 'number' ? raw[1] : Number(raw[1]);
    if (isValidWgs84(lng, lat)) {
      return { lng, lat };
    }
    return null;
  }
  if (typeof raw === 'object') {
    const candidate = raw as {
      getLng?: () => unknown;
      getLat?: () => unknown;
      lng?: unknown;
      lat?: unknown;
    };
    const rawLng = typeof candidate.getLng === 'function' ? candidate.getLng() : candidate.lng;
    const rawLat = typeof candidate.getLat === 'function' ? candidate.getLat() : candidate.lat;
    const lng = typeof rawLng === 'number' ? rawLng : Number(rawLng);
    const lat = typeof rawLat === 'number' ? rawLat : Number(rawLat);
    if (isValidWgs84(lng, lat)) {
      return { lng, lat };
    }
  }
  return null;
}

function appendPolylinePoints(target: EphemeralGcj02Point[], raw: unknown): void {
  if (!raw) return;
  const pushValid = (lng: number, lat: number) => {
    const prev = target[target.length - 1];
    if (prev && Math.abs(prev[0] - lng) < 1e-7 && Math.abs(prev[1] - lat) < 1e-7) {
      return;
    }
    target.push([lng, lat]);
  };

  if (typeof raw === 'string') {
    for (const pair of raw.split(';')) {
      const loc = parseAmapLocation(pair);
      if (loc) pushValid(loc.lng, loc.lat);
    }
    return;
  }

  if (Array.isArray(raw)) {
    for (const item of raw) {
      const loc = parseAmapJsLocation(item);
      if (loc) pushValid(loc.lng, loc.lat);
    }
  }
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function extractAmapErrorInfo(result: unknown): string {
  if (typeof result === 'string') return result.trim();
  if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>;
    for (const field of ['info', 'message', 'status']) {
      if (typeof record[field] === 'string' && record[field].trim()) {
        return record[field].trim();
      }
    }
  }
  return '';
}

function mapAmapJsError(result: unknown, scene: '地点搜索' | '路径规划' | '地址查询'): ApiClientError {
  const info = extractAmapErrorInfo(result);
  const upper = info.toUpperCase();
  if (upper.includes('INVALID_USER_SCODE')) {
    return new ApiClientError(
      502,
      'MAP_UPSTREAM_ERROR',
      '高德安全密钥无效或与 JS Key 不匹配，请检查高德地图 Key 设置',
    );
  }
  if (upper.includes('INVALID_USER_KEY') || upper.includes('USERKEY_PLAT_NOMATCH')) {
    return new ApiClientError(
      502,
      'MAP_UPSTREAM_ERROR',
      '高德 Web 端 JS Key 无效或类型不匹配，请检查高德地图 Key 设置',
    );
  }
  if (upper.includes('OVER_QUOTA') || upper.includes('QPS') || upper.includes('LIMIT')) {
    return new ApiClientError(
      429,
      'MAP_QUOTA_EXCEEDED',
      `高德${scene}调用次数或并发超限，请稍后再试`,
    );
  }
  return new ApiClientError(
    502,
    'MAP_UPSTREAM_ERROR',
    info ? `高德${scene}失败（${info}）` : `高德${scene}失败，请稍后重试`,
  );
}

export async function searchPoiViaJsSdk(
  sdk: AmapSdk,
  params: { q: string; region?: string; page?: number; pageSize?: number },
  signal?: AbortSignal,
): Promise<PoiPage> {
  signal?.throwIfAborted();
  let amap: any;
  try {
    amap = await loadAmapSdk(sdk);
  } catch (err) {
    if (isAbortError(err) || err instanceof ApiClientError) throw err;
    const message = err instanceof Error && err.message ? err.message : '高德 JS SDK 加载失败';
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', message);
  }
  signal?.throwIfAborted();

  await waitForAmap<void>(
    (complete) => amap.plugin('AMap.PlaceSearch', complete),
    signal,
    () => new ApiClientError(504, 'MAP_UPSTREAM_TIMEOUT', '高德地点搜索插件加载超时，请稍后重试'),
  );
  signal?.throwIfAborted();

  if (typeof amap?.PlaceSearch !== 'function') {
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', '高德地点搜索插件不可用，请重试');
  }

  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 10;
  const city = params.region?.trim() || '全国';
  const placeSearch = new amap.PlaceSearch({
    pageSize,
    pageIndex: page,
    city,
    extensions: 'all',
  });

  const { status, result } = await waitForAmap<{ status: string; result: unknown }>(
    (complete) => {
      placeSearch.search(params.q, (searchStatus: string, searchResult: unknown) => {
        complete({ status: searchStatus, result: searchResult });
      });
    },
    signal,
    () => new ApiClientError(504, 'MAP_UPSTREAM_TIMEOUT', '高德地点搜索超时，请检查网络后重试'),
  );

  if (status === 'no_data') {
    return { items: [], page, pageSize, hasMore: false };
  }
  if (status !== 'complete') {
    throw mapAmapJsError(result, '地点搜索');
  }

  const poiList =
    result && typeof result === 'object' && 'poiList' in result
      ? (result as { poiList?: { count?: unknown; pois?: unknown } }).poiList
      : undefined;
  const rawPois = Array.isArray(poiList?.pois)
    ? (poiList.pois as Array<Record<string, unknown>>)
    : [];

  const items: Poi[] = [];
  for (const row of rawPois) {
    if (!row || typeof row !== 'object') continue;
    const loc = parseAmapJsLocation(row.location);
    if (!loc) continue;
    const wgs = gcj02ToWgs84(loc.lng, loc.lat);
    if (!isValidWgs84(wgs.lng, wgs.lat)) continue;
    items.push({
      providerId: asNonEmptyString(row.id) || `${loc.lng},${loc.lat}`,
      name: asNonEmptyString(row.name) || '未命名地点',
      address: asNonEmptyString(row.address),
      province: asNonEmptyString(row.pname),
      city: asNonEmptyString(row.cityname),
      district: asNonEmptyString(row.adname),
      adcode: asNonEmptyString(row.adcode),
      coordinate: wgs,
      amapCoordinate: { lng: loc.lng, lat: loc.lat, coordinateSystem: 'GCJ02' },
    });
  }

  const totalCount = Number(poiList?.count ?? 0);
  const hasMore =
    Number.isFinite(totalCount) && totalCount > 0
      ? page * pageSize < totalCount
      : rawPois.length >= pageSize;
  return {
    items,
    page,
    pageSize,
    hasMore,
  };
}

export async function searchPoiDirect(
  params: { q: string; region?: string; page?: number; pageSize?: number },
  signal?: AbortSignal,
  fallbackSdk?: AmapSdk | null,
): Promise<PoiPage> {
  const config = loadLocalAmapConfig();
  const { webServiceKey } = config;
  if (!webServiceKey) {
    const sdk: AmapSdk | null =
      fallbackSdk !== undefined
        ? fallbackSdk
        : config.preferredEngine !== 'open' && hasLocalAmapJsKey(config)
          ? { version: '2.0', key: config.webJsKey, securityProxyPath: '/_AMapService' }
          : null;
    if (sdk) {
      return searchPoiViaJsSdk(sdk, params, signal);
    }
    throw new ApiClientError(
      503,
      'MAP_NOT_CONFIGURED',
      '请先在「设置 → 地图与服务 → 高德地图 Key」配置高德地图 Key，即可在线搜索地点',
    );
  }
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 10;
  const qs = new URLSearchParams({
    key: webServiceKey,
    keywords: params.q,
    page: String(page),
    offset: String(pageSize),
    extensions: 'base',
  });
  if (params.region?.trim()) {
    qs.set('city', params.region.trim());
  }

  const data = await getJson(`https://restapi.amap.com/v3/place/text?${qs.toString()}`, signal);
  if (data.status !== '1') {
    const info = String(data.info || '高德 POI 搜索失败');
    if (info.includes('LIMIT') || info.includes('QPS') || info.includes('OVER_QUOTA')) {
      throw new ApiClientError(429, 'MAP_QUOTA_EXCEEDED', info);
    }
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', info);
  }

  const rawPois = Array.isArray(data.pois) ? (data.pois as Array<Record<string, unknown>>) : [];
  const items: Poi[] = [];
  for (const row of rawPois) {
    const loc = parseAmapLocation(row.location);
    if (!loc) continue;
    const wgs = gcj02ToWgs84(loc.lng, loc.lat);
    if (!isValidWgs84(wgs.lng, wgs.lat)) continue;
    items.push({
      providerId: String(row.id || `${loc.lng},${loc.lat}`),
      name: asNonEmptyString(row.name) || '未命名地点',
      address: asNonEmptyString(row.address),
      province: asNonEmptyString(row.pname),
      city: asNonEmptyString(row.cityname),
      district: asNonEmptyString(row.adname),
      adcode: asNonEmptyString(row.adcode),
      coordinate: wgs,
      amapCoordinate: { lng: loc.lng, lat: loc.lat, coordinateSystem: 'GCJ02' },
    });
  }
  const totalCount = Number(data.count || 0);
  return {
    items,
    page,
    pageSize,
    hasMore: page * pageSize < totalCount,
  };
}

export type AmapReverseGeocode = ReverseGeocode & {
  landmark?: string;
  road?: string;
};

function normalizeReverseGeocode(regeo: Record<string, unknown>): AmapReverseGeocode {
  const comp = (regeo.addressComponent ?? {}) as Record<string, unknown>;
  const province = asNonEmptyString(comp.province);
  const activeArea = Array.isArray(regeo.aois) ? regeo.aois[0] : undefined;
  const nearbyPoi = Array.isArray(regeo.pois)
    ? regeo.pois.find((poi) => {
        const distance = asFiniteNonNegativeNumber(poi?.distance);
        return asNonEmptyString(poi?.name) && (distance === undefined || distance <= 100);
      })
    : undefined;
  const streetNumber = comp.streetNumber as Record<string, unknown> | undefined;
  const nearbyRoad = Array.isArray(regeo.roads) ? regeo.roads[0] : undefined;
  const landmark = asNonEmptyString(activeArea?.name) ?? asNonEmptyString(nearbyPoi?.name);
  const road = asNonEmptyString(streetNumber?.street) ?? asNonEmptyString(comp.street)
    ?? asNonEmptyString(nearbyRoad?.name);
  return {
    address: asNonEmptyString(regeo.formattedAddress) ?? asNonEmptyString(regeo.formatted_address),
    province,
    city: asNonEmptyString(comp.city) ?? province,
    district: asNonEmptyString(comp.district),
    adcode: asNonEmptyString(comp.adcode),
    ...(landmark ? { landmark } : {}),
    ...(road ? { road } : {}),
  };
}

export async function reverseGeocodeDirect(
  coordinate: CoordinateInput,
  signal?: AbortSignal,
): Promise<AmapReverseGeocode> {
  const { webServiceKey } = loadLocalAmapConfig();
  if (!webServiceKey) {
    throw new ApiClientError(
      503,
      'MAP_NOT_CONFIGURED',
      '配置高德地图 Key 后可查询地址',
    );
  }
  const gcj = toAmapGcj02(coordinate);
  const qs = new URLSearchParams({
    key: webServiceKey,
    location: `${gcj.lng.toFixed(6)},${gcj.lat.toFixed(6)}`,
    radius: '200',
    extensions: 'all',
  });
  const data = await waitForAmap<Record<string, unknown>>(
    async (complete) => complete(await getJson(`https://restapi.amap.com/v3/geocode/regeo?${qs}`, signal)),
    signal,
    reverseGeocodeTimeout,
  );
  if (data.status !== '1') {
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', String(data.info || '逆地理编码失败'));
  }
  return normalizeReverseGeocode((data.regeocode ?? {}) as Record<string, unknown>);
}

const reverseGeocodeTimeout = () => new ApiClientError(504, 'MAP_UPSTREAM_TIMEOUT', '高德地址查询超时');

export async function reverseGeocodeViaJsSdk(
  sdk: AmapSdk,
  coordinate: CoordinateInput,
  signal?: AbortSignal,
): Promise<AmapReverseGeocode> {
  const amap = await waitForAmap<any>(
    async (complete) => complete(await loadAmapSdk(sdk)),
    signal,
    reverseGeocodeTimeout,
  );
  if (typeof amap.Geocoder !== 'function') {
    await waitForAmap<void>(
      (complete) => amap.plugin('AMap.Geocoder', complete),
      signal,
      reverseGeocodeTimeout,
    );
  }
  if (typeof amap.Geocoder !== 'function') {
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', '高德地址查询插件不可用，请重试');
  }
  const regeo = await getAddressViaJsGeocoder(amap, toAmapGcj02(coordinate), 'all', signal);
  return normalizeReverseGeocode(regeo);
}

function amapEstimate(
  distance: unknown,
  duration: unknown,
  lines: string[],
  extras?: {
    ephemeralPathGcj02?: EphemeralGcj02Point[];
    ephemeralSegments?: EphemeralRouteSegmentSummary[];
  },
): EphemeralRouteEstimate | null {
  const meters = typeof distance === 'number' ? distance : Number(asNonEmptyString(distance) ?? NaN);
  const seconds = typeof duration === 'number' ? duration : Number(asNonEmptyString(duration) ?? NaN);
  if (!Number.isFinite(meters) || meters < 0 || !Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  const transitLines = lines.map((line) => line.replace(/\(.*?\)/g, '').trim()).filter(Boolean);
  const estimate: EphemeralRouteEstimate = {
    distanceMeters: Math.max(1, meters),
    durationSeconds: Math.max(60, seconds),
    transitLines: Array.from(new Set(transitLines)).slice(0, 4),
    source: 'amap',
    isStraightFallback: false,
    fallbackReason: null,
  };
  if (extras?.ephemeralPathGcj02 && extras.ephemeralPathGcj02.length >= 2) {
    estimate.ephemeralPathGcj02 = extras.ephemeralPathGcj02;
  }
  if (extras?.ephemeralSegments && extras.ephemeralSegments.length > 0) {
    estimate.ephemeralSegments = extras.ephemeralSegments;
  }
  return estimate;
}

async function resolveCityViaWebService(
  key: string,
  origin: Gcj02,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const qs = new URLSearchParams({
      key,
      location: `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)}`,
      extensions: 'base',
    });
    const data = await getJson(`https://restapi.amap.com/v3/geocode/regeo?${qs.toString()}`, signal);
    if (data.status !== '1') return null;
    const regeo = (data.regeocode ?? {}) as Record<string, unknown>;
    const comp = (regeo.addressComponent ?? {}) as Record<string, unknown>;
    return asNonEmptyString(comp.city) ?? asNonEmptyString(comp.province);
  } catch (err) {
    if (isAbortError(err)) throw err;
    return null;
  }
}

async function estimateViaWebService(
  key: string,
  mode: RouteMode,
  origin: Gcj02,
  destination: Gcj02,
  city?: string | null,
  signal?: AbortSignal,
): Promise<EphemeralRouteEstimate | null> {
  const query = new URLSearchParams({
    key,
    origin: `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)}`,
    destination: `${destination.lng.toFixed(6)},${destination.lat.toFixed(6)}`,
  });
  if (mode === 'transit') {
    const resolvedCity = city?.trim() || (await resolveCityViaWebService(key, origin, signal));
    if (resolvedCity) {
      query.set('city', resolvedCity);
    }
  }
  if (mode !== 'walking') query.set('strategy', '0');

  const path = mode === 'transit' ? 'transit/integrated' : mode;
  const data = await getJson(`https://restapi.amap.com/v3/direction/${path}?${query}`, signal);
  if (data.status !== '1') return null;

  const route = data.route as Record<string, unknown> | undefined;
  if (mode !== 'transit') {
    const first = (route?.paths as Array<Record<string, unknown>> | undefined)?.[0];
    if (!first) return null;
    const points: EphemeralGcj02Point[] = [];
    const segments: EphemeralRouteSegmentSummary[] = [];
    const rawSteps = (first.steps as Array<Record<string, unknown>> | undefined) ?? [];
    for (const step of rawSteps) {
      appendPolylinePoints(points, step.polyline);
      const instruction = asNonEmptyString(step.instruction) ?? asNonEmptyString(step.action);
      if (instruction) {
        segments.push({
          instruction,
          distanceMeters: asFiniteNonNegativeNumber(step.distance),
          durationSeconds: asFiniteNonNegativeNumber(step.duration),
          road: asNonEmptyString(step.road),
          mode,
        });
      }
    }
    return amapEstimate(first.distance, first.duration, [], {
      ephemeralPathGcj02: points,
      ephemeralSegments: segments,
    });
  }

  const first = (route?.transits as Array<Record<string, unknown>> | undefined)?.[0];
  if (!first) return null;
  const lines: string[] = [];
  const points: EphemeralGcj02Point[] = [];
  const summaries: EphemeralRouteSegmentSummary[] = [];
  const rawSegments = (first.segments as Array<Record<string, unknown>> | undefined) ?? [];
  for (const segment of rawSegments) {
    const walking = segment.walking as Record<string, unknown> | undefined;
    if (walking) {
      const walkSteps = (walking.steps as Array<Record<string, unknown>> | undefined) ?? [];
      for (const step of walkSteps) {
        appendPolylinePoints(points, step.polyline);
      }
      const walkDist = asFiniteNonNegativeNumber(walking.distance);
      if (walkDist && walkDist > 0) {
        summaries.push({
          instruction: `步行 ${Math.round(walkDist)} 米`,
          distanceMeters: walkDist,
          durationSeconds: asFiniteNonNegativeNumber(walking.duration),
          mode: 'walking',
        });
      }
    }
    const bus = segment.bus as Record<string, unknown> | undefined;
    const buslines = (bus?.buslines as Array<Record<string, unknown>> | undefined) ?? [];
    for (let i = 0; i < buslines.length; i += 1) {
      const line = buslines[i];
      const name = asNonEmptyString(line.name);
      if (name) lines.push(name);
      if (i === 0) {
        appendPolylinePoints(points, line.polyline);
        if (name) {
          summaries.push({
            instruction: `乘坐 ${name.replace(/\(.*?\)/g, '').trim()}`,
            distanceMeters: asFiniteNonNegativeNumber(line.distance),
            durationSeconds: asFiniteNonNegativeNumber(line.duration),
            mode: /地铁|轨道|轻轨/.test(name) ? 'subway' : 'bus',
          });
        }
      }
    }
  }
  return amapEstimate(first.distance, first.duration, lines, {
    ephemeralPathGcj02: points,
    ephemeralSegments: summaries,
  });
}

function waitForAmap<T>(
  start: (complete: (result: T) => void) => void | Promise<void>,
  signal?: AbortSignal,
  createTimeoutError: () => Error = () =>
    new ApiClientError(504, 'MAP_UPSTREAM_TIMEOUT', '高德路径规划超时，请检查网络后重试'),
) {
  signal?.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cancel = () =>
      finish(() => reject(signal?.reason ?? new DOMException('Aborted', 'AbortError')));
    const timeout = globalThis.setTimeout(() => finish(() => reject(createTimeoutError())), 10000);
    function finish(settle: () => void) {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      settle();
    }
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      void Promise.resolve(start((result) => finish(() => resolve(result))))
        .catch((error) => finish(() => reject(error)));
    } catch (error) {
      finish(() => reject(error));
    }
  });
}

function toAmapLngLat(amap: any, point: Gcj02): unknown {
  return typeof amap?.LngLat === 'function'
    ? new amap.LngLat(point.lng, point.lat)
    : [point.lng, point.lat];
}

function normalizeTransitSegmentMode(raw: unknown): EphemeralSegmentMode {
  const upper = asNonEmptyString(raw)?.toUpperCase() ?? '';
  if (upper.includes('WALK')) return 'walking';
  if (upper.includes('SUBWAY') || upper.includes('METRO')) return 'subway';
  if (upper.includes('RAIL')) return 'railway';
  if (upper.includes('TAXI')) return 'taxi';
  if (upper.includes('BUS')) return 'bus';
  return 'transit';
}

function parseStepsRoute(
  mode: 'driving' | 'walking',
  result: unknown,
): EphemeralRouteEstimate | null {
  const routes =
    result && typeof result === 'object' && 'routes' in result
      ? (result as { routes?: Array<Record<string, unknown>> }).routes
      : undefined;
  const first = Array.isArray(routes) ? routes[0] : undefined;
  if (!first) return null;

  const points: EphemeralGcj02Point[] = [];
  const segments: EphemeralRouteSegmentSummary[] = [];
  const rawSteps = Array.isArray(first.steps)
    ? (first.steps as Array<Record<string, unknown>>)
    : [];

  for (const step of rawSteps) {
    if (!step || typeof step !== 'object') continue;
    const beforeLen = points.length;
    appendPolylinePoints(points, step.path);
    if (points.length === beforeLen && step.polyline) {
      appendPolylinePoints(points, step.polyline);
    }
    if (points.length === beforeLen && Array.isArray(step.tmcs)) {
      for (const tmc of step.tmcs as Array<Record<string, unknown>>) {
        appendPolylinePoints(points, tmc?.path ?? tmc?.polyline);
      }
    }
    const instruction =
      asNonEmptyString(step.instruction) ??
      asNonEmptyString(step.action) ??
      asNonEmptyString(step.road);
    if (instruction) {
      segments.push({
        instruction,
        distanceMeters: asFiniteNonNegativeNumber(step.distance),
        durationSeconds: asFiniteNonNegativeNumber(step.time ?? step.duration),
        road: asNonEmptyString(step.road),
        mode,
      });
    }
  }

  // Some SDK mocks/versions also expose a top-level `path` on the route object.
  if (points.length < 2 && first.path) {
    appendPolylinePoints(points, first.path);
  }

  return amapEstimate(first.distance, first.time ?? first.duration, [], {
    ephemeralPathGcj02: points,
    ephemeralSegments: segments,
  });
}

function parseTransferRoute(result: unknown): EphemeralRouteEstimate | null {
  const plans =
    result && typeof result === 'object' && 'plans' in result
      ? (result as { plans?: Array<Record<string, unknown>> }).plans
      : undefined;
  const first = Array.isArray(plans) ? plans[0] : undefined;
  if (!first) return null;

  const lines: string[] = [];
  const points: EphemeralGcj02Point[] = [];
  const summaries: EphemeralRouteSegmentSummary[] = [];
  const rawSegments = Array.isArray(first.segments)
    ? (first.segments as Array<Record<string, unknown>>)
    : [];

  for (const segment of rawSegments) {
    if (!segment || typeof segment !== 'object') continue;
    const transit = segment.transit as Record<string, unknown> | undefined;
    const transitLines = Array.isArray(transit?.lines)
      ? (transit.lines as Array<Record<string, unknown>>)
      : [];
    for (const line of transitLines) {
      const name = asNonEmptyString(line?.name);
      if (name) lines.push(name);
    }

    const beforeLen = points.length;
    appendPolylinePoints(points, transit?.path);
    if (points.length === beforeLen && Array.isArray(transit?.steps)) {
      for (const step of transit.steps as Array<Record<string, unknown>>) {
        appendPolylinePoints(points, step?.path ?? step?.polyline);
      }
    }
    if (points.length === beforeLen && transitLines[0]?.path) {
      appendPolylinePoints(points, transitLines[0].path);
    }
    if (points.length === beforeLen && segment.path) {
      appendPolylinePoints(points, segment.path);
    }

    const primaryLineName = asNonEmptyString(transitLines[0]?.name)?.replace(/\(.*?\)/g, '').trim();
    const instruction =
      asNonEmptyString(segment.instruction) ??
      (primaryLineName ? `乘坐 ${primaryLineName}` : null);
    if (instruction) {
      summaries.push({
        instruction,
        distanceMeters: asFiniteNonNegativeNumber(segment.distance),
        durationSeconds: asFiniteNonNegativeNumber(segment.time ?? segment.duration),
        mode: normalizeTransitSegmentMode(segment.transit_mode),
      });
    }
  }

  if (points.length < 2 && first.path) {
    appendPolylinePoints(points, first.path);
  }

  return amapEstimate(first.distance, first.time ?? first.duration, lines, {
    ephemeralPathGcj02: points,
    ephemeralSegments: summaries,
  });
}

async function getAddressViaJsGeocoder(
  amap: any,
  point: Gcj02,
  extensions: 'base' | 'all',
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  signal?.throwIfAborted();
  const geocoder = new amap.Geocoder(extensions === 'all' ? { extensions, radius: 200 } : { extensions });
  const { status, result } = await waitForAmap<{ status: string; result: unknown }>(
    (complete) => {
      geocoder.getAddress(toAmapLngLat(amap, point), (geoStatus: string, geoResult: unknown) => {
        complete({ status: geoStatus, result: geoResult });
      });
    },
    signal,
    reverseGeocodeTimeout,
  );
  const regeo = (result as { regeocode?: Record<string, unknown> } | null)?.regeocode;
  if (status !== 'complete' || !regeo) throw mapAmapJsError(result, '地址查询');
  return regeo;
}

async function resolveCityViaJsGeocoder(
  amap: any,
  origin: Gcj02,
  signal?: AbortSignal,
): Promise<string | null> {
  if (typeof amap?.Geocoder !== 'function') {
    return null;
  }
  try {
    const regeo = await getAddressViaJsGeocoder(amap, origin, 'base', signal);
    const comp = (regeo.addressComponent ?? {}) as Record<string, unknown>;
    return asNonEmptyString(comp.city) ?? asNonEmptyString(comp.province);
  } catch (err) {
    if (isAbortError(err)) throw err;
    return null;
  }
}

const MODE_PLUGIN_MAP: Record<RouteMode, { plugin: string; ctor: 'Driving' | 'Walking' | 'Transfer'; label: string }> = {
  driving: { plugin: 'AMap.Driving', ctor: 'Driving', label: '驾车' },
  walking: { plugin: 'AMap.Walking', ctor: 'Walking', label: '步行' },
  transit: { plugin: 'AMap.Transfer', ctor: 'Transfer', label: '公交' },
};

async function loadJsModePlanner(
  sdk: AmapSdk,
  mode: RouteMode,
  signal?: AbortSignal,
): Promise<{ amap: any; pluginInfo: (typeof MODE_PLUGIN_MAP)[RouteMode] }> {
  signal?.throwIfAborted();
  let amap: any;
  try {
    amap = await loadAmapSdk(sdk);
  } catch (err) {
    if (isAbortError(err) || err instanceof ApiClientError) throw err;
    const message = err instanceof Error && err.message ? err.message : '高德 JS SDK 加载失败';
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', message);
  }
  signal?.throwIfAborted();

  const pluginInfo = MODE_PLUGIN_MAP[mode];
  await waitForAmap<void>(
    (complete) => amap.plugin(pluginInfo.plugin, complete),
    signal,
    () =>
      new ApiClientError(
        504,
        'MAP_UPSTREAM_TIMEOUT',
        `高德${pluginInfo.label}算路插件加载超时，请稍后重试`,
      ),
  );
  signal?.throwIfAborted();

  if (typeof amap?.[pluginInfo.ctor] !== 'function') {
    throw new ApiClientError(
      502,
      'MAP_UPSTREAM_ERROR',
      `高德${pluginInfo.label}算路插件不可用，请重试`,
    );
  }

  return { amap, pluginInfo };
}

async function runJsModeRoute(
  amap: any,
  mode: RouteMode,
  origin: Gcj02,
  destination: Gcj02,
  city?: string | null,
  signal?: AbortSignal,
): Promise<EphemeralRouteEstimate> {
  const pluginInfo = MODE_PLUGIN_MAP[mode];
  let planner: any;
  if (mode === 'driving') {
    const options: Record<string, unknown> = {
      hideMarkers: true,
      autoFitView: false,
      extensions: 'all',
    };
    if (amap.DrivingPolicy?.LEAST_TIME !== undefined) {
      options.policy = amap.DrivingPolicy.LEAST_TIME;
    }
    planner = new amap.Driving(options);
  } else if (mode === 'walking') {
    planner = new amap.Walking({
      hideMarkers: true,
      autoFitView: false,
    });
  } else {
    const resolvedCity = city?.trim() || (await resolveCityViaJsGeocoder(amap, origin, signal));
    const options: Record<string, unknown> = {
      hideMarkers: true,
      autoFitView: false,
    };
    if (resolvedCity) {
      options.city = resolvedCity;
    }
    if (amap.TransferPolicy?.LEAST_TIME !== undefined) {
      options.policy = amap.TransferPolicy.LEAST_TIME;
    }
    planner = new amap.Transfer(options);
  }

  const { status, result } = await waitForAmap<{ status: string; result: unknown }>(
    (complete) => {
      planner.search(
        toAmapLngLat(amap, origin),
        toAmapLngLat(amap, destination),
        (routeStatus: string, routeResult: unknown) => {
          complete({ status: routeStatus, result: routeResult });
        },
      );
    },
    signal,
    () =>
      new ApiClientError(
        504,
        'MAP_UPSTREAM_TIMEOUT',
        `高德${pluginInfo.label}路径规划超时，请检查网络后重试`,
      ),
  );

  if (status === 'no_data') {
    throw new ApiClientError(404, 'ROUTE_NO_RESULT', `未找到可用的高德${pluginInfo.label}路线`);
  }
  if (status !== 'complete') {
    throw mapAmapJsError(result, '路径规划');
  }

  const parsed =
    mode === 'transit' ? parseTransferRoute(result) : parseStepsRoute(mode, result);
  if (!parsed) {
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', `高德${pluginInfo.label}返回结果缺少有效路径`);
  }
  return parsed;
}

/**
 * Perform real-time AMap JS SDK 2.0 routing for `driving`, `walking`, or `transit`.
 *
 * Returns real travel distance, duration, segment summaries, and an ephemeral session-only
 * GCJ-02 polyline (`ephemeralPathGcj02`). Never hardcodes a default city name.
 */
export async function routeViaJsSdk(
  sdk: AmapSdk,
  params: RouteViaJsSdkParams,
  signal?: AbortSignal,
): Promise<EphemeralRouteEstimate> {
  const { amap } = await loadJsModePlanner(sdk, params.mode, signal);
  return runJsModeRoute(
    amap,
    params.mode,
    params.origin,
    params.destination,
    params.city,
    signal,
  );
}

function estimateOffline(
  mode: RouteMode,
  origin: Gcj02,
  destination: Gcj02,
  fallbackReason?: string | null,
): EphemeralRouteEstimate {
  const straightMeters = Math.max(50, haversineMeters(origin, destination));
  const roadMeters = Math.round(straightMeters * 1.28);
  const speedMps = mode === 'walking' ? 1.25 : mode === 'driving' ? 8.8 : 5.2;
  const overhead = mode === 'transit' ? 480 : 90;
  return {
    distanceMeters: roadMeters,
    durationSeconds: Math.max(120, Math.round(roadMeters / speedMps) + overhead),
    transitLines: [],
    source: 'offline',
    isStraightFallback: true,
    fallbackReason: fallbackReason ?? '未配置高德地图 Key，已使用直线估算',
  };
}

export function createRouteLegEstimator(
  mode: RouteMode,
  city?: string | null,
  serverSdk?: AmapSdk | null,
  signal?: AbortSignal,
): (origin: Gcj02, destination: Gcj02) => Promise<EphemeralRouteEstimate> {
  const config = loadLocalAmapConfig();
  const sdk: AmapSdk | null =
    config.preferredEngine !== 'open' && hasLocalAmapJsKey(config)
      ? { version: '2.0', key: config.webJsKey, securityProxyPath: '/_AMapService' }
      : serverSdk ?? null;
  let loadedJsPlanner: Promise<Awaited<ReturnType<typeof loadJsModePlanner>>> | undefined;

  return async (origin: Gcj02, destination: Gcj02): Promise<EphemeralRouteEstimate> => {
    signal?.throwIfAborted();
    let lastErrorReason: string | null = null;

    if (config.webServiceKey) {
      try {
        const estimate = await estimateViaWebService(
          config.webServiceKey,
          mode,
          origin,
          destination,
          city,
          signal,
        );
        signal?.throwIfAborted();
        if (estimate) return estimate;
      } catch (err) {
        if (isAbortError(err)) throw err;
        lastErrorReason = err instanceof Error && err.message ? err.message : '高德 Web 服务算路失败';
      }
    }

    if (sdk) {
      try {
        loadedJsPlanner ??= loadJsModePlanner(sdk, mode, signal).catch((err) => {
          loadedJsPlanner = undefined;
          throw err;
        });
        const { amap } = await loadedJsPlanner;
        const estimate = await runJsModeRoute(amap, mode, origin, destination, city, signal);
        signal?.throwIfAborted();
        return estimate;
      } catch (err) {
        if (isAbortError(err)) throw err;
        lastErrorReason = err instanceof Error && err.message ? err.message : '高德 JS SDK 算路失败';
      }
    }

    return estimateOffline(
      mode,
      origin,
      destination,
      lastErrorReason ?? '未配置高德地图 Key，已使用直线估算',
    );
  };
}
