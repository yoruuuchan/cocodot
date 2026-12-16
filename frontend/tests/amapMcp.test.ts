// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { isNativePlatformMock, capacitorHttpPostMock } = vi.hoisted(() => ({
  isNativePlatformMock: vi.fn(() => false),
  capacitorHttpPostMock: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: isNativePlatformMock,
  },
  CapacitorHttp: {
    post: capacitorHttpPostMock,
  },
}));

import { ApiClientError } from '../src/api/client';
import {
  clearLocalAiConfig,
  hasLocalAiConfig,
  isValidAiBaseUrl,
  loadLocalAiConfig,
  LOCAL_AI_CONFIG_STORAGE_KEY,
  maskSecret,
  sanitizeAiBaseUrl,
  saveLocalAiConfig,
} from '../src/local/aiConfig';
import { resetLocalAmapConfig, saveLocalAmapConfig } from '../src/local/amapKeys';
import {
  AMAP_MCP_ENDPOINT,
  mcpGetWeather,
  mcpSearchAround,
  mcpSearchText,
  parseMcpResponseBody,
  resetAmapMcpSession,
} from '../src/local/amapMcp';
import { installMemoryLocalStorage } from './testHelpers';

describe('amapMcp (Streamable HTTP MCP client)', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = installMemoryLocalStorage();
    resetLocalAmapConfig();
    resetAmapMcpSession();
    isNativePlatformMock.mockReset().mockReturnValue(false);
    capacitorHttpPostMock.mockReset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('rejects cleanly with MAP_NOT_CONFIGURED when webServiceKey is missing', async () => {
    isNativePlatformMock.mockReturnValue(false);
    await expect(mcpGetWeather('重庆')).rejects.toMatchObject({
      status: 503,
      code: 'MAP_NOT_CONFIGURED',
    });
  });

  it('parses both JSON and text/event-stream SSE MCP responses', () => {
    const jsonRpc = parseMcpResponseBody(
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{}' }] } }),
      'application/json; charset=utf-8',
    );
    expect(jsonRpc.id).toBe(1);

    const sseBody = [
      'event: message',
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":50}}',
      '',
      'event: message',
      'data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\\"city\\":\\"重庆市\\"}"}]}}',
      '',
    ].join('\n');
    const sseRpc = parseMcpResponseBody(sseBody, 'text/event-stream');
    expect(sseRpc.id).toBe(2);
    expect(sseRpc.result).toBeDefined();
  });

  it('routes native Android calls through CapacitorHttp and handles initialize + Mcp-Session-Id', async () => {
    saveLocalAmapConfig({ webServiceKey: 'test-amap-ws-key-native' });
    isNativePlatformMock.mockReturnValue(true);

    const postSpy = capacitorHttpPostMock
      .mockResolvedValueOnce({
        status: 400,
        headers: { 'content-type': 'application/json' },
        url: AMAP_MCP_ENDPOINT,
        data: JSON.stringify({ error: { message: 'Missing Mcp-Session-Id; initialize required' } }),
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: { 'content-type': 'application/json', 'Mcp-Session-Id': 'sess-abc-123' },
        url: AMAP_MCP_ENDPOINT,
        data: JSON.stringify({ jsonrpc: '2.0', id: 'init', result: { protocolVersion: '2025-03-26' } }),
      })
      .mockResolvedValueOnce({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'Mcp-Session-Id': 'sess-abc-123' },
        url: AMAP_MCP_ENDPOINT,
        data:
          'event: message\ndata: ' +
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    city: '重庆市',
                    forecasts: [
                      {
                        date: '2026-12-14',
                        dayweather: '多云',
                        nightweather: '阴',
                        daytemp: '16',
                        nighttemp: '10',
                        daywind: '北',
                        daypower: '1-3',
                      },
                    ],
                  }),
                },
              ],
            },
          }) +
          '\n\n',
      });

    const { weather, trace } = await mcpGetWeather('重庆');

    expect(postSpy).toHaveBeenCalledTimes(3);
    expect(postSpy.mock.calls[0][0].url).toBe(`${AMAP_MCP_ENDPOINT}?key=test-amap-ws-key-native`);
    expect((postSpy.mock.calls[1][0].data as { method: string }).method).toBe('initialize');
    expect(postSpy.mock.calls[2][0].headers?.['Mcp-Session-Id']).toBe('sess-abc-123');

    expect(weather.city).toBe('重庆市');
    expect(weather.weather).toBe('多云');
    expect(weather.dayTempC).toBe(16);
    expect(weather.nightTempC).toBe(10);
    expect(weather.outdoorFriendly).toBe(true);
    expect(weather.photoTip).toContain('多云');
    expect(trace.tool).toBe('maps_weather');
    expect(trace.ok).toBe(true);
    expect(trace.source).toBe('amap-mcp');

    // Compliance (§3.5 / §7.3): MCP payloads must never be persisted into localStorage.
    expect(storage.length).toBe(1); // Only the amapKeys config entry exists.
  });

  it('normalizes maps_around_search and maps_text_search into WGS-84 + GCJ-02 candidates', async () => {
    saveLocalAmapConfig({ webServiceKey: 'test-amap-ws-key-web' });
    isNativePlatformMock.mockReturnValue(false);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    pois: [
                      {
                        id: 'POI_001',
                        name: '山城江景咖啡',
                        address: '南滨路 88 号',
                        pname: '重庆市',
                        cityname: '重庆市',
                        adname: '南岸区',
                        adcode: '500108',
                        type: '餐饮服务;咖啡厅',
                        location: '106.5880,29.5560',
                        distance: '420',
                      },
                      {
                        id: 'POI_001', // Duplicate should be dropped.
                        name: '山城江景咖啡',
                        location: '106.5880,29.5560',
                      },
                      {
                        id: 'POI_BAD',
                        name: '无坐标点',
                        location: '',
                      },
                    ],
                  }),
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    pois: [
                      {
                        id: 'POI_002',
                        name: '山城巷传统风貌区',
                        address: '渝中区中兴路 234 号',
                        cityname: '重庆市',
                        adname: '渝中区',
                        location: '106.5712,29.5518',
                      },
                    ],
                  }),
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const around = await mcpSearchAround({
      center: { lng: 106.585, lat: 29.554, coordinateSystem: 'GCJ02' },
      keywords: '咖啡',
      radiusMeters: 1500,
    });
    expect(around.items).toHaveLength(1);
    expect(around.items[0].name).toBe('山城江景咖啡');
    expect(around.items[0].distanceMeters).toBe(420);
    expect(around.items[0].amapCoordinate.coordinateSystem).toBe('GCJ02');
    expect(around.items[0].coordinate.coordinateSystem).toBe('WGS84');
    expect(around.trace.tool).toBe('maps_around_search');
    expect(around.trace.source).toBe('amap-mcp');

    const textRes = await mcpSearchText({ keywords: '山城巷', city: '重庆' });
    expect(textRes.items).toHaveLength(1);
    expect(textRes.items[0].providerId).toBe('POI_002');
    expect(textRes.trace.tool).toBe('maps_text_search');
  });

  it('returns a clear Chinese error message when direct browser fetch hits CORS/network failure', async () => {
    saveLocalAmapConfig({ webServiceKey: 'test-amap-ws-key-cors' });
    isNativePlatformMock.mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(mcpSearchText({ keywords: '咖啡' })).rejects.toBeInstanceOf(ApiClientError);
    await expect(mcpSearchText({ keywords: '咖啡' })).rejects.toMatchObject({
      status: 502,
      code: 'MAP_UPSTREAM_ERROR',
    });
  });
});

