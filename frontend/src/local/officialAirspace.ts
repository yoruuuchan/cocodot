// SPDX-License-Identifier: AGPL-3.0-only
import type { GeoFeature, GeoGeometry, GeoPosition } from './geoParsers';
import { normalizeGeoJsonGeometry, sanitizeGeoText } from './geoParsers';
import type { CustomTileSourceDraft } from './overlaySources';
import { AIRSPACE_DISCLAIMER, isPublicTileHostname } from './overlaySources';

/**
 * Overseas official airspace providers (v1.3 板块 A-4), split by region on purpose — there is no
 * legitimate "global one-stop" source, and unauthorised third-party aggregators are never used.
 *
 * - US: FAA UAS Facility Maps (UASFM), a public-domain ArcGIS feature service queried by viewport.
 * - EU: a EUROCAE ED-269 adapter framework. Member-state NAA endpoints are supplied by the user
 *   from the respective official portal; EUROCONTROL EAD Basic is explicitly not used.
 * - Other regions: OpenAIP as an optional BYO-Key *reference tile* layer only.
 *
 * Every request is HTTPS-only, same-origin-validated after redirects, time-limited and size-capped.
 */

export const FAA_UASFM_QUERY_URL =
  'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/FAA_UAS_FacilityMap_Data/FeatureServer/0/query';

export const FAA_ATTRIBUTION =
  'FAA UAS Facility Maps（UASFM）· 美国联邦航空管理局 · 美国联邦政府公有领域数据';

export const FAA_PORTAL_URL =
  'https://udds-faa.opendata.arcgis.com/datasets/faa-uas-facilitymap-data/explore';

export const OPENAIP_TILE_TEMPLATE =
  'https://api.tiles.openaip.net/api/data/openaip/{z}/{x}/{y}.png?apiKey={token}';

export const OPENAIP_ATTRIBUTION = 'openAIP Data（CC BY-NC-SA，www.openaip.net）';

export const OPENAIP_REFERENCE_NOTICE = '仅作海外航空参考，不能替代中国大陆民航 UOM。';

export const OPENAIP_LICENSE_NOTICE =
  'openAIP 数据以 CC BY-NC-SA 许可发布，商业用途需先取得 openAIP 书面确认。';

export const DEFAULT_AIRSPACE_TIMEOUT_MS = 15_000;
export const MIN_AIRSPACE_TIMEOUT_MS = 1_000;
export const MAX_AIRSPACE_TIMEOUT_MS = 60_000;
export const MAX_AIRSPACE_RESPONSE_BYTES = 8 * 1024 * 1024;
export const MAX_AIRSPACE_FEATURES = 5_000;
export const MAX_AIRSPACE_VERTICES = 100_000;
export const MAX_ED269_ZONES = 20_000;

export type AirspaceRestriction =
  | 'PROHIBITED'
  | 'REQ_AUTHORISATION'
  | 'CONDITIONAL'
  | 'NO_RESTRICTION';

export const AIRSPACE_RESTRICTION_LABELS: Record<AirspaceRestriction, string> = {
  PROHIBITED: '禁止飞行',
  REQ_AUTHORISATION: '需授权',
  CONDITIONAL: '有条件飞行',
  NO_RESTRICTION: '无额外限制',
};

export type OfficialAirspaceErrorCode =
  | 'INVALID_BOUNDS'
  | 'BOUNDS_TOO_LARGE'
  | 'ZOOM_TOO_LOW'
  | 'INVALID_ENDPOINT'
  | 'MISSING_KEY'
  | 'HTTP_ERROR'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'RESPONSE_TOO_LARGE'
  | 'UNSAFE_REDIRECT'
  | 'INVALID_RESPONSE'
  | 'NOT_SUPPORTED';

export class OfficialAirspaceError extends Error {
  readonly code: OfficialAirspaceErrorCode;

  constructor(code: OfficialAirspaceErrorCode, message: string) {
    super(message);
    this.name = 'OfficialAirspaceError';
    this.code = code;
  }
}

