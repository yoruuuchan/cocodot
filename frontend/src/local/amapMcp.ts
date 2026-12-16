// SPDX-License-Identifier: AGPL-3.0-only
/**
 * AMap Official Streamable HTTP MCP Client (zero extra key: reuses `webServiceKey`).
 *
 * COMPLIANCE BOUNDARY (AMap Terms of Service §3.5 / §7.3):
 * All payloads returned by AMap MCP (`maps_weather`, `maps_around_search`, `maps_text_search`)
 * are strictly ephemeral in-memory session state for live display and interactive planning ONLY.
 * This module maintains ZERO response caching and NEVER persists raw MCP responses to
 * localStorage, IndexedDB, SQLite, ZIP backups, or file exports.
 */
import { CapacitorHttp } from '@capacitor/core';
import { ApiClientError, isLocalFirstMode } from '../api/client';
import type { Gcj02, Wgs84 } from '../api/types';
import { hasLocalAmapWebServiceKey, isNativeApp, loadLocalAmapConfig } from './amapKeys';
import { gcj02ToWgs84, haversineMeters, isValidWgs84 } from './coords';

export const AMAP_MCP_ENDPOINT = 'https://mcp.amap.com/mcp';
export const AMAP_MCP_PROXY_PATH = '/api/v1/maps/mcp';
const DEFAULT_MCP_TIMEOUT_MS = 10_000;
const MCP_PROTOCOL_VERSION = '2025-03-26';

export type AmapMcpToolName = 'maps_weather' | 'maps_around_search' | 'maps_text_search';

export interface McpToolTrace {
  tool: AmapMcpToolName;
  summary: string;
  ok: boolean;
  elapsedMs: number;
  source: 'amap-mcp' | 'amap-fallback';
}

export interface McpWeatherForecast {
  date: string;
  dayWeather: string;
  nightWeather: string | null;
  dayTempC: number | null;
  nightTempC: number | null;
  windPower: string | null;
}

export interface McpWeatherSummary {
  city: string;
  weather: string;
  temperatureC: number | null;
  dayTempC: number | null;
  nightTempC: number | null;
  windDirection: string | null;
  windPower: string | null;
  humidity: string | null;
  reportTime: string | null;
  outdoorFriendly: boolean;
  photoTip: string;
  forecasts: McpWeatherForecast[];
}

export interface McpPoiCandidate {
  providerId: string;
  name: string;
  address: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  adcode: string | null;
  type: string | null;
  distanceMeters: number | null;
  coordinate: Wgs84;
  amapCoordinate: Gcj02;
}

export interface McpWeatherResult {
  weather: McpWeatherSummary;
  trace: McpToolTrace;
}

export interface McpPoiSearchResult {
  items: McpPoiCandidate[];
  trace: McpToolTrace;
}

export interface McpAroundSearchParams {
  center: Gcj02;
  keywords: string;
  radiusMeters?: number;
}

export interface McpTextSearchParams {
  keywords: string;
  city?: string;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: Record<string, unknown>;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

interface TransportHttpResponse {
  status: number;
  contentType: string;
  sessionId: string | null;
  bodyText: string;
}

// Ephemeral in-memory Streamable HTTP session handle only (never persisted; cleared on key change).
let activeSessionId: string | null = null;
let activeSessionKey: string | null = null;
let rpcCounter = 1;

export function resetAmapMcpSession(): void {
  activeSessionId = null;
  activeSessionKey = null;
}

export function hasAmapMcpAvailable(): boolean {
  if (!isNativeApp() && !isLocalFirstMode()) {
    return true;
  }
  return hasLocalAmapWebServiceKey();
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function asNonEmptyString(val: unknown): string | null {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'string' && val[0].trim()) {
    return val[0].trim();
  }
  return null;
}

function asFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/°c?$/i, '');
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function parseLocationPair(raw: unknown): { lng: number; lat: number } | null {
  if (typeof raw === 'string') {
    const parts = raw.split(',').map((s) => Number(s.trim()));
    if (parts.length === 2 && isValidWgs84(parts[0], parts[1])) {
      return { lng: parts[0], lat: parts[1] };
    }
    return null;
  }
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    const lng = asFiniteNumber(rec.lng ?? rec.longitude);
    const lat = asFiniteNumber(rec.lat ?? rec.latitude);
    if (lng !== null && lat !== null && isValidWgs84(lng, lat)) {
      return { lng, lat };
    }
  }
  return null;
}

