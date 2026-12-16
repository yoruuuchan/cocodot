// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { clearLocalAiConfig, saveLocalAiConfig } from '../src/local/aiConfig';
import { resetLocalAmapConfig, saveLocalAmapConfig } from '../src/local/amapKeys';
import { resetAmapMcpSession } from '../src/local/amapMcp';
import {
  buildExternalAiPrompt,
  parseMultiPlaceGuide,
  planCitywalk,
  resolveGuideCandidates,
  type CitywalkPlaceInput,
} from '../src/local/citywalkAssistant';
import { toAmapGcj02 } from '../src/local/coords';
import { installMemoryLocalStorage } from './testHelpers';

function makePlace(
  id: string,
  name: string,
  lng: number,
  lat: number,
  extra: Partial<CitywalkPlaceInput> = {},
): CitywalkPlaceInput {
  const coordinate = { lng, lat, coordinateSystem: 'WGS84' as const };
  return {
    id,
    name,
    coordinate,
    amapCoordinate: toAmapGcj02(coordinate),
    category: '城市景观',
    tags: [],
    district: '渝中区',
    city: '重庆市',
    status: 'want_to_go',
    ...extra,
  };
}

describe('citywalkAssistant — multi-place guide parser', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    clearLocalAiConfig();
    resetLocalAmapConfig();
    resetAmapMcpSession();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('extracts deduplicated venues from Xiaohongshu-style multi-place copy with zero AI Key', async () => {
    const pasted = `
      重庆渝中区半日 Citywalk 推荐！记得点赞收藏不迷路～
      1. 【山城巷】 - 14:00-15:00
         位置：渝中区中兴路
         亮点：石板梯坎老街，下午光影斜照超好拍 #老街 #摄影
      ② 📍 鹅岭二厂文创公园（工业厂房改造，很多独立咖啡馆）
      第三站：下浩里老街 - 逛复古书店喝手冲咖啡
      4. 【南滨路钟楼广场】 - 17:30 看日落江景，晚霞绝美 #日落 #江景
      5. 山城巷（重复出现应当去重）
      #重庆旅游[话题]# #Citywalk[话题]#
      复制本条信息，打开【小红书】App查看精彩内容 https://xhslink.com/demo123
    `;

    const result = await parseMultiPlaceGuide({ text: pasted });

    expect(result.usedAi).toBe(false);
    expect(result.warning).toBeNull();
    expect(result.cityHint).toBe('重庆');
    expect(result.items).toHaveLength(4);
    expect(result.items.map((item) => item.name)).toEqual([
      '山城巷',
      '鹅岭二厂文创公园',
      '下浩里老街',
      '南滨路钟楼广场',
    ]);
    expect(result.items[0].addressHint).toContain('中兴路');
    expect(result.items[0].tags).toContain('老街');
    expect(result.items[3].tags).toEqual(expect.arrayContaining(['日落', '江景']));
    expect(result.items[3].suggestedTimeSlot).toBe('17:30');
  });

  it('never calls local AI silently unless useAi === true, and falls back smoothly when AI fails', async () => {
    saveLocalAiConfig({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test-citywalk-key',
      model: 'test-model',
    });
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    vi.stubGlobal('fetch', fetchMock);

    // Default (useAi omitted) MUST NOT touch fetch
    const offline = await parseMultiPlaceGuide({
      text: '1. 愚园路咖啡店\n2. 安福路老街',
      cityHint: '上海',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(offline.usedAi).toBe(false);
    expect(offline.items).toHaveLength(2);

    // Explicit useAi: true calls LLM and falls back to rules on failure
    const fallback = await parseMultiPlaceGuide({
      text: '1. 愚园路咖啡店\n2. 安福路老街',
      cityHint: '上海',
      useAi: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fallback.usedAi).toBe(false);
    expect(fallback.warning).toContain('已自动回退');
    expect(fallback.items).toHaveLength(2);
  });

  it('parses structured JSON returned by user-configured AI when useAi === true', async () => {
    saveLocalAiConfig({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test-citywalk-key',
      model: 'test-model',
    });
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '```json\n' +
                    JSON.stringify({
                      cityHint: '重庆',
                      items: [
                        {
                          name: '龙门浩老街',
                          addressHint: '南岸区南滨路',
                          category: '城市景观',
                          tags: ['老街', '江景'],
                          suggestedTimeSlot: '16:30-18:00',
                          highlight: '俯瞰东水门大桥与落日余晖',
                        },
                      ],
                    }) +
                    '\n```',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const res = await parseMultiPlaceGuide({
      text: '下午去南岸龙门浩看大桥日落',
      useAi: true,
    });
    expect(res.usedAi).toBe(true);
    expect(res.warning).toBeNull();
    expect(res.items).toHaveLength(1);
    expect(res.items[0].name).toBe('龙门浩老街');
    expect(res.items[0].suggestedTimeSlot).toBe('16:30-18:00');
  });
});

describe('citywalkAssistant — resolveGuideCandidates & external AI bridge', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    clearLocalAiConfig();
    resetLocalAmapConfig();
    resetAmapMcpSession();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('calibrates candidates via AMap MCP when webServiceKey exists, and falls back to JS SDK when absent', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);

    // 1) MCP path
    saveLocalAmapConfig({ webServiceKey: 'test-ws-key-resolve' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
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
                        id: 'P_SCX',
                        name: '山城巷',
                        address: '重庆市渝中区中兴路 234 号',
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
      ),
    );

    const parsed = await parseMultiPlaceGuide({ text: '1. 山城巷', cityHint: '重庆' });
    const viaMcp = await resolveGuideCandidates(parsed.items, { cityHint: '重庆' });
    expect(viaMcp.items[0].status).toBe('matched');
    expect(viaMcp.items[0].source).toBe('amap-mcp');
    expect(viaMcp.items[0].primaryMatch?.name).toBe('山城巷');
    expect(viaMcp.traces[0].source).toBe('amap-mcp');

    // 2) Fallback path when webServiceKey is cleared (uses JS SDK PlaceSearch)
    resetLocalAmapConfig();
    class MockPlaceSearch {
      search(_q: string, cb: (status: string, result: unknown) => void) {
        cb('complete', {
          poiList: {
            count: 1,
            pois: [
              {
                id: 'JS_SCX',
                name: '山城巷传统风貌区',
                address: '中兴路 234 号',
                location: { getLng: () => 106.5712, getLat: () => 29.5518 },
              },
            ],
          },
        });
      }
    }
    Object.defineProperty(globalThis, 'window', {
      value: {
        AMap: {
          plugin: (_name: string, complete: () => void) => complete(),
          PlaceSearch: MockPlaceSearch,
        },
        location: { origin: 'https://cocodot.example' },
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
      configurable: true,
      writable: true,
    });

    const viaFallback = await resolveGuideCandidates(parsed.items, {
      cityHint: '重庆',
      fallbackSdk: { version: '2.0', key: 'test-js-key-only', securityProxyPath: '/_AMapService' },
    });
    expect(viaFallback.items[0].status).toBe('matched');
    expect(viaFallback.items[0].source).toBe('amap-fallback');
    expect(viaFallback.traces[0].source).toBe('amap-fallback');
  });

  it('builds a privacy-safe external AI prompt with local sun times and zero raw coordinates', () => {
    const places = [
      makePlace('p1', '山城巷', 106.571234, 29.551876, {
        category: '城市景观',
        tags: ['老街', '阶梯'],
      }),
      makePlace('p2', '钟楼江景台', 106.589111, 29.561222, {
        category: '摄影点',
        tags: ['日落', '江景'],
      }),
    ];

    const res = buildExternalAiPrompt({
      city: '重庆',
      places,
      preference: '周六下午走轻松路线并赶上江边日落',
      date: new Date('2026-10-01T04:00:00Z'),
      utcOffsetMinutes: 480,
    });

    expect(res.includedPlaceCount).toBe(2);
    expect(res.sunSummary.sunset).toMatch(/^\d{2}:\d{2}$/);
    expect(res.sunSummary.eveningGoldenHourStart).toMatch(/^\d{2}:\d{2}$/);
    expect(res.prompt).toContain('山城巷');
    expect(res.prompt).toContain('钟楼江景台');
    expect(res.prompt).toContain(res.sunSummary.sunset!);
    // Must NEVER expose raw longitude/latitude coordinates in the prompt
    expect(res.prompt).not.toContain('106.571234');
    expect(res.prompt).not.toContain('29.551876');
    expect(res.prompt).not.toContain('106.589111');
  });
});

