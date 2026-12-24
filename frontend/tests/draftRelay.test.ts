// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';

const { isNativePlatformMock, capacitorHttpRequestMock } = vi.hoisted(() => ({
  isNativePlatformMock: vi.fn(() => false),
  capacitorHttpRequestMock: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: isNativePlatformMock,
  },
  CapacitorHttp: {
    request: capacitorHttpRequestMock,
  },
}));

import { DraftRelayError, pairRelay, pullRelay, type RelayConfig } from '../src/local/draftRelay';

const relayUrl = 'https://relay.example.org';
const pairingCode = 'test-pairing-code';
const receiverToken = 'test-receiver-token';
const config: RelayConfig = { relayUrl: 'https://RELAY.example.org:443/', receiverToken };
const receivedAt = '2026-12-21T05:15:00Z';
const expiresAt = '2026-12-28T05:15:00Z';
const senderId = '00112233-4455-4677-8899-aabbccddeeff';

function envelope(index: number, names = ['河岸旧仓库']) {
  return {
    batchId: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'),
    senderId,
    receivedAt,
    expiresAt,
    payload: {
      formatVersion: 1,
      items: names.map((name) => ({ name })),
    },
  };
}

function page(...batches: ReturnType<typeof envelope>[]): Response {
  return Response.json({ batches });
}