function readHeaderCaseInsensitive(
  headers: Record<string, string> | Headers | undefined,
  target: string,
): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(target);
  }
  const lower = target.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, string>)) {
    if (k.toLowerCase() === lower && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return null;
}

function withTimeoutSignal(
  externalSignal: AbortSignal | undefined,
  timeoutMs = DEFAULT_MCP_TIMEOUT_MS,
): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Timeout', 'AbortError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

/**
 * Parse Streamable HTTP MCP response body, supporting both `application/json`
 * and `text/event-stream` (SSE `data:` framing).
 */
export function parseMcpResponseBody(bodyText: string, contentType: string): JsonRpcResponse {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', '高德 MCP 返回了空响应');
  }

  const normalizedType = contentType.split(';', 1)[0].trim().toLowerCase();
  if (normalizedType === 'text/event-stream' || /^(?:event:|data:)/m.test(trimmed)) {
    const candidates: JsonRpcResponse[] = [];
    let dataBuffer: string[] = [];

    const flush = () => {
      if (dataBuffer.length === 0) return;
      const joined = dataBuffer.join('\n').trim();
      dataBuffer = [];
      if (!joined || joined === '[DONE]') return;
      try {
        const parsed = JSON.parse(joined) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          candidates.push(parsed as JsonRpcResponse);
        }
      } catch {
        // Ignore non-JSON SSE heartbeat/comment events.
      }
    };

    for (const rawLine of trimmed.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) {
        flush();
      } else if (line.startsWith('data:')) {
        dataBuffer.push(line.slice(5).trimStart());
      }
    }
    flush();

    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      if ('result' in candidates[i] || 'error' in candidates[i]) {
        return candidates[i];
      }
    }
    if (candidates.length > 0) {
      return candidates[candidates.length - 1];
    }
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', '高德 MCP 流式响应格式异常');
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as JsonRpcResponse;
    }
  } catch {
    // Fall through to structured error.
  }
  throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', '高德 MCP 返回了无效的 JSON 数据');
}

function classifyMcpUpstreamError(message: string, fallbackStatus = 502): ApiClientError {
  const upper = message.toUpperCase();
  if (
    upper.includes('OVER_QUOTA') ||
    upper.includes('QPS') ||
    upper.includes('LIMIT') ||
    upper.includes('10003') ||
    upper.includes('10004') ||
    upper.includes('10019')
  ) {
    return new ApiClientError(
      429,
      'MAP_QUOTA_EXCEEDED',
      '高德 MCP 调用配额或频率已达上限，请稍后再试',
    );
  }
  if (upper.includes('INVALID_USER_KEY') || upper.includes('USERKEY_PLAT_NOMATCH')) {
    return new ApiClientError(
      502,
      'MAP_UPSTREAM_ERROR',
      '高德 Web 服务 Key 无效或类型不匹配，请检查设置中的 Web 服务 Key',
    );
  }
  return new ApiClientError(
    fallbackStatus,
    'MAP_UPSTREAM_ERROR',
    message ? `高德 MCP 调用失败：${message}` : '高德 MCP 调用失败，请稍后重试',
  );
}

function needsSessionInitialize(status: number, bodyText: string, rpc?: JsonRpcResponse): boolean {
  if (status === 400 || status === 404) {
    const lower = bodyText.toLowerCase();
    if (lower.includes('session') || lower.includes('initialize') || lower.includes('mcp-session-id')) {
      return true;
    }
  }
  const rpcMsg = rpc?.error?.message?.toLowerCase() ?? '';
  if (rpcMsg && (rpcMsg.includes('session') || rpcMsg.includes('initialize') || rpcMsg.includes('not initialized'))) {
    return true;
  }
  return false;
}