export interface AirspaceBoundsWgs84 {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface AirspaceFeatureProperties {
  name: string | null;
  description: string | null;
  restriction: AirspaceRestriction | null;
  verticalLimit: string | null;
  /** Bounded, sanitized string attributes copied from the official source. */
  attributes: Record<string, string>;
}

export interface AirspaceFeature {
  type: 'Feature';
  geometry: GeoGeometry;
  properties: AirspaceFeatureProperties;
}

export interface AirspaceFeatureCollection {
  type: 'FeatureCollection';
  features: AirspaceFeature[];
}

export interface AirspaceFetchOptions {
  zoom?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  limit?: number;
}

export interface OfficialAirspaceLayer {
  providerId: string;
  providerName: string;
  region: string;
  attribution: string;
  disclaimer: string;
  fetchedAt: string;
  bounds: AirspaceBoundsWgs84;
  featureCount: number;
  truncated: boolean;
  geojson: AirspaceFeatureCollection;
}

export interface OfficialAirspaceProvider {
  id: string;
  region: string;
  name: string;
  attribution: string;
  disclaimer: string;
  requiresKey: boolean;
  /** Requests below this zoom level are refused so one pan cannot pull a continent of data. */
  minZoom: number;
  /** Maximum size of one bounding box, in degrees, protecting the upstream service and the user. */
  maxBoundsSpanDegrees: number;
  fetchGeoJson(
    bounds: AirspaceBoundsWgs84,
    options?: AirspaceFetchOptions,
  ): Promise<OfficialAirspaceLayer>;
}

/* ------------------------------------------------------------------------------------------------
 * Shared helpers
 * ---------------------------------------------------------------------------------------------- */

function resolveFetch(fetchImpl: typeof fetch | undefined): typeof fetch {
  if (fetchImpl) return fetchImpl;
  if (typeof fetch === 'function') return fetch;
  throw new OfficialAirspaceError('NOT_SUPPORTED', '当前环境不支持网络请求');
}

function clampTimeout(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_AIRSPACE_TIMEOUT_MS;
  return Math.min(MAX_AIRSPACE_TIMEOUT_MS, Math.max(MIN_AIRSPACE_TIMEOUT_MS, Math.round(value)));
}

function validateBounds(
  bounds: AirspaceBoundsWgs84,
  maxSpanDegrees: number,
): AirspaceBoundsWgs84 {
  const values = [bounds.west, bounds.south, bounds.east, bounds.north];
  if (values.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new OfficialAirspaceError('INVALID_BOUNDS', '查询范围不是有效的数字');
  }
  if (
    bounds.west < -180 ||
    bounds.east > 180 ||
    bounds.south < -90 ||
    bounds.north > 90 ||
    bounds.west >= bounds.east ||
    bounds.south >= bounds.north
  ) {
    throw new OfficialAirspaceError('INVALID_BOUNDS', '查询范围不合法（需 southwest < northeast 且在地理范围内）');
  }
  const spanLng = bounds.east - bounds.west;
  const spanLat = bounds.north - bounds.south;
  if (spanLng > maxSpanDegrees || spanLat > maxSpanDegrees) {
    throw new OfficialAirspaceError(
      'BOUNDS_TOO_LARGE',
      `查询范围过大（${spanLng.toFixed(1)}° × ${spanLat.toFixed(1)}°），请放大到 ${maxSpanDegrees}° 以内再加载`,
    );
  }
  return bounds;
}

interface FetchTextResult {
  text: string;
  finalUrl: string;
}

async function fetchTextWithLimits(
  url: string,
  options: {
    timeoutMs: number;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    maxBytes?: number;
    expectedOrigin: string;
  },
): Promise<FetchTextResult> {
  const fetchImpl = resolveFetch(options.fetchImpl);
  const maxBytes = options.maxBytes ?? MAX_AIRSPACE_RESPONSE_BYTES;
  if (options.signal?.aborted) {
    throw new OfficialAirspaceError('ABORTED', '空域数据请求已取消');
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);
  const forwardAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'follow',
        headers: { Accept: 'application/geo+json, application/json;q=0.9' },
      });
    } catch (error) {
      if (timedOut) {
        throw new OfficialAirspaceError('TIMEOUT', '官方空域数据请求超时，请稍后重试');
      }
      if (options.signal?.aborted) {
        throw new OfficialAirspaceError('ABORTED', '空域数据请求已取消');
      }
      const name = error instanceof Error ? error.name : '';
      if (name === 'AbortError') {
        throw new OfficialAirspaceError('TIMEOUT', '官方空域数据请求超时，请稍后重试');
      }
      throw new OfficialAirspaceError('HTTP_ERROR', '无法连接官方空域数据服务');
    }

    const finalUrl = typeof response.url === 'string' && response.url ? response.url : url;
    let finalOrigin: string;
    try {
      finalOrigin = new URL(finalUrl).origin;
    } catch {
      throw new OfficialAirspaceError('INVALID_RESPONSE', '官方空域数据返回了无法识别的地址');
    }
    if (finalOrigin !== options.expectedOrigin) {
      throw new OfficialAirspaceError(
        'UNSAFE_REDIRECT',
        '官方空域数据请求被重定向到其他域名，已中止',
      );
    }

    if (!response.ok) {
      throw new OfficialAirspaceError(
        'HTTP_ERROR',
        `官方空域数据服务返回 ${response.status}，请稍后重试`,
      );
    }

    const headers = response.headers;
    if (headers && typeof headers.get === 'function') {
      const contentType = headers.get('content-type') ?? '';
      if (contentType.toLowerCase().includes('text/html')) {
        throw new OfficialAirspaceError('INVALID_RESPONSE', '官方空域数据服务返回了网页而不是数据');
      }
      const contentLength = Number(headers.get('content-length') ?? '');
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new OfficialAirspaceError('RESPONSE_TOO_LARGE', '官方空域数据响应过大，已中止');
      }
    }

    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      if (timedOut) {
        throw new OfficialAirspaceError('TIMEOUT', '官方空域数据请求超时，请稍后重试');
      }
      throw new OfficialAirspaceError('INVALID_RESPONSE', '读取官方空域数据失败');
    }
    if (text.length > maxBytes) {
      throw new OfficialAirspaceError('RESPONSE_TOO_LARGE', '官方空域数据响应过大，已中止');
    }
    return { text, finalUrl };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