describe('aiConfig (isolated local AI configuration)', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = installMemoryLocalStorage();
    clearLocalAiConfig();
  });

  it('enforces strict HTTPS baseUrl validation and normalizes suffixes', () => {
    expect(sanitizeAiBaseUrl('https://api.deepseek.com/v1/')).toBe('https://api.deepseek.com/v1');
    expect(sanitizeAiBaseUrl('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')).toBe(
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
    );
    expect(isValidAiBaseUrl('https://api.openai.com/v1')).toBe(true);

    // Reject insecure or malformed URLs
    expect(sanitizeAiBaseUrl('http://api.example.com/v1')).toBeNull();
    expect(sanitizeAiBaseUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeAiBaseUrl('https://user:pass@api.example.com/v1')).toBeNull();
    expect(sanitizeAiBaseUrl('https://api.example.com/v1?key=123')).toBeNull();
    expect(sanitizeAiBaseUrl('https://api.example.com/v1#frag')).toBeNull();
    expect(sanitizeAiBaseUrl('/relative/v1')).toBeNull();
  });

  it('stores config strictly in urbex-local-ai-config-v1 and masks secrets safely', () => {
    expect(hasLocalAiConfig()).toBe(false);

    const saved = saveLocalAiConfig({
      baseUrl: 'https://api.deepseek.com/v1/',
      apiKey: 'sk-demo-test-token-9876',
      model: 'deepseek-chat',
    });

    expect(saved.baseUrl).toBe('https://api.deepseek.com/v1');
    expect(hasLocalAiConfig()).toBe(true);
    expect(loadLocalAiConfig()).toEqual(saved);
    expect(storage.getItem(LOCAL_AI_CONFIG_STORAGE_KEY)).toContain('deepseek-chat');

    expect(maskSecret('')).toBe('');
    expect(maskSecret('short')).toBe('••••');
    expect(maskSecret('sk-demo-test-token-9876')).toBe('sk-d••••9876');

    expect(() => saveLocalAiConfig({ baseUrl: 'http://insecure.example.com/v1' })).toThrow();

    clearLocalAiConfig();
    expect(hasLocalAiConfig()).toBe(false);
    expect(storage.getItem(LOCAL_AI_CONFIG_STORAGE_KEY)).toBeNull();
  });
});