async function postDirectAmapMcp(
  webServiceKey: string,
  payload: Record<string, unknown>,
  sessionId: string | null,
  signal?: AbortSignal,
): Promise<TransportHttpResponse> {
  signal?.throwIfAborted();
  const url = `${AMAP_MCP_ENDPOINT}?key=${encodeURIComponent(webServiceKey)}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (sessionId) {
    headers['Mcp-Session-Id'] = sessionId;
  }

  if (isNativeApp()) {
    const res = await CapacitorHttp.post({
      url,
      headers,
      data: payload,
      connectTimeout: 8000,
      readTimeout: DEFAULT_MCP_TIMEOUT_MS,
    });
    signal?.throwIfAborted();
    const bodyText =
      typeof res.data === 'string'
        ? res.data
        : res.data === undefined || res.data === null
          ? ''
          : JSON.stringify(res.data);
    return {
      status: res.status,
      contentType: readHeaderCaseInsensitive(res.headers, 'content-type') || 'application/json',
      sessionId: readHeaderCaseInsensitive(res.headers, 'mcp-session-id'),
      bodyText,
    };
  }

  const { signal: combinedSignal, didTimeout, cleanup } = withTimeoutSignal(signal);
  try {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: combinedSignal,
      });
    } catch (err) {
      if (didTimeout()) {
        throw new ApiClientError(504, 'MAP_UPSTREAM_TIMEOUT', '高德 MCP 请求超时，请稍后重试');
      }
      if (isAbortError(err)) throw err;
      throw new ApiClientError(
        502,
        'MAP_UPSTREAM_ERROR',
        '浏览器直连高德 MCP 受到跨域或网络限制，请在安卓 App 或自托管后端模式下使用',
      );
    }

    const bodyText = await response.text();
    return {
      status: response.status,
      contentType: response.headers.get('content-type') || 'application/json',
      sessionId: response.headers.get('mcp-session-id'),
      bodyText,
    };
  } finally {
    cleanup();
  }
}

async function postBackendMcpProxy(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<JsonRpcResponse> {
  const { signal: combinedSignal, didTimeout, cleanup } = withTimeoutSignal(signal);
  try {
    let response: Response;
    try {
      response = await fetch(AMAP_MCP_PROXY_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'same-origin',
        signal: combinedSignal,
      });
    } catch (err) {
      if (didTimeout()) {
        throw new ApiClientError(504, 'MAP_UPSTREAM_TIMEOUT', '高德 MCP 代理请求超时，请稍后重试');
      }
      if (isAbortError(err)) throw err;
      throw new ApiClientError(0, 'NETWORK_ERROR', '无法连接后端 MCP 代理服务');
    }

    const contentType = response.headers.get('content-type') || '';
    const bodyText = await response.text();
    if (!response.ok) {
      let code: ApiClientError['code'] = response.status === 429 ? 'MAP_QUOTA_EXCEEDED' : 'MAP_UPSTREAM_ERROR';
      let message = `后端高德 MCP 代理返回 HTTP ${response.status}`;
      if (contentType.includes('application/json')) {
        try {
          const parsed = JSON.parse(bodyText) as { error?: { code?: ApiClientError['code']; message?: string } };
          if (parsed.error?.code) code = parsed.error.code;
          if (parsed.error?.message) message = parsed.error.message;
        } catch {
          // ignore malformed error JSON
        }
      }
      throw new ApiClientError(response.status, code, message);
    }

    return parseMcpResponseBody(bodyText, contentType);
  } finally {
    cleanup();
  }
}

async function callAmapMcpTool(
  tool: AmapMcpToolName,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  signal?.throwIfAborted();
  const id = rpcCounter++;
  const rpcPayload: Record<string, unknown> = {
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: {
      name: tool,
      arguments: args,
    },
  };

  let rpcResponse: JsonRpcResponse;

  // Routing policy:
  // 1) Self-hosted server mode on Web -> prefer same-origin POST /api/v1/maps/mcp (server injects key).
  // 2) Native Android (CapacitorHttp) or Web with local webServiceKey -> direct Streamable HTTP MCP.
  if (!isNativeApp() && !isLocalFirstMode()) {
    rpcResponse = await postBackendMcpProxy(rpcPayload, signal);
  } else {
    const { webServiceKey } = loadLocalAmapConfig();
    if (!webServiceKey) {
      throw new ApiClientError(
        503,
        'MAP_NOT_CONFIGURED',
        '请先在「设置 → 地图与服务 → 高德地图 Key」配置高德 Web 服务 Key，即可使用高德 MCP 能力',
      );
    }

    if (activeSessionKey !== webServiceKey) {
      activeSessionId = null;
      activeSessionKey = webServiceKey;
    }

    let httpRes = await postDirectAmapMcp(webServiceKey, rpcPayload, activeSessionId, signal);
    if (httpRes.sessionId) {
      activeSessionId = httpRes.sessionId;
    }
    if (httpRes.status === 429) {
      throw new ApiClientError(429, 'MAP_QUOTA_EXCEEDED', '高德 MCP 请求频率超限，请稍后再试');
    }

    let parsedMaybe: JsonRpcResponse | undefined;
    if (httpRes.status >= 200 && httpRes.status < 300) {
      parsedMaybe = parseMcpResponseBody(httpRes.bodyText, httpRes.contentType);
    }

    if (needsSessionInitialize(httpRes.status, httpRes.bodyText, parsedMaybe)) {
      const initPayload = {
        jsonrpc: '2.0',
        id: `init-${rpcCounter++}`,
        method: 'initialize',
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'cocodot', version: '1.3.1' },
        },
      };
      const initRes = await postDirectAmapMcp(webServiceKey, initPayload, null, signal);
      if (initRes.status < 200 || initRes.status >= 300) {
        throw classifyMcpUpstreamError(`MCP 会话初始化失败（HTTP ${initRes.status}）`);
      }
      activeSessionId = initRes.sessionId ?? activeSessionId;
      httpRes = await postDirectAmapMcp(webServiceKey, rpcPayload, activeSessionId, signal);
      if (httpRes.sessionId) {
        activeSessionId = httpRes.sessionId;
      }
      if (httpRes.status === 429) {
        throw new ApiClientError(429, 'MAP_QUOTA_EXCEEDED', '高德 MCP 请求频率超限，请稍后再试');
      }
      if (httpRes.status < 200 || httpRes.status >= 300) {
        throw classifyMcpUpstreamError(`HTTP ${httpRes.status}`);
      }
      rpcResponse = parseMcpResponseBody(httpRes.bodyText, httpRes.contentType);
    } else if (httpRes.status < 200 || httpRes.status >= 300) {
      throw classifyMcpUpstreamError(`HTTP ${httpRes.status}`);
    } else {
      rpcResponse = parsedMaybe!;
    }
  }

  if (rpcResponse.error) {
    throw classifyMcpUpstreamError(
      rpcResponse.error.message || `错误码 ${rpcResponse.error.code ?? 'unknown'}`,
    );
  }
  if (!rpcResponse.result || typeof rpcResponse.result !== 'object') {
    throw new ApiClientError(502, 'MAP_UPSTREAM_ERROR', '高德 MCP 未返回有效结果');
  }

  const resultObj = rpcResponse.result;
  if (resultObj.isError === true) {
    const errText = extractToolTextPayload(resultObj) || '工具执行返回错误';
    throw classifyMcpUpstreamError(errText);
  }
  return resultObj;
}

function extractToolTextPayload(result: Record<string, unknown>): string | null {
  const content = result.content;
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const part of content) {
      if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
        const text = ((part as { text: string }).text).trim();
        if (text) texts.push(text);
      }
    }
    if (texts.length > 0) return texts.join('\n');
  }
  if (typeof result.text === 'string' && result.text.trim()) {
    return result.text.trim();
  }
  return null;
}

function extractStructuredToolPayload(result: Record<string, unknown>): Record<string, unknown> {
  if (result.structuredContent && typeof result.structuredContent === 'object' && !Array.isArray(result.structuredContent)) {
    return result.structuredContent as Record<string, unknown>;
  }
  const text = extractToolTextPayload(result);
  if (text) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return { rawText: text };
    }
  }
  return result;
}

function buildOutdoorPhotoAdvice(
  weather: string,
  tempC: number | null,
  windPower: string | null,
): { outdoorFriendly: boolean; photoTip: string } {
  const w = weather || '';
  if (/暴雨|大雨|雷阵雨|台风|暴雪|冰雹|沙尘暴/.test(w)) {
    return {
      outdoorFriendly: false,
      photoTip: `${w}天气不适合户外扫街，建议优先室内展馆或咖啡店避雨`,
    };
  }
  if (/小雨|中雨|阵雨|雨夹雪|雾霾|重度霾|浮尘|扬沙/.test(w)) {
    return {
      outdoorFriendly: false,
      photoTip: `${w}天地面反光有氛围，但记得带伞并做好相机防潮，减少长距离步行`,
    };
  }
  const windMax = windPower ? Math.max(...(windPower.match(/\d+/g)?.map(Number) ?? [0])) : 0;
  if (windMax >= 6) {
    return {
      outdoorFriendly: false,
      photoTip: `风力较大（${windPower}级），江边与高处拍摄注意防风保暖`,
    };
  }
  if (tempC !== null && tempC >= 35) {
    return {
      outdoorFriendly: true,
      photoTip: `气温偏高（${tempC}°C），建议避开正午，留到傍晚黄金时刻再走户外段`,
    };
  }
  if (tempC !== null && tempC <= 4) {
    return {
      outdoorFriendly: true,
      photoTip: `气温偏冷（${tempC}°C），户外拍照注意保暖与电池续航`,
    };
  }
  if (/晴/.test(w)) {
    return {
      outdoorFriendly: true,
      photoTip: '晴朗通透，非常适合户外 Citywalk，日落前 45 分钟光线最出片',
    };
  }
  if (/多云|少云|晴间多云/.test(w)) {
    return {
      outdoorFriendly: true,
      photoTip: '多云柔光不刺眼，全天都适合扫街和建筑拍照，傍晚易出晚霞',
    };
  }
  if (/阴/.test(w)) {
    return {
      outdoorFriendly: true,
      photoTip: '阴天散射光柔和，适合拍老街人文与建筑细节，江景反差偏平',
    };
  }
  return {
    outdoorFriendly: true,
    photoTip: '整体适合户外散步与探店，出发前可留意临近降水变化',
  };
}

function normalizeWeatherPayload(
  requestedCity: string,
  payload: Record<string, unknown>,
): McpWeatherSummary {
  const lives = Array.isArray(payload.lives)
    ? (payload.lives as Array<Record<string, unknown>>)
    : [];
  const rawForecasts = Array.isArray(payload.forecasts)
    ? (payload.forecasts as Array<Record<string, unknown>>)
    : [];

  // AMap maps_weather may wrap casts inside forecasts[0].casts OR directly in forecasts[].
  let forecastRows: Array<Record<string, unknown>> = [];
  let forecastCity: string | null = null;
  if (rawForecasts.length > 0 && Array.isArray(rawForecasts[0]?.casts)) {
    forecastCity = asNonEmptyString(rawForecasts[0].city);
    forecastRows = rawForecasts[0].casts as Array<Record<string, unknown>>;
  } else {
    forecastRows = rawForecasts;
  }

  const forecasts: McpWeatherForecast[] = [];
  for (const row of forecastRows.slice(0, 4)) {
    if (!row || typeof row !== 'object') continue;
    const dayWeather = asNonEmptyString(row.dayweather ?? row.weather);
    const date = asNonEmptyString(row.date);
    if (!dayWeather && !date) continue;
    forecasts.push({
      date: date || '',
      dayWeather: dayWeather || '未知',
      nightWeather: asNonEmptyString(row.nightweather),
      dayTempC: asFiniteNumber(row.daytemp ?? row.temperature),
      nightTempC: asFiniteNumber(row.nighttemp),
      windPower: asNonEmptyString(row.daypower ?? row.windpower),
    });
  }

  const live = lives[0];
  const today = forecasts[0];
  const city =
    asNonEmptyString(live?.city) ??
    asNonEmptyString(payload.city) ??
    forecastCity ??
    requestedCity;
  const weather =
    asNonEmptyString(live?.weather) ??
    asNonEmptyString(payload.weather) ??
    today?.dayWeather ??
    '晴/多云';
  const temperatureC =
    asFiniteNumber(live?.temperature ?? payload.temperature) ?? today?.dayTempC ?? null;
  const dayTempC = today?.dayTempC ?? temperatureC;
  const nightTempC = today?.nightTempC ?? null;
  const windDirection =
    asNonEmptyString(live?.winddirection ?? payload.winddirection) ??
    asNonEmptyString(forecastRows[0]?.daywind);
  const windPower =
    asNonEmptyString(live?.windpower ?? payload.windpower) ?? today?.windPower ?? null;
  const humidity = asNonEmptyString(live?.humidity ?? payload.humidity);
  const reportTime = asNonEmptyString(live?.reporttime ?? payload.reporttime);

  const { outdoorFriendly, photoTip } = buildOutdoorPhotoAdvice(weather, temperatureC, windPower);

  return {
    city,
    weather,
    temperatureC,
    dayTempC,
    nightTempC,
    windDirection,
    windPower,
    humidity,
    reportTime,
    outdoorFriendly,
    photoTip,
    forecasts,
  };
}

function normalizePoiCandidates(
  payload: Record<string, unknown>,
  center?: Gcj02,
): McpPoiCandidate[] {
  const rawPois = Array.isArray(payload.pois)
    ? (payload.pois as Array<Record<string, unknown>>)
    : Array.isArray(payload.results)
      ? (payload.results as Array<Record<string, unknown>>)
      : Array.isArray(payload.items)
        ? (payload.items as Array<Record<string, unknown>>)
        : [];

  const seen = new Set<string>();
  const items: McpPoiCandidate[] = [];

  for (const row of rawPois) {
    if (!row || typeof row !== 'object') continue;
    const loc = parseLocationPair(row.location ?? row.coordinate);
    if (!loc) continue;
    const wgs = gcj02ToWgs84(loc.lng, loc.lat);
    if (!isValidWgs84(wgs.lng, wgs.lat)) continue;

    const providerId =
      asNonEmptyString(row.id) ?? `${loc.lng.toFixed(6)},${loc.lat.toFixed(6)}`;
    if (seen.has(providerId)) continue;
    seen.add(providerId);

    const parsedDistance = asFiniteNumber(row.distance);
    const distanceMeters =
      parsedDistance !== null
        ? Math.round(parsedDistance)
        : center
          ? Math.round(haversineMeters(center, loc))
          : null;

    items.push({
      providerId,
      name: asNonEmptyString(row.name) ?? '未命名地点',
      address: asNonEmptyString(row.address),
      province: asNonEmptyString(row.pname ?? row.province),
      city: asNonEmptyString(row.cityname ?? row.city),
      district: asNonEmptyString(row.adname ?? row.district),
      adcode: asNonEmptyString(row.adcode),
      type: asNonEmptyString(row.type ?? row.typecode),
      distanceMeters,
      coordinate: wgs,
      amapCoordinate: { lng: loc.lng, lat: loc.lat, coordinateSystem: 'GCJ02' },
    });
  }

  return items;
}

/**
 * Call AMap MCP `maps_weather` and return a structured ephemeral weather summary + UI trace.
 */
export async function mcpGetWeather(
  city: string,
  signal?: AbortSignal,
): Promise<McpWeatherResult> {
  const trimmedCity = city.trim();
  if (!trimmedCity) {
    throw new ApiClientError(422, 'VALIDATION_ERROR', '请先指定要查询天气的城市名');
  }
  const started = nowMs();
  const rawResult = await callAmapMcpTool('maps_weather', { city: trimmedCity }, signal);
  const structured = extractStructuredToolPayload(rawResult);
  const weather = normalizeWeatherPayload(trimmedCity, structured);
  const tempLabel =
    weather.dayTempC !== null && weather.nightTempC !== null
      ? `${weather.nightTempC}~${weather.dayTempC}°C`
      : weather.temperatureC !== null
        ? `${weather.temperatureC}°C`
        : '';

  return {
    weather,
    trace: {
      tool: 'maps_weather',
      summary: `${weather.city} ${weather.weather}${tempLabel ? ` ${tempLabel}` : ''}`,
      ok: true,
      elapsedMs: Math.max(1, Math.round(nowMs() - started)),
      source: 'amap-mcp',
    },
  };
}

/**
 * Call AMap MCP `maps_around_search` around a GCJ-02 center point and return ephemeral POI candidates.
 */
export async function mcpSearchAround(
  params: McpAroundSearchParams,
  signal?: AbortSignal,
): Promise<McpPoiSearchResult> {
  const keywords = params.keywords.trim();
  if (!keywords) {
    throw new ApiClientError(422, 'VALIDATION_ERROR', '请提供周边搜索关键词');
  }
  if (!isValidWgs84(params.center.lng, params.center.lat)) {
    throw new ApiClientError(422, 'VALIDATION_ERROR', '周边搜索中心坐标无效');
  }
  const radius = Math.min(50_000, Math.max(100, Math.round(params.radiusMeters ?? 2000)));
  const started = nowMs();
  const rawResult = await callAmapMcpTool(
    'maps_around_search',
    {
      location: `${params.center.lng.toFixed(6)},${params.center.lat.toFixed(6)}`,
      keywords,
      radius: String(radius),
    },
    signal,
  );
  const structured = extractStructuredToolPayload(rawResult);
  const items = normalizePoiCandidates(structured, params.center);

  return {
    items,
    trace: {
      tool: 'maps_around_search',
      summary: `周边 ${radius >= 1000 ? `${(radius / 1000).toFixed(1)} km` : `${radius} m`} 搜「${keywords}」找到 ${items.length} 个候选`,
      ok: true,
      elapsedMs: Math.max(1, Math.round(nowMs() - started)),
      source: 'amap-mcp',
    },
  };
}

/**
 * Call AMap MCP `maps_text_search` and return normalized ephemeral POI candidates.
 */
export async function mcpSearchText(
  params: McpTextSearchParams,
  signal?: AbortSignal,
): Promise<McpPoiSearchResult> {
  const keywords = params.keywords.trim();
  if (!keywords) {
    throw new ApiClientError(422, 'VALIDATION_ERROR', '请提供搜索关键词');
  }
  const city = params.city?.trim();
  const started = nowMs();
  const rawResult = await callAmapMcpTool(
    'maps_text_search',
    {
      keywords,
      ...(city ? { city } : {}),
    },
    signal,
  );
  const structured = extractStructuredToolPayload(rawResult);
  const items = normalizePoiCandidates(structured);

  return {
    items,
    trace: {
      tool: 'maps_text_search',
      summary: `${city ? `${city} ` : ''}检索「${keywords}」匹配 ${items.length} 个结果`,
      ok: true,
      elapsedMs: Math.max(1, Math.round(nowMs() - started)),
      source: 'amap-mcp',
    },
  };
}
