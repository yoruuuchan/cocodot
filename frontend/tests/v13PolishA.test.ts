// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMobileSnapHeights, resolveMobileSheetSnap } from '../src/components/mobile/useMobileSnapSheet';
import {
  buildLocationCardFileName,
  composeLocationCardModel,
  describeLocationCardPlace,
  type LocationCardData,
} from '../src/utils/locationCardCanvas';
import { renderRouteFinishCardCanvas } from '../src/utils/routeCardCanvas';
import type { RouteExportData, RouteExportPoint } from '../src/utils/routeExport';

const location: LocationCardData = {
  ...describeLocationCardPlace({
    address: '重庆市南岸区合成街道86号',
    province: '重庆市',
    city: '重庆市',
    district: '南岸区',
    adcode: '500108',
    landmark: '合成商圈',
    road: '合成街道',
  }),
  gcj02: { lng: 106.560123, lat: 29.553456 },
  wgs84: { lng: 106.556234, lat: 29.556789 },
  accuracyMeters: 12,
  capturedAt: new Date(2026, 11, 14, 7, 30),
  amapUrl: 'https://uri.amap.com/marker?position=106.560123,29.553456',
};

describe('three-stop mobile map drawer', () => {
  const heights = getMobileSnapHeights(844);

  it('matches detail and route detents on a phone and fits short viewports', () => {
    expect(heights).toEqual({ collapsed: 64, half: 439, expanded: 776 });
    expect(getMobileSnapHeights(390)).toEqual({ collapsed: 64, half: 311, expanded: 359 });
  });

  it('honors flick direction and the intentional smaller pull at the half stop', () => {
    expect(resolveMobileSheetSnap('half', 439, 560, -0.5, heights)).toBe('expanded');
    expect(resolveMobileSheetSnap('expanded', 776, 525, 0.5, heights)).toBe('half');
    expect(resolveMobileSheetSnap('half', 439, 370, 0, heights)).toBe('collapsed');
    expect(resolveMobileSheetSnap('collapsed', 64, 105, 0, heights)).toBe('half');
    expect(resolveMobileSheetSnap('half', 439, 448, 0, heights)).toBe('half');
  });
});

describe('live location card', () => {
  it('adds exact numbers without removing the resolved place or capture time', () => {
    const hidden = composeLocationCardModel(location);
    const exact = composeLocationCardModel(location, false);
    expect(hidden).toEqual({
      title: '合成商圈',
      placeLines: ['重庆市 · 南岸区', '重庆市南岸区合成街道86号'],
      timeLabel: '记录于 2026-12-14 07:30',
      hint: null,
      detailRows: [],
    });
    expect(exact).toEqual({
      ...hidden,
      detailRows: [
        ['高德坐标 (GCJ-02)', '29.553456, 106.560123'],
        ['标准坐标 (WGS-84)', '29.556789, 106.556234'],
        ['定位精度', '±12 米'],
      ],
    });
  });

  it('redacts coordinate pairs and links in provider text and keeps the public filename generic', () => {
    const data = { ...location, title: `合成街道 86 号 ${location.amapUrl}`, address: '合成街道 86 号 29.553456, 106.560123' };
    expect(composeLocationCardModel(data)).toMatchObject({
      title: '合成街道 86 号',
      placeLines: ['重庆市 · 南岸区'],
    });
    expect(buildLocationCardFileName({ title: '合成街道 86 号' }, 'png')).toBe('我的当前位置-位置卡片.png');
    expect(buildLocationCardFileName({ title: '合成街道 86 号' }, 'jpg', false)).toBe('合成街道 86 号-位置卡片.jpg');
  });

  it('renders a readable time-stamped fallback when no name or address can be found', () => {
    expect(composeLocationCardModel({ ...location, ...describeLocationCardPlace() })).toMatchObject({
      title: '当前位置（未获取地名）',
      placeLines: [],
      hint: '暂时查不到地名，可稍后再试',
      timeLabel: '记录于 2026-12-14 07:30',
      detailRows: [],
    });
  });
});

function routeWithStops(count: number): RouteExportData {
  const stops = Array.from({ length: count }, (_, index): RouteExportPoint => ({
    kind: 'stop',
    index: index + 1,
    name: `合成站点 ${index + 1}`,
    isLastStopFinish: index === count - 1,
    isReturnToOrigin: false,
    coordinate: null,
    amapUrl: null,
    incomingLeg: null,
  }));
  return {
    title: '沿江步行',
    isUntitled: false,
    mode: 'walking',
    modeLabel: '步行',
    endKind: 'last_stop',
    origin: null,
    stops,
    destination: null,
    nodes: stops,
    summary: null,
  };
}

describe('completion card with no cover', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sizes the art to its stops and leaves the footer below the last row', async () => {
    const fillText = vi.fn<(text: string, x: number, y: number) => void>();
    const noop = () => undefined;
    const context = {
      scale: noop, createRadialGradient: () => ({ addColorStop: noop }),
      save: noop, restore: noop, beginPath: noop, moveTo: noop, lineTo: noop, arc: noop,
      arcTo: noop, closePath: noop, rect: noop, stroke: noop, clip: noop, fill: noop,
      fillRect: noop, fillText, measureText: (text: string) => ({ width: text.length * 14 }),
    };
    vi.stubGlobal('document', {
      documentElement: { dataset: {} },
      createElement: () => ({ getContext: () => context }),
    });

    const first = await renderRouteFinishCardCanvas(routeWithStops(1));
    const eight = await renderRouteFinishCardCanvas(routeWithStops(8));
    const nine = await renderRouteFinishCardCanvas(routeWithStops(9));
    fillText.mockClear();
    const last = await renderRouteFinishCardCanvas(routeWithStops(16), { theme: 'yoru' });
    expect(first.width).toBe(1080);
    expect(first.height).toBeLessThan(800);
    expect(first.height).toBeLessThan(eight.height);
    expect(eight.height).toBeLessThan(nine.height);
    expect(nine.height).toBeLessThan(last.height);
    const stopDraws = fillText.mock.calls.filter(([label]) => label.startsWith('合成站点'));
    expect(stopDraws).toHaveLength(16);
    const footerY = fillText.mock.calls.find(([label]) => label === '全程完赛')?.[2];
    expect(footerY).toBeGreaterThan(stopDraws.at(-1)![2]);
    expect(footerY).toBeLessThan(last.height / 2 - 24);
  });
});