function mockFetch() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  isNativePlatformMock.mockReset().mockReturnValue(false);
  capacitorHttpRequestMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Relay pairing', () => {
  it('uses the canonical origin and sends the code only in the request body', async () => {
    const fetch = mockFetch().mockResolvedValueOnce(Response.json({ receiverToken }));
    await expect(pairRelay(config.relayUrl, ' ' + pairingCode + ' ')).resolves.toEqual({ relayUrl, receiverToken });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(relayUrl + '/v1/pair', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ code: pairingCode }),
      headers: { 'Content-Type': 'application/json' },
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    }));
  });

  it.each(['http://127.0.0.1:8765', 'http://localhost:8765', 'http://[::1]:8765'])(
    'permits explicitly spelled loopback origin %s for local HTTP',
    async (url) => {
      const fetch = mockFetch().mockResolvedValueOnce(Response.json({ receiverToken }));
      await expect(pairRelay(url, pairingCode)).resolves.toEqual({ relayUrl: url, receiverToken });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    'http://relay.example.org',
    'http://localhost.example.org',
    'http://localhost.',
    'http://127.1',
    'http://127.0.0.2',
    'http://2130706433',
    'http://[::ffff:127.0.0.1]',
    'http://%6cocalhost',
    'https://person:password@relay.example.org/',
    'https://@relay.example.org',
    'https://relay.example.org/?code=abc',
    'https://relay.example.org/#',
    'https://relay.example.org/v1/pair',
    '//relay.example.org',
  ])('does not send a pairing code or bearer to invalid URL %s', async (url) => {
    const fetch = mockFetch();
    await expect(pairRelay(url, pairingCode)).rejects.toBeInstanceOf(DraftRelayError);
    await expect(pullRelay({ relayUrl: url, receiverToken }, async () => 0)).rejects.toBeInstanceOf(DraftRelayError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not follow a redirect from the pairing endpoint', async () => {
    const fetch = mockFetch().mockResolvedValueOnce(Response.redirect('https://elsewhere.example.org/', 307));
    await expect(pairRelay(relayUrl, pairingCode)).rejects.toMatchObject({ phase: 'pair', status: 307 });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(relayUrl + '/v1/pair', expect.objectContaining({ redirect: 'error' }));
  });

  it('rejects a malformed token before returning a config or sending an authorization header', async () => {
    const badToken = 'faked\nvalue';
    const fetch = mockFetch().mockResolvedValueOnce(Response.json({ receiverToken: badToken }));
    await expect(pairRelay(relayUrl, pairingCode)).rejects.toMatchObject({ phase: 'pair' });
    await expect(pullRelay({ relayUrl, receiverToken: badToken }, async () => 0)).rejects.toMatchObject({ phase: 'inbox' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('Relay inbox', () => {
  it('waits for the local write before acknowledging the batch', async () => {
    const draft = envelope(1);
    const fetch = mockFetch()
      .mockResolvedValueOnce(page(draft))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(page());

    const entered = Promise.withResolvers<void>();
    const stored = Promise.withResolvers<number>();
    const receive = vi.fn(() => {
      entered.resolve();
      return stored.promise;
    });
    const result = pullRelay(config, receive);
    await entered.promise;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledExactlyOnceWith({
      formatVersion: 1,
      items: [{ name: '河岸旧仓库', tags: [] }],
    }, {
      kind: 'relay', relayUrl, batchId: draft.batchId, senderId, receivedAt,
    });
    expect(fetch).toHaveBeenNthCalledWith(1, relayUrl + '/v1/inbox', expect.objectContaining({
      method: 'GET', credentials: 'omit', redirect: 'error', headers: { Authorization: 'Bearer ' + receiverToken },
    }));

    stored.resolve(1);
    await expect(result).resolves.toBe(1);
    expect(fetch).toHaveBeenNthCalledWith(2, relayUrl + '/v1/draft-batches/' + draft.batchId + '/ack', expect.objectContaining({
      method: 'POST', credentials: 'omit', redirect: 'error', headers: { Authorization: 'Bearer ' + receiverToken },
    }));
  });

  it('retains the remote batch when local storage fails', async () => {
    const draft = envelope(1);
    const fetch = mockFetch().mockResolvedValueOnce(page(draft));
    const failure = new Error('本机写入失败');
    const receive = vi.fn().mockRejectedValueOnce(failure);
    await expect(pullRelay(config, receive)).rejects.toBe(failure);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retries a lost acknowledgment and counts only new drafts across pages', async () => {
    const first = envelope(1, ['河岸旧仓库', '溪边小桥']);
    const second = envelope(2, ['拍旧仓库的桥头机位']);
    const fetch = mockFetch()
      .mockResolvedValueOnce(page(first))
      .mockRejectedValueOnce(new TypeError('network error ' + receiverToken))
      .mockResolvedValueOnce(page(first))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(page(second))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(page());

    const receipts = new Set<string>();
    const receive: Parameters<typeof pullRelay>[1] = async (batch, origin) => {
      if (receipts.has(origin.batchId)) return 0;
      receipts.add(origin.batchId);
      return batch.items.length;
    };
    await expect(pullRelay(config, receive)).rejects.toMatchObject({
      phase: 'ack', receivedCount: 2, message: '地点已收到，签收遇到问题。请稍后再领取。',
    });
    await expect(pullRelay(config, receive)).resolves.toBe(1);
    expect(receipts.size).toBe(2);
    expect(fetch.mock.calls[1][0]).toBe(fetch.mock.calls[3][0]);
  });

  it('requires 204 to treat a batch as acknowledged', async () => {
    const fetch = mockFetch()
      .mockResolvedValueOnce(page(envelope(1)))
      .mockResolvedValueOnce(Response.json({}));
    await expect(pullRelay(config, async () => 1)).rejects.toMatchObject({ phase: 'ack', status: 200, receivedCount: 1 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('never writes or acknowledges an invalid payload or envelope', async () => {
    const fetch = mockFetch()
      .mockResolvedValueOnce(page(envelope(1, [''])))
      .mockResolvedValueOnce(page({ ...envelope(1), batchId: '../invalid' }));
    const receive = vi.fn();

    await expect(pullRelay(config, receive)).rejects.toMatchObject({ phase: 'inbox', receivedCount: 0 });
    await expect(pullRelay(config, receive)).rejects.toMatchObject({ phase: 'inbox', receivedCount: 0 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(receive).not.toHaveBeenCalled();
  });

  it('returns a bounded count when new pages keep arriving', async () => {
    let pages = 0;
    const fetch = mockFetch().mockImplementation(async (_url, init) => (
      init?.method === 'GET' ? page(envelope(++pages)) : new Response(null, { status: 204 })
    ));
    await expect(pullRelay(config, async () => 1)).resolves.toBe(10);
    expect(fetch).toHaveBeenCalledTimes(20);
    await expect(pullRelay(config, async () => 1)).resolves.toBe(10);
    expect(pages).toBe(20);
  });

  it('reports expired authorization without forwarding a server error body', async () => {
    const fetch = mockFetch().mockResolvedValueOnce(Response.json({ message: receiverToken }, { status: 401 }));
    await expect(pullRelay(config, async () => 1)).rejects.toMatchObject({
      phase: 'inbox', status: 401, message: '中转授权已失效，请重新配对。',
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('can cancel an in-flight request', async () => {
    mockFetch().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    const controller = new AbortController();
    const pull = pullRelay(config, async () => 1, controller.signal);
    controller.abort();
    await expect(pull).rejects.toMatchObject({ phase: 'inbox', receivedCount: 0 });
  });
});

describe('Native Android CapacitorHttp relay transport', () => {
  it('uses CapacitorHttp with disableRedirects for pair, inbox, and 204 ack on native platforms', async () => {
    isNativePlatformMock.mockReturnValue(true);
    capacitorHttpRequestMock
      .mockResolvedValueOnce({ status: 200, data: JSON.stringify({ receiverToken }), headers: {}, url: relayUrl + '/v1/pair' })
      .mockResolvedValueOnce({ status: 200, data: { batches: [envelope(1)] }, headers: {}, url: relayUrl + '/v1/inbox' })
      .mockResolvedValueOnce({ status: 204, data: '', headers: {}, url: relayUrl + '/v1/draft-batches/ack' })
      .mockResolvedValueOnce({ status: 200, data: { batches: [] }, headers: {}, url: relayUrl + '/v1/inbox' });
    const fetch = mockFetch();

    const paired = await pairRelay(config.relayUrl, pairingCode);
    expect(paired).toEqual({ relayUrl, receiverToken });
    expect(capacitorHttpRequestMock).toHaveBeenNthCalledWith(1, expect.objectContaining({
      url: relayUrl + '/v1/pair',
      method: 'POST',
      data: { code: pairingCode },
      disableRedirects: true,
    }));

    const received = await pullRelay(paired, async (batch) => batch.items.length);
    expect(received).toBe(1);
    expect(capacitorHttpRequestMock).toHaveBeenNthCalledWith(3, expect.objectContaining({
      method: 'POST',
      disableRedirects: true,
    }));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects 3xx redirects and maps 401/429 cleanly on native transport', async () => {
    isNativePlatformMock.mockReturnValue(true);
    capacitorHttpRequestMock
      .mockResolvedValueOnce({ status: 307, data: '', headers: {}, url: relayUrl + '/v1/pair' })
      .mockResolvedValueOnce({ status: 401, data: { error: { code: 'INVALID_CODE' } }, headers: {}, url: relayUrl + '/v1/pair' })
      .mockResolvedValueOnce({ status: 429, data: '', headers: {}, url: relayUrl + '/v1/inbox' });

    await expect(pairRelay(relayUrl, pairingCode)).rejects.toMatchObject({ phase: 'pair', status: 307 });
    await expect(pairRelay(relayUrl, pairingCode)).rejects.toMatchObject({
      phase: 'pair', status: 401, message: '配对码无法使用，请获取新的配对码。',
    });
    await expect(pullRelay(config, async () => 1)).rejects.toMatchObject({
      phase: 'inbox', status: 429, message: '操作太频繁，请稍后再试。',
    });
  });
});
