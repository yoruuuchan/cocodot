// SPDX-License-Identifier: AGPL-3.0-only
import { CapacitorHttp } from '@capacitor/core';
import { isNativeApp } from './amapKeys';
import {
  DraftValidationError,
  parseDraftHttpUrl,
  validateDraftBatch,
  type DraftBatch,
} from './draftExchange';

export type RelayConfig = { relayUrl: string; receiverToken: string };
export type RelayOrigin = {
  kind: 'relay';
  relayUrl: string;
  batchId: string;
  senderId: string;
  senderName?: string;
  receivedAt: string;
};

type RelayPhase = 'pair' | 'inbox' | 'ack';

export class DraftRelayError extends Error {
  constructor(
    message: string,
    readonly phase: RelayPhase,
    readonly status?: number,
    readonly receivedCount = 0,
  ) {
    super(message);
    this.name = 'DraftRelayError';
  }
}

const LOOPBACK_AUTHORITY = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/i;
const RELAY_ORIGIN = /^https?:\/\/[^/?#]+\/?$/i;
const BEARER_TOKEN = /^[A-Za-z0-9._~+/-]+=*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const PAGE_SIZE = 20;
const MAX_INBOX_PAGES = 10;
const REQUEST_TIMEOUT_MS = 45_000;

function normalizeRelayUrl(input: string, phase: 'pair' | 'inbox'): string {
  const urlText = input.trim();
  const parsed = parseDraftHttpUrl(urlText);
  if (!parsed || !RELAY_ORIGIN.test(urlText)) {
    throw new DraftRelayError('请输入完整的中转地址，例如 https://relay.example.org。', phase);
  }
  if (parsed.url.protocol === 'http:' && !LOOPBACK_AUTHORITY.test(parsed.authority)) {
    throw new DraftRelayError('中转地址需要使用 HTTPS，本机调试可以用回环 HTTP 地址。', phase);
  }
  return parsed.url.origin;
}

function isBearerToken(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && BEARER_TOKEN.test(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function isUtcTimestamp(value: unknown): value is string {
  return typeof value === 'string' && UTC_TIMESTAMP.test(value) && Number.isFinite(Date.parse(value));
}

function requestFailureMessage(phase: RelayPhase, status?: number): string {
  if (status === 429) return '操作太频繁，请稍后再试。';
  if (phase === 'pair') {
    if (status === 401 || status === 403 || status === 409 || status === 422) {
      return '配对码无法使用，请获取新的配对码。';
    }
    return '暂时无法配对，请检查中转地址与网络后重试。';
  }
  if (status === 401 || status === 403) return '中转授权已失效，请重新配对。';
  if (phase === 'ack') return '地点已收到，签收遇到问题。请稍后再领取。';
  return '暂时无法领取，请检查中转地址与网络后重试。';
}

function normalizeRequestHeaders(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const [key, value] of headers) out[key] = value;
  } else {
    Object.assign(out, headers);
  }
  return out;
}

async function requestRelayNative(
  url: string,
  phase: RelayPhase,
  init: RequestInit,
  signal: AbortSignal | undefined,
  receivedCount: number,
): Promise<unknown> {
  if (signal?.aborted) {
    throw new DraftRelayError(requestFailureMessage(phase), phase, undefined, receivedCount);
  }

  let data: unknown;
  if (typeof init.body === 'string' && init.body.length > 0) {
    try {
      data = JSON.parse(init.body);
    } catch {
      data = init.body;
    }
  }

  let abortListener: (() => void) | undefined;
  let response: { status: number; data: unknown };
  try {
    const nativePromise = CapacitorHttp.request({
      url,
      method: init.method ?? 'GET',
      headers: normalizeRequestHeaders(init.headers),
      ...(data !== undefined ? { data } : {}),
      disableRedirects: true,
      connectTimeout: 15_000,
      readTimeout: REQUEST_TIMEOUT_MS,
    });
    if (signal) {
      response = await Promise.race([
        nativePromise,
        new Promise<never>((_resolve, reject) => {
          abortListener = () => reject(new DOMException('Aborted', 'AbortError'));
          signal.addEventListener('abort', abortListener, { once: true });
        }),
      ]);
    } else {
      response = await nativePromise;
    }
  } catch (err) {
    console.warn('[CocoDot relay] native request failed', phase, err instanceof Error ? err.name : 'unknown');
    throw new DraftRelayError(requestFailureMessage(phase), phase, undefined, receivedCount);
  } finally {
    if (signal && abortListener) signal.removeEventListener('abort', abortListener);
  }

  const expectedStatus = phase === 'ack' ? 204 : 200;
  if (response.status !== expectedStatus) {
    console.warn('[CocoDot relay] native unexpected status', phase, response.status);
    throw new DraftRelayError(
      requestFailureMessage(phase, response.status), phase, response.status, receivedCount,
    );
  }
  if (phase === 'ack') return;
  if (typeof response.data === 'string') {
    try {
      return JSON.parse(response.data);
    } catch {
      throw new DraftRelayError('中转返回的内容无法读取，请稍后再试。', phase, undefined, receivedCount);
    }
  }
  if (response.data === undefined || response.data === null) {
    throw new DraftRelayError('中转返回的内容无法读取，请稍后再试。', phase, undefined, receivedCount);
  }
  return response.data;
}

async function requestRelay(
  url: string,
  phase: RelayPhase,
  init: RequestInit,
  signal: AbortSignal | undefined,
  receivedCount = 0,
): Promise<unknown> {
  if (isNativeApp()) {
    return requestRelayNative(url, phase, init, signal, receivedCount);
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        mode: 'cors',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
    } catch {
      throw new DraftRelayError(requestFailureMessage(phase), phase, undefined, receivedCount);
    }

    if (response.redirected || response.status !== (phase === 'ack' ? 204 : 200)) {
      throw new DraftRelayError(
        requestFailureMessage(phase, response.status), phase, response.status, receivedCount,
      );
    }
    if (phase === 'ack') return;
    try {
      return await response.json();
    } catch {
      throw new DraftRelayError('中转返回的内容无法读取，请稍后再试。', phase, undefined, receivedCount);
    }
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export async function pairRelay(relayUrl: string, code: string, signal?: AbortSignal): Promise<RelayConfig> {
  const origin = normalizeRelayUrl(relayUrl, 'pair');
  const pairingCode = code.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(pairingCode)) {
    throw new DraftRelayError('请输入收到的配对码。', 'pair');
  }
  const result = await requestRelay(origin + '/v1/pair', 'pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: pairingCode }),
  }, signal);

  if (!isObject(result) || !isBearerToken(result.receiverToken)) {
    throw new DraftRelayError('中转没有返回有效的接收凭证。', 'pair');
  }
  return { relayUrl: origin, receiverToken: result.receiverToken };
}