function readStringAttribute(
  source: Record<string, unknown>,
  keys: readonly string[],
  maxLength = 200,
): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string') {
      const text = sanitizeGeoText(value, maxLength);
      if (text) return text;
    }
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function readRestriction(raw: unknown): AirspaceRestriction | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  if (
    normalized === 'PROHIBITED' ||
    normalized === 'REQ_AUTHORISATION' ||
    normalized === 'CONDITIONAL' ||
    normalized === 'NO_RESTRICTION'
  ) {
    return normalized;
  }
  return null;
}

function collectAttributes(
  source: Record<string, unknown>,
  allowedKeys: readonly string[],
): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const key of allowedKeys) {
    const value = source[key];
    if (typeof value === 'string') {
      const text = sanitizeGeoText(value, 200);
      if (text) attributes[key] = text;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      attributes[key] = String(value);
    } else if (typeof value === 'boolean') {
      attributes[key] = value ? 'true' : 'false';
    }
  }
  return attributes;
}

function featureBBox(
  feature: { geometry?: unknown },
): AirspaceBoundsWgs84 | null {
  const geometry = feature.geometry as GeoGeometry | undefined;
  if (!geometry) return null;
  let west = Number.POSITIVE_INFINITY;
  let south = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  let north = Number.NEGATIVE_INFINITY;
  const visit = (position: GeoPosition): void => {
    if (position[0] < west) west = position[0];
    if (position[0] > east) east = position[0];
    if (position[1] < south) south = position[1];
    if (position[1] > north) north = position[1];
  };
  switch (geometry.type) {
    case 'Point':
      visit(geometry.coordinates);
      break;
    case 'MultiPoint':
    case 'LineString':
      geometry.coordinates.forEach(visit);
      break;
    case 'MultiLineString':
    case 'Polygon':
      geometry.coordinates.forEach((line) => line.forEach(visit));
      break;
    case 'MultiPolygon':
      geometry.coordinates.forEach((polygon) =>
        polygon.forEach((ring) => ring.forEach(visit)),
      );
      break;
  }
  if (!Number.isFinite(west) || !Number.isFinite(south)) return null;
  return { west, south, east, north };
}

function intersectsBounds(
  feature: { geometry?: unknown },
  bounds: AirspaceBoundsWgs84,
): boolean {
  const bbox = featureBBox(feature);
  if (!bbox) return false;
  return !(
    bbox.east < bounds.west ||
    bbox.west > bounds.east ||
    bbox.north < bounds.south ||
    bbox.south > bounds.north
  );
}

/* ------------------------------------------------------------------------------------------------
 * United States · FAA UAS Facility Maps
 * ---------------------------------------------------------------------------------------------- */

export const FAA_UASFM_MIN_ZOOM = 9;
export const FAA_UASFM_MAX_BOUNDS_SPAN_DEGREES = 3;

function buildFaaQueryUrl(bounds: AirspaceBoundsWgs84, limit: number): string {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: [bounds.west, bounds.south, bounds.east, bounds.north]
      .map((value) => value.toFixed(6))
      .join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    returnGeometry: 'true',
    resultRecordCount: String(limit),
    f: 'geojson',
  });
  return `${FAA_UASFM_QUERY_URL}?${params.toString()}`;
}

function normalizeFaaFeature(
  raw: unknown,
  vertexBudget: { used: number; limit: number },
): AirspaceFeature | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as { geometry?: unknown; properties?: unknown; id?: unknown };
  const remaining = vertexBudget.limit - vertexBudget.used;
  if (remaining <= 0) return null;
  const normalization = normalizeGeoJsonGeometry(record.geometry, remaining);
  if (normalization.exceededVertexLimit) {
    vertexBudget.used = vertexBudget.limit;
    return null;
  }
  vertexBudget.used += normalization.vertexCount;
  if (!normalization.geometry) return null;

  const properties =
    record.properties && typeof record.properties === 'object'
      ? (record.properties as Record<string, unknown>)
      : {};
  const ceiling = readStringAttribute(properties, ['CEILING', 'ceiling']);
  const unit = readStringAttribute(properties, ['UNIT', 'unit']);
  const attributes = collectAttributes(properties, [
    'AP_ID',
    'CEILING',
    'UNIT',
    'TYPE',
    'NAME',
    'OBJECTID',
    'LATITUDE',
    'LONGITUDE',
  ]);
  return {
    type: 'Feature',
    geometry: normalization.geometry,
    properties: {
      name: readStringAttribute(properties, ['NAME', 'AP_ID', 'name'], 160),
      description: readStringAttribute(properties, ['TYPE', 'type']),
      restriction: null,
      verticalLimit: ceiling ? `${ceiling} ${unit ?? 'FT'} AGL` : null,
      attributes,
    },
  };
}

