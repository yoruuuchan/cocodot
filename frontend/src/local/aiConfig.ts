// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Optional client-side OpenAI-compatible AI configuration.
 *
 * Stored ONLY in an isolated localStorage key (`urbex-local-ai-config-v1`) on this device.
 * Never written to IndexedDB, ZIP backups, GeoJSON exports, or shared cards.
 */
import { CapacitorHttp } from '@capacitor/core';
import { isNativeApp } from './amapKeys';
import { sanitizeExternalUrl } from './urlSafety';

export const LOCAL_AI_CONFIG_STORAGE_KEY = 'urbex-local-ai-config-v1';
const AI_MODELS_FETCH_TIMEOUT_MS = 12_000;

export interface LocalAiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

const EMPTY_AI_CONFIG: LocalAiConfig = {
  baseUrl: '',
  apiKey: '',
  model: '',
};

/**
 * Strictly validate and normalize an OpenAI-compatible API base URL.
 * Requires HTTPS, rejects credentials/whitespace/control chars/query/hash,
 * and strips trailing slashes and a redundant `/chat/completions` suffix.
 */
export function sanitizeAiBaseUrl(raw: unknown): string | null {
  const safe = sanitizeExternalUrl(raw);
  if (!safe) return null;

  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.search || parsed.hash) return null;

  const normalizedPath = parsed.pathname
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');

  return `${parsed.origin}${normalizedPath}`;
}

export function isValidAiBaseUrl(raw: unknown): raw is string {
  return sanitizeAiBaseUrl(raw) !== null;
}

function readStoredAiConfig(): Partial<LocalAiConfig> | null {
  try {
    const raw = localStorage.getItem(LOCAL_AI_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Partial<LocalAiConfig>;
  } catch {
    return null;
  }
}

export function loadLocalAiConfig(): LocalAiConfig {
  const parsed = readStoredAiConfig();
  if (!parsed) return { ...EMPTY_AI_CONFIG };

  const baseUrl =
    typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
      ? (sanitizeAiBaseUrl(parsed.baseUrl) ?? '')
      : '';
  const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
  const model = typeof parsed.model === 'string' ? parsed.model.trim() : '';

  return { baseUrl, apiKey, model };
}

export function saveLocalAiConfig(next: Partial<LocalAiConfig>): LocalAiConfig {
  const current = loadLocalAiConfig();
  const rawBaseUrl = next.baseUrl !== undefined ? next.baseUrl.trim() : current.baseUrl;
  let normalizedBaseUrl = '';

  if (rawBaseUrl) {
    const sanitized = sanitizeAiBaseUrl(rawBaseUrl);
    if (!sanitized) {
      throw new Error('AI 接口地址必须使用有效的 HTTPS 链接，且不能包含账号密码或查询参数');
    }
    normalizedBaseUrl = sanitized;
  }

  const merged: LocalAiConfig = {
    baseUrl: normalizedBaseUrl,
    apiKey: next.apiKey !== undefined ? next.apiKey.trim() : current.apiKey,
    model: next.model !== undefined ? next.model.trim() : current.model,
  };

  try {
    localStorage.setItem(LOCAL_AI_CONFIG_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
  return merged;
}

export function clearLocalAiConfig(): void {
  try {
    localStorage.removeItem(LOCAL_AI_CONFIG_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function hasLocalAiConfig(cfg: LocalAiConfig = loadLocalAiConfig()): boolean {
  return Boolean(sanitizeAiBaseUrl(cfg.baseUrl) && cfg.apiKey.trim() && cfg.model.trim());
}

/**
 * Mask an API key or secret for safe display in settings UI and screenshots.
 */
export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Extract unique model IDs from an OpenAI-compatible `/models` response payload.
 */
export function parseAiModelsPayload(payload: unknown): string[] {
  const rawList: unknown[] = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? Array.isArray((payload as { data?: unknown }).data)
        ? ((payload as { data: unknown[] }).data)
        : Array.isArray((payload as { models?: unknown }).models)
          ? ((payload as { models: unknown[] }).models)
          : []
      : [];

  const seen = new Set<string>();
  const models: string[] = [];

  for (const item of rawList) {
    let rawId = '';
    if (typeof item === 'string') {
      rawId = item;
    } else if (item && typeof item === 'object') {
      const record = item as { id?: unknown; name?: unknown };
      if (typeof record.id === 'string') {
        rawId = record.id;
      } else if (typeof record.name === 'string') {
        rawId = record.name;
      }
    }
    const normalized = rawId.trim().replace(/^models\//i, '');
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    models.push(normalized);
  }

  models.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return models;
}

/**
 * Fetch available model IDs from an OpenAI-compatible `/models` endpoint.
 * Ephemeral UI helper only; fetched model lists are never persisted to disk.
 */
export async function fetchAvailableAiModels(
  input: { baseUrl: string; apiKey: string },
  signal?: AbortSignal,
): Promise<string[]> {
  const baseUrl = sanitizeAiBaseUrl(input.baseUrl);
  if (!baseUrl) {
    throw new Error('请先填写有效的 HTTPS 接口地址（如 https://api.deepseek.com/v1）');
  }
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    throw new Error('请先填写 API Key 再拉取模型列表');
  }

  const endpoint = `${baseUrl}/models`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };

  let rawData: unknown;
  if (isNativeApp()) {
    const res = await CapacitorHttp.get({
      url: endpoint,
      headers,
      connectTimeout: 8000,
      readTimeout: AI_MODELS_FETCH_TIMEOUT_MS,
    });
    signal?.throwIfAborted();
    if (res.status === 401 || res.status === 403) {
      throw new Error('API Key 校验未通过，请检查 Key 是否正确');
    }
    if (res.status === 404) {
      throw new Error('该接口暂不支持拉取模型列表，请手动填写模型名称');
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`拉取模型失败（HTTP ${res.status}），可手动填写模型名称`);
    }
    if (typeof res.data === 'string') {
      try {
        rawData = JSON.parse(res.data) as unknown;
      } catch {
        throw new Error('接口返回的模型列表格式无法识别，请手动填写模型名称');
      }
    } else {
      rawData = res.data;
    }
  } else {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), AI_MODELS_FETCH_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        throw new Error('API Key 校验未通过，请检查 Key 是否正确');
      }
      if (response.status === 404) {
        throw new Error('该接口暂不支持拉取模型列表，请手动填写模型名称');
      }
      if (!response.ok) {
        throw new Error(`拉取模型失败（HTTP ${response.status}），可手动填写模型名称`);
      }
      rawData = (await response.json()) as unknown;
    } catch (err) {
      if (signal?.aborted) throw err;
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('拉取模型超时，请检查网络或手动填写模型名称');
      }
      if (err instanceof Error && err.message) {
        throw err;
      }
      throw new Error('拉取模型失败，请检查接口地址与网络，或手动填写模型名称');
    } finally {
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  const models = parseAiModelsPayload(rawData);
  if (models.length === 0) {
    throw new Error('接口未返回可用模型，请手动填写模型名称');
  }
  return models;
}