function readEnvelope(value: unknown, relayUrl: string, receivedCount: number): {
  origin: RelayOrigin;
  batch: DraftBatch;
} {
  if (!isObject(value) || !isUuid(value.batchId) || !isUuid(value.senderId)
    || !isUtcTimestamp(value.receivedAt) || !isUtcTimestamp(value.expiresAt)) {
    throw new DraftRelayError('中转返回的地点清单缺少有效的投递信息。', 'inbox', undefined, receivedCount);
  }
  const origin: RelayOrigin = {
    kind: 'relay',
    relayUrl,
    batchId: value.batchId,
    senderId: value.senderId,
    ...(typeof value.senderName === 'string' && value.senderName.trim() && [...value.senderName].length <= 32
      ? { senderName: value.senderName.trim() }
      : {}),
    receivedAt: value.receivedAt,
  };
  try {
    return { origin, batch: validateDraftBatch(value.payload) };
  } catch (error) {
    if (!(error instanceof DraftValidationError)) throw error;
    throw new DraftRelayError(error.message, 'inbox', undefined, receivedCount);
  }
}

export async function pullRelay(
  config: RelayConfig,
  receive: (batch: DraftBatch, origin: RelayOrigin) => Promise<number>,
  signal?: AbortSignal,
): Promise<number> {
  const relayUrl = normalizeRelayUrl(config.relayUrl, 'inbox');
  if (!isBearerToken(config.receiverToken)) {
    throw new DraftRelayError('接收凭证无法使用，请重新配对。', 'inbox');
  }
  const headers = { Authorization: 'Bearer ' + config.receiverToken };
  let receivedCount = 0;

  // A continuously active sender can keep producing pages while this pull is running.
  for (let page = 0; page < MAX_INBOX_PAGES; page++) {
    const result = await requestRelay(relayUrl + '/v1/inbox', 'inbox', {
      method: 'GET',
      headers,
    }, signal, receivedCount);
    if (!isObject(result) || !Array.isArray(result.batches) || result.batches.length > PAGE_SIZE) {
      throw new DraftRelayError('中转返回的收件列表格式有误。', 'inbox', undefined, receivedCount);
    }
    if (result.batches.length === 0) break;

    for (const entry of result.batches) {
      const { origin, batch } = readEnvelope(entry, relayUrl, receivedCount);
      receivedCount += await receive(batch, origin);
      // The local receipt protects against a replay if the relay did not apply the acknowledgment.
      await requestRelay(relayUrl + '/v1/draft-batches/' + origin.batchId + '/ack', 'ack', {
        method: 'POST',
        headers,
      }, signal, receivedCount);
    }
  }

  return receivedCount;
}