interface FaaGeoJsonResponse {
  type?: unknown;
  features?: unknown;
  exceededTransferLimit?: unknown;
}

export function createFaaUasfmProvider(): OfficialAirspaceProvider {
  return {
    id: 'faa-uasfm',
    region: 'US',
    name: 'FAA UAS Facility Maps（美国）',
    attribution: FAA_ATTRIBUTION,
    disclaimer: `${AIRSPACE_DISCLAIMER} 该图层仅适用于美国境内。`,
    requiresKey: false,
    minZoom: FAA_UASFM_MIN_ZOOM,
    maxBoundsSpanDegrees: FAA_UASFM_MAX_BOUNDS_SPAN_DEGREES,
    async fetchGeoJson(bounds, options = {}) {
      const safeBounds = validateBounds(bounds, FAA_UASFM_MAX_BOUNDS_SPAN_DEGREES);
      const zoom = typeof options.zoom === 'number' && Number.isFinite(options.zoom) ? options.zoom : FAA_UASFM_MIN_ZOOM;
      if (zoom < FAA_UASFM_MIN_ZOOM) {
        throw new OfficialAirspaceError(
          'ZOOM_TOO_LOW',
          `FAA 空域图层需要放大到 ${FAA_UASFM_MIN_ZOOM} 级以上再加载`,
        );
      }
      const limit = Math.min(
        MAX_AIRSPACE_FEATURES,
        Math.max(1, Math.round(options.limit ?? 1_500)),
      );
      const url = buildFaaQueryUrl(safeBounds, limit);
      const { text } = await fetchTextWithLimits(url, {
        timeoutMs: clampTimeout(options.timeoutMs),
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        expectedOrigin: new URL(FAA_UASFM_QUERY_URL).origin,
      });

      let parsed: FaaGeoJsonResponse;
      try {
        parsed = JSON.parse(text) as FaaGeoJsonResponse;
      } catch {
        throw new OfficialAirspaceError('INVALID_RESPONSE', 'FAA 返回的数据不是合法 JSON');
      }
      if (parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
        throw new OfficialAirspaceError('INVALID_RESPONSE', 'FAA 返回的数据不是 GeoJSON FeatureCollection');
      }
      if (parsed.features.length > MAX_AIRSPACE_FEATURES) {
        throw new OfficialAirspaceError('RESPONSE_TOO_LARGE', 'FAA 返回的空域要素数量超过上限');
      }

      const vertexBudget = { used: 0, limit: MAX_AIRSPACE_VERTICES };
      const features: AirspaceFeature[] = [];
      for (const rawFeature of parsed.features) {
        if (features.length >= limit) break;
        const feature = normalizeFaaFeature(rawFeature, vertexBudget);
        if (!feature) continue;
        if (!intersectsBounds(feature, safeBounds)) continue;
        features.push(feature);
      }
      return {
        providerId: 'faa-uasfm',
        providerName: 'FAA UAS Facility Maps（美国）',
        region: 'US',
        attribution: FAA_ATTRIBUTION,
        disclaimer: `${AIRSPACE_DISCLAIMER} 该图层仅适用于美国境内。`,
        fetchedAt: new Date().toISOString(),
        bounds: safeBounds,
        featureCount: features.length,
        truncated: parsed.exceededTransferLimit === true || features.length >= limit,
        geojson: { type: 'FeatureCollection', features },
      };
    },
  };
}

/* ------------------------------------------------------------------------------------------------
 * Europe · EUROCAE ED-269 (EASA UAS geographical zones)
 * ---------------------------------------------------------------------------------------------- */

export interface NaAEndpointEntry {
  /** ISO 3166-1 alpha-3 country code, as used by ED-269. */
  country: string;
  name: string;
  /** Official NAA portal publishing the ED-269 dataset; `null` until verified per member state. */
  officialPortalUrl: string | null;
  /** ED-269 dataset endpoint; supplied by the user from the official portal. */
  ed269EndpointUrl: string | null;
  note: string;
}

/**
 * Member-state registration structure. Dataset endpoints are deliberately left for the user (or a
 * later verified constant) instead of hardcoding unverified URLs; EUROCONTROL EAD Basic is not and
 * never will be a data source here.
 */