describe('citywalkAssistant — planCitywalk dual-track scheduler', () => {
  const samplePlaces: CitywalkPlaceInput[] = [
    makePlace('p-cafe', '山城手冲咖啡', 106.565, 29.552, {
      category: '店铺',
      tags: ['咖啡', '安静'],
    }),
    makePlace('p-street', '十八梯老街', 106.572, 29.551, {
      category: '城市景观',
      tags: ['老街', '建筑'],
    }),
    makePlace('p-sunset', '南滨路日落江景台', 106.589, 29.558, {
      category: '摄影点',
      tags: ['日落', '江景', '观景'],
    }),
    makePlace('p-museum', '城市工业博物馆', 106.52, 29.51, {
      category: '博物馆',
      tags: ['工业遗址'],
    }),
  ];

  beforeEach(() => {
    installMemoryLocalStorage();
    clearLocalAiConfig();
    resetLocalAmapConfig();
    resetAmapMcpSession();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('plans a sun-aligned route deterministically with zero AI Key and zero AMap Key', async () => {
    const plan = await planCitywalk({
      places: samplePlaces,
      city: '重庆',
      request: '周六下午逛 3 家江景咖啡和老街赶日落',
      mode: 'walking',
      date: new Date('2026-10-01T04:00:00Z'),
      utcOffsetMinutes: 480,
    });

    expect(plan.usedAi).toBe(false);
    expect(plan.stops).toHaveLength(3);
    // Sunset / river viewpoint should be scheduled last at golden hour
    const lastStop = plan.stops[plan.stops.length - 1];
    expect(lastStop.placeId).toBe('p-sunset');
    expect(lastStop.isGoldenHourHighlight).toBe(true);
    expect(lastStop.timeSlot).toContain('黄金时刻');
    expect(plan.sunWindow.sunset).toMatch(/^\d{2}:\d{2}$/);
    expect(plan.mcpTraces).toHaveLength(0);
  });

  it('integrates live AMap MCP weather + around discovery and falls back when optional AI fails', async () => {
    saveLocalAmapConfig({ webServiceKey: 'test-ws-key-plan' });
    saveLocalAiConfig({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test-plan-key',
      model: 'test-model',
    });
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('mcp.amap.com')) {
        // Distinguish weather vs around by call count
        const isFirst = fetchMock.mock.calls.length === 1;
        const payload = isFirst
          ? {
              city: '重庆市',
              lives: [
                {
                  city: '重庆市',
                  weather: '晴',
                  temperature: '21',
                  winddirection: '东南',
                  windpower: '2',
                },
              ],
            }
          : {
              pois: [
                {
                  id: 'AROUND_CAFE_1',
                  name: '江畔烘焙小馆',
                  address: '南滨路 120 号',
                  adname: '南岸区',
                  type: '餐饮服务;咖啡厅',
                  location: '106.582,29.555',
                  distance: '380',
                },
              ],
            };
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: fetchMock.mock.calls.length,
            result: { content: [{ type: 'text', text: JSON.stringify(payload) }] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      // Simulate LLM endpoint error to verify graceful degradation
      return new Response('upstream error', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const plan = await planCitywalk({
      places: samplePlaces,
      city: '重庆',
      request: '下午逛 3 家江景咖啡赶日落',
      discoverAround: true,
      date: new Date('2026-10-01T04:00:00Z'),
      utcOffsetMinutes: 480,
    });

    expect(plan.weather?.weather).toBe('晴');
    expect(plan.weather?.temperatureC).toBe(21);
    expect(plan.discoveredAround).toHaveLength(1);
    expect(plan.discoveredAround[0].name).toBe('江畔烘焙小馆');
    expect(plan.mcpTraces.map((t) => t.tool)).toEqual(['maps_weather', 'maps_around_search']);
    expect(plan.usedAi).toBe(false);
    expect(plan.warning).toContain('本地时空排程');
    expect(plan.stops.length).toBe(3);
  });
});