export const ED269_NAA_REGISTRY: readonly NaAEndpointEntry[] = [
  { country: 'DEU', name: 'DFS 德国航空安全局', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 DFS 官网获取 UAS 地理区域（ED-269）数据集地址后填入。' },
  { country: 'FRA', name: 'DGAC / SIA 法国航空信息服务', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 SIA 官网获取 ED-269 格式数据集地址后填入。' },
  { country: 'NLD', name: 'ILT / IenW 荷兰基础设施与水管理部', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 IenW 官网获取 ED-269 格式数据集下载地址后填入。' },
  { country: 'ITA', name: 'ENAC / D-Flight 意大利民航局', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 D-Flight 官方门户获取 ED-269 数据集地址后填入。' },
  { country: 'BEL', name: 'skeyes 比利时空管', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 skeyes 官方门户获取 ED-269 数据集地址后填入。' },
  { country: 'AUT', name: 'Austro Control 奥地利空管', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 Austro Control 官网获取 ED-269 数据集地址后填入。' },
  { country: 'ESP', name: 'AESA 西班牙航空安全局', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 AESA 官网获取 ED-269 数据集地址后填入。' },
  { country: 'SWE', name: 'Transportstyrelsen 瑞典交通局', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 Transportstyrelsen 官网获取 ED-269 数据集地址后填入。' },
  { country: 'FIN', name: 'Traficom 芬兰交通与通信局', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 Traficom 官网获取 ED-269 数据集地址后填入。' },
  { country: 'DNK', name: 'Trafikstyrelsen 丹麦交通局', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 Trafikstyrelsen 官网获取 ED-269 数据集地址后填入。' },
  { country: 'IRL', name: 'IAA 爱尔兰航空局', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 IAA 官网获取 ED-269 数据集地址后填入。' },
  { country: 'POL', name: 'PANSA 波兰空管', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 PANSA 官网获取 ED-269 数据集地址后填入。' },
  { country: 'CZE', name: 'ŘLP 捷克空管', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 ŘLP 官网获取 ED-269 数据集地址后填入。' },
  { country: 'PRT', name: 'NAV Portugal 葡萄牙空管', officialPortalUrl: null, ed269EndpointUrl: null, note: '请在 NAV Portugal 官网获取 ED-269 数据集地址后填入。' },
];

export function findEd269RegistryEntry(country: string): NaAEndpointEntry | null {
  const normalized = country.trim().toUpperCase();
  return ED269_NAA_REGISTRY.find((entry) => entry.country === normalized) ?? null;
}

export interface Ed269ProviderConfig {
  /** Stable provider id, e.g. `ed269-deu`. */
  id: string;
  /** ISO 3166-1 alpha-3 code of the member state. */
  country: string;
  name: string;
  /** HTTPS endpoint of the official NAA ED-269 dataset (GeoJSON or ED-269 JSON). */
  endpointUrl: string;
  attribution?: string | null;
  /** Optional official portal shown next to the attribution. */
  portalUrl?: string | null;
}

export function validateOfficialEndpointUrl(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new OfficialAirspaceError('INVALID_ENDPOINT', '官方数据源地址必须是文本');
  }
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 2_048) {
    throw new OfficialAirspaceError('INVALID_ENDPOINT', '官方数据源地址不合法');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OfficialAirspaceError('INVALID_ENDPOINT', '官方数据源地址不是合法的 URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new OfficialAirspaceError('INVALID_ENDPOINT', '官方数据源必须使用 https://');
  }
  if (parsed.username || parsed.password) {
    throw new OfficialAirspaceError('INVALID_ENDPOINT', '官方数据源地址不能内嵌账号密码');
  }
  if (!isPublicTileHostname(parsed.hostname)) {
    throw new OfficialAirspaceError('INVALID_ENDPOINT', '官方数据源不能指向本机或内网地址');
  }
  return trimmed;
}

function circleToRing(
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
  steps = 64,
): GeoPosition[] | null {
  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return null;
  if (Math.abs(centerLat) > 90 || Math.abs(centerLng) > 180) return null;
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters > 500_000) return null;
  const earthRadius = 6_371_008.8;
  const angular = radiusMeters / earthRadius;
  const lat0 = (centerLat * Math.PI) / 180;
  const lng0 = (centerLng * Math.PI) / 180;
  const ring: GeoPosition[] = [];
  for (let index = 0; index < steps; index += 1) {
    const bearing = (2 * Math.PI * index) / steps;
    const lat = Math.asin(
      Math.sin(lat0) * Math.cos(angular) + Math.cos(lat0) * Math.sin(angular) * Math.cos(bearing),
    );
    const lng =
      lng0 +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(lat0),
        Math.cos(angular) - Math.sin(lat0) * Math.sin(lat),
      );
    let lngDegrees = (lng * 180) / Math.PI;
    while (lngDegrees > 180) lngDegrees -= 360;
    while (lngDegrees < -180) lngDegrees += 360;
    ring.push([lngDegrees, (lat * 180) / Math.PI]);
  }
  ring.push(ring[0]);
  return ring;
}

interface Ed269ZoneVersion {
  identifier?: unknown;
  country?: unknown;
  name?: unknown;
  title?: unknown;
  type?: unknown;
  restriction?: unknown;
  reason?: unknown;
  otherReasonInfo?: unknown;
  message?: unknown;
  zoneAuthority?: unknown;
  geometry?: unknown;
  properties?: unknown;
}

function readEd269Pair(raw: unknown): GeoPosition | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const first = Number(raw[0]);
  const second = Number(raw[1]);
  if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
  // ED-269 publishes horizontal projections as [lat, lng]; tolerate swapped pairs.
  const candidates: GeoPosition[] = [
    [second, first],
    [first, second],
  ];
  for (const [lng, lat] of candidates) {
    if (lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90) return [lng, lat];
  }
  return null;
}

function readEd269Ring(raw: unknown): GeoPosition[] | null {
  if (!Array.isArray(raw)) return null;
  const ring: GeoPosition[] = [];
  for (const point of raw) {
    const position = readEd269Pair(point);
    if (position) ring.push(position);
  }
  if (ring.length < 3) return null;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first);
  return ring.length >= 4 ? ring : null;
}

function readEd269Projection(raw: unknown): GeoPosition[][][] {
  if (!raw || typeof raw !== 'object') return [];
  const projection = raw as {
    type?: unknown;
    coordinates?: unknown;
    center?: unknown;
    radius?: unknown;
  };
  const type = typeof projection.type === 'string' ? projection.type : '';
  if (type.toLowerCase() === 'circle') {
    if (!Array.isArray(projection.center) || projection.center.length < 2) return [];
    const center = readEd269Pair(projection.center);
    if (!center) return [];
    const radius = Number(projection.radius);
    const ring = circleToRing(center[1], center[0], radius);
    return ring ? [[ring]] : [];
  }
  if (type.toLowerCase() !== 'polygon' || !Array.isArray(projection.coordinates)) return [];
  const polygons: GeoPosition[][][] = [];
  for (const polygonRaw of projection.coordinates) {
    if (!Array.isArray(polygonRaw) || polygonRaw.length === 0) continue;
    // ED-269 nests polygon -> points (one ring implied). Tolerate GeoJSON-style polygon -> rings.
    const firstEntry = polygonRaw[0] as unknown;
    const looksLikeRings =
      Array.isArray(firstEntry) && Array.isArray((firstEntry as unknown[])[0]);
    if (looksLikeRings) {
      const rings: GeoPosition[][] = [];
      for (const ringRaw of polygonRaw) {
        const ring = readEd269Ring(ringRaw);
        if (ring) rings.push(ring);
      }
      if (rings.length > 0) polygons.push(rings);
      continue;
    }
    const ring = readEd269Ring(polygonRaw);
    if (ring) polygons.push([ring]);
  }
  return polygons;
}

function describeEd269VerticalLimit(geometry: unknown): string | null {
  if (!Array.isArray(geometry)) return null;
  for (const volume of geometry) {
    if (!volume || typeof volume !== 'object') continue;
    const record = volume as Record<string, unknown>;
    const unit = typeof record.uomDimensions === 'string' ? record.uomDimensions : 'M';
    const lower = record.lowerLimit;
    const upper = record.upperLimit;
    const lowerRef = typeof record.lowerVerticalReference === 'string' ? record.lowerVerticalReference : '';
    const upperRef = typeof record.upperVerticalReference === 'string' ? record.upperVerticalReference : '';
    const hasLower = typeof lower === 'number' || typeof lower === 'string';
    const hasUpper = typeof upper === 'number' || typeof upper === 'string';
    if (!hasLower && !hasUpper) continue;
    const lowerText = hasLower ? `${String(lower)} ${unit}${lowerRef ? ` ${lowerRef}` : ''}` : '';
    const upperText = hasUpper ? `${String(upper)} ${unit}${upperRef ? ` ${upperRef}` : ''}` : '';
    const label = [lowerText, upperText].filter(Boolean).join(' – ');
    if (label) return label;
  }
  return null;
}

function ed269AuthorityText(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  const names: string[] = [];
  for (const authority of raw) {
    if (!authority || typeof authority !== 'object') continue;
    const record = authority as Record<string, unknown>;
    const name = readStringAttribute(record, ['name', 'service', 'contactName'], 120);
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= 3) break;
  }
  return names.length > 0 ? names.join(' / ') : null;
}

function normalizeEd269Zone(
  raw: unknown,
  bounds: AirspaceBoundsWgs84,
  vertexBudget: { used: number; limit: number },
): AirspaceFeature | null {
  if (!raw || typeof raw !== 'object') return null;
  const zone = raw as Ed269ZoneVersion;
  const properties: Record<string, unknown> =
    zone.properties && typeof zone.properties === 'object'
      ? (zone.properties as Record<string, unknown>)
      : (zone as unknown as Record<string, unknown>);

  const volumeGeometry = Array.isArray(zone.geometry) ? zone.geometry : [];

  // A plain GeoJSON feature may be embedded instead of the ED-269 volume list.
  if (volumeGeometry.length === 0 && zone.properties && typeof zone.properties === 'object') {
    const remaining = vertexBudget.limit - vertexBudget.used;
    if (remaining <= 0) return null;
    const normalization = normalizeGeoJsonGeometry(
      (zone as { geometry?: unknown }).geometry,
      remaining,
    );
    if (normalization.geometry && !normalization.exceededVertexLimit) {
      vertexBudget.used += normalization.vertexCount;
      return buildEd269Feature(zone, properties, normalization.geometry, bounds);
    }
    return null;
  }

  const polygons: GeoPosition[][][] = [];
  for (const volume of volumeGeometry) {
    if (!volume || typeof volume !== 'object') continue;
    const record = volume as Record<string, unknown>;
    const projections = readEd269Projection(record.horizontalProjection);
    for (const polygon of projections) {
      if (vertexBudget.used >= vertexBudget.limit) break;
      const vertexCount = polygon.reduce((total, ring) => total + ring.length, 0);
      if (vertexBudget.used + vertexCount > vertexBudget.limit) break;
      vertexBudget.used += vertexCount;
      polygons.push(polygon);
    }
    if (vertexBudget.used >= vertexBudget.limit) break;
  }
  if (polygons.length === 0) return null;
  const geometry: GeoGeometry =
    polygons.length === 1
      ? { type: 'Polygon', coordinates: polygons[0] }
      : { type: 'MultiPolygon', coordinates: polygons };
  return buildEd269Feature(zone, properties, geometry, bounds);
}

function buildEd269Feature(
  zone: Ed269ZoneVersion,
  properties: Record<string, unknown>,
  geometry: GeoGeometry,
  bounds: AirspaceBoundsWgs84,
): AirspaceFeature | null {
  const feature: AirspaceFeature = {
    type: 'Feature',
    geometry,
    properties: {
      name: readStringAttribute(properties, ['name', 'title', 'identifier'], 160),
      description: readStringAttribute(properties, ['message', 'otherReasonInfo'], 300),
      restriction: readRestriction(properties.restriction),
      verticalLimit: describeEd269VerticalLimit(zone.geometry),
      attributes: collectAttributes(properties, [
        'identifier',
        'country',
        'type',
        'restriction',
        'region',
        'uSpaceClass',
      ]),
    },
  };
  const authority = ed269AuthorityText(properties.zoneAuthority);
  if (authority) feature.properties.attributes.zoneAuthority = authority;
  const reason = properties.reason;
  if (Array.isArray(reason)) {
    const reasons = reason
      .filter((item): item is string => typeof item === 'string')
      .map((item) => sanitizeGeoText(item, 40))
      .filter((item): item is string => Boolean(item));
    if (reasons.length > 0) feature.properties.attributes.reason = reasons.join(', ');
  }
  return intersectsBounds(feature, bounds) ? feature : null;
}

function parseEd269Document(
  text: string,
  bounds: AirspaceBoundsWgs84,
  limit: number,
): { features: AirspaceFeature[]; truncated: boolean } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new OfficialAirspaceError('INVALID_RESPONSE', 'ED-269 数据不是合法 JSON');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new OfficialAirspaceError('INVALID_RESPONSE', 'ED-269 数据顶层必须是对象');
  }
  const root = parsed as { features?: unknown; type?: unknown };
  if (!Array.isArray(root.features)) {
    throw new OfficialAirspaceError('INVALID_RESPONSE', 'ED-269 数据缺少 features 列表');
  }
  if (root.features.length > MAX_ED269_ZONES) {
    throw new OfficialAirspaceError('RESPONSE_TOO_LARGE', 'ED-269 数据的分区数量超过上限');
  }

  const vertexBudget = { used: 0, limit: MAX_AIRSPACE_VERTICES };
  const features: AirspaceFeature[] = [];
  let truncated = false;
  for (const zone of root.features) {
    if (features.length >= limit) {
      truncated = true;
      break;
    }
    const feature = normalizeEd269Zone(zone, bounds, vertexBudget);
    if (feature) features.push(feature);
  }
  return { features, truncated };
}

/**
 * Parse an ED-269 document the user downloaded from an official NAA portal (offline path).
 * The bounds default to the whole world; zones outside the given box are dropped.
 */
export function parseEd269Json(
  text: string,
  bounds: AirspaceBoundsWgs84 = { west: -180, south: -90, east: 180, north: 90 },
  limit = MAX_AIRSPACE_FEATURES,
): { features: AirspaceFeature[]; truncated: boolean } {
  const safeBounds = validateBounds(bounds, 360);
  return parseEd269Document(text, safeBounds, Math.max(1, Math.round(limit)));
}

/**
 * Convert official airspace features into the neutral `GeoFeature` shape, so a downloaded ED-269
 * file can also be stored as an offline `LocalFileSource` overlay.
 */
export function airspaceFeaturesToGeoFeatures(
  features: readonly AirspaceFeature[],
): GeoFeature[] {
  return features.map((feature) => {
    const restrictionLabel = feature.properties.restriction
      ? AIRSPACE_RESTRICTION_LABELS[feature.properties.restriction]
      : null;
    const detail = [
      restrictionLabel,
      feature.properties.verticalLimit,
      feature.properties.description,
    ]
      .filter((part): part is string => Boolean(part))
      .join(' · ');
    return {
      id: null,
      name: feature.properties.name ?? restrictionLabel ?? '空域分区',
      description: detail || null,
      color: null,
      links: [],
      geometry: feature.geometry,
    };
  });
}

export function createEd269Provider(config: Ed269ProviderConfig): OfficialAirspaceProvider {
  const country = String(config.country ?? '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(country)) {
    throw new OfficialAirspaceError('INVALID_ENDPOINT', 'ED-269 需要三位 ISO 国家代码（如 DEU）');
  }
  const endpointUrl = validateOfficialEndpointUrl(config.endpointUrl);
  const portalUrl = config.portalUrl ? validateOfficialEndpointUrl(config.portalUrl) : null;
  const name = sanitizeGeoText(config.name, 120) ?? `ED-269 空域（${country}）`;
  const attribution =
    sanitizeGeoText(config.attribution, 200) ??
    `${name} · EUROCAE ED-269 UAS 地理区域数据`;
  const origin = new URL(endpointUrl).origin;
  const disclaimer = `${AIRSPACE_DISCLAIMER} 欧洲数据以各成员国 NAA 公布的 ED-269 数据集为准，未使用 EUROCONTROL EAD Basic。`;

  return {
    id: config.id,
    region: `EU-${country}`,
    name,
    attribution: portalUrl ? `${attribution}（官方门户 ${portalUrl}）` : attribution,
    disclaimer,
    requiresKey: false,
    minZoom: 0,
    maxBoundsSpanDegrees: 180,
    async fetchGeoJson(bounds, options = {}) {
      const safeBounds = validateBounds(bounds, 180);
      const limit = Math.min(
        MAX_AIRSPACE_FEATURES,
        Math.max(1, Math.round(options.limit ?? MAX_AIRSPACE_FEATURES)),
      );
      const { text } = await fetchTextWithLimits(endpointUrl, {
        timeoutMs: clampTimeout(options.timeoutMs),
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        expectedOrigin: origin,
      });
      const { features, truncated } = parseEd269Document(text, safeBounds, limit);
      return {
        providerId: config.id,
        providerName: name,
        region: `EU-${country}`,
        attribution,
        disclaimer,
        fetchedAt: new Date().toISOString(),
        bounds: safeBounds,
        featureCount: features.length,
        truncated,
        geojson: { type: 'FeatureCollection', features },
      };
    },
  };
}

/* ------------------------------------------------------------------------------------------------
 * Other regions · OpenAIP BYO-Key reference tiles
 * ---------------------------------------------------------------------------------------------- */

export interface OpenAipReferenceLayer {
  id: 'openaip';
  region: 'GLOBAL_REFERENCE';
  name: string;
  attribution: string;
  disclaimer: string;
  licenseNotice: string;
  requiresKey: true;
  enabled: boolean;
  /** Template with a `{token}` placeholder; the actual key is never part of this object. */
  tileUrlTemplate: string | null;
  minZoom: number;
  maxZoom: number;
}

/**
 * OpenAIP is available only once the user supplies their own API key, and only as a raster
 * reference layer: OpenAIP has withdrawn public bbox/geo queries, so no geometry fetch is offered.
 */
export function createOpenAipReferenceLayer(apiKey?: string | null): OpenAipReferenceLayer {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  return {
    id: 'openaip',
    region: 'GLOBAL_REFERENCE',
    name: 'OpenAIP 航空参考层（BYO-Key）',
    attribution: OPENAIP_ATTRIBUTION,
    disclaimer: `${AIRSPACE_DISCLAIMER} ${OPENAIP_REFERENCE_NOTICE}`,
    licenseNotice: OPENAIP_LICENSE_NOTICE,
    requiresKey: true,
    enabled: Boolean(key),
    tileUrlTemplate: key ? OPENAIP_TILE_TEMPLATE : null,
    minZoom: 4,
    maxZoom: 14,
  };
}

export function buildOpenAipTileUrl(apiKey: string, z: number, x: number, y: number): string {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) {
    throw new OfficialAirspaceError('MISSING_KEY', 'OpenAIP 需要先填入你自己的 API Key');
  }
  if (!Number.isInteger(z) || z < 0 || z > 22) {
    throw new OfficialAirspaceError('INVALID_BOUNDS', '瓦片 z 级别不合法');
  }
  const tilesPerAxis = 2 ** z;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= tilesPerAxis || y >= tilesPerAxis) {
    throw new OfficialAirspaceError('INVALID_BOUNDS', '瓦片 x/y 坐标不合法');
  }
  const url = OPENAIP_TILE_TEMPLATE.replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
    .replace('{token}', encodeURIComponent(key));
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'api.tiles.openaip.net') {
    throw new OfficialAirspaceError('UNSAFE_REDIRECT', 'OpenAIP 瓦片地址校验失败');
  }
  return url;
}

/** Draft ready for `createCustomTileSource`; the key is stored separately as the layer token. */
export function toOpenAipCustomTileDraft(apiKey: string): CustomTileSourceDraft {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) {
    throw new OfficialAirspaceError('MISSING_KEY', 'OpenAIP 需要先填入你自己的 API Key');
  }
  return {
    name: 'OpenAIP 航空参考层',
    urlTemplate: OPENAIP_TILE_TEMPLATE,
    tileType: 'raster',
    attribution: OPENAIP_ATTRIBUTION,
    token: key,
    minZoom: 4,
    maxZoom: 14,
  };
}
