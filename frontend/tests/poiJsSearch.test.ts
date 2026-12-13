// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../src/api/client';
import type { AmapSdk } from '../src/api/types';
import { searchPoiDirect, searchPoiViaJsSdk } from '../src/local/amapDirect';
import { resetLocalAmapConfig, saveLocalAmapConfig } from '../src/local/amapKeys';
import { resetAmapSdkCache } from '../src/local/amapSdk';
import { gcj02ToWgs84 } from '../src/local/coords';
import { localStore, setCachedServerMapConfig } from '../src/local/localStore';
import { installMemoryLocalStorage } from './testHelpers';

const TEST_SDK: AmapSdk = {
  version: '2.0',
  key: 'test-js-key-cocodot',
  securityProxyPath: '/_AMapService',
};

interface PlaceSearchCtorOptions {
  pageSize?: number;
  pageIndex?: number;
  city?: string;
  extensions?: string;
}

type SearchCallback = (status: string, result: unknown) => void;

function installMockAmap(options: {
  onPlugin?: (name: string, complete: () => void) => void;
  onSearch: (
    query: string,
    ctorOpts: PlaceSearchCtorOptions,
    cb: SearchCallback,
  ) => void;
}) {
  const ctorCalls: PlaceSearchCtorOptions[] = [];
  const searchCalls: string[] = [];

  class MockPlaceSearch {
    private readonly opts: PlaceSearchCtorOptions;

    constructor(opts: PlaceSearchCtorOptions) {
      this.opts = opts;
      ctorCalls.push(opts);
    }

    search(query: string, cb: SearchCallback) {
      searchCalls.push(query);
      options.onSearch(query, this.opts, cb);
    }
  }

  const mockAmap = {
    plugin: (name: string, complete: () => void) => {
      if (options.onPlugin) {
        options.onPlugin(name, complete);
      } else {
        complete();
      }
    },
    PlaceSearch: MockPlaceSearch,
  };

  Object.defineProperty(globalThis, 'window', {
    value: {
      AMap: mockAmap,
      location: { origin: 'https://cocodot.example' },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    },
    configurable: true,
    writable: true,
  });

  return { ctorCalls, searchCalls };
}

describe('searchPoiViaJsSdk & searchPoiDirect routing', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    resetLocalAmapConfig();
    setCachedServerMapConfig(null);
    resetAmapSdkCache();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetAmapSdkCache();
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).document;
  });

  it('maps AMap.PlaceSearch results (LngLat & plain coords), converts GCJ-02 to WGS-84, and skips invalid coords', async () => {
    const gcj1 = { lng: 106.5772, lat: 29.5572 };
    const gcj2 = { lng: 106.5815, lat: 29.5631 };

    const { ctorCalls, searchCalls } = installMockAmap({
      onSearch: (_query, _opts, cb) => {
        cb('complete', {
          poiList: {
            count: 25,
            pois: [
              {
                id: 'B001',
                name: '解放碑步行街',
                address: '邹容路100号',
                pname: '重庆市',
                cityname: '重庆市',
                adname: '渝中区',
                adcode: '500103',
                location: {
                  getLng: () => gcj1.lng,
                  getLat: () => gcj1.lat,
                },
              },
              {
                id: 'B-BAD-RANGE',
                name: '越界异常点',
                address: '无效坐标',
                location: { lng: 181, lat: 91 },
              },
              {
                id: 'B-BAD-NAN',
                name: 'NaN异常点',
                location: { getLng: () => Number.NaN, getLat: () => 29.5 },
              },
              {
                id: 'B-MISSING',
                name: '缺坐标点',
                location: null,
              },
              {
                id: 'B002',
                name: '洪崖洞民俗风貌区',
                address: '嘉陵江滨江路88号',
                pname: '重庆市',
                cityname: '重庆市',
                adname: '渝中区',
                adcode: '500103',
                location: { lng: gcj2.lng, lat: gcj2.lat },
              },
            ],
          },
        });
      },
    });

    const page = await searchPoiViaJsSdk(TEST_SDK, { q: '解放碑', page: 1, pageSize: 10 });

    expect(ctorCalls).toEqual([
      { pageSize: 10, pageIndex: 1, city: '全国', extensions: 'all' },
    ]);
    expect(searchCalls).toEqual(['解放碑']);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(10);
    expect(page.hasMore).toBe(true);
    expect(page.items).toHaveLength(2);

    const first = page.items[0];
    expect(first.providerId).toBe('B001');
    expect(first.name).toBe('解放碑步行街');
    expect(first.address).toBe('邹容路100号');
    expect(first.province).toBe('重庆市');
    expect(first.city).toBe('重庆市');
    expect(first.district).toBe('渝中区');
    expect(first.adcode).toBe('500103');
    expect(first.amapCoordinate).toEqual({
      lng: gcj1.lng,
      lat: gcj1.lat,
      coordinateSystem: 'GCJ02',
    });
    const expectedWgs1 = gcj02ToWgs84(gcj1.lng, gcj1.lat);
    expect(first.coordinate.coordinateSystem).toBe('WGS84');
    expect(first.coordinate.lng).toBeCloseTo(expectedWgs1.lng, 7);
    expect(first.coordinate.lat).toBeCloseTo(expectedWgs1.lat, 7);

    expect(page.items[1].providerId).toBe('B002');
    expect(page.items[1].amapCoordinate).toEqual({
      lng: gcj2.lng,
      lat: gcj2.lat,
      coordinateSystem: 'GCJ02',
    });
  });

  it('returns an empty PoiPage when AMap.PlaceSearch responds with no_data', async () => {
    installMockAmap({
      onSearch: (_query, _opts, cb) => {
        cb('no_data', {});
      },
    });

    const result = await searchPoiViaJsSdk(TEST_SDK, {
      q: '不存在的地点xyz',
      region: '重庆',
      page: 2,
      pageSize: 10,
    });
    expect(result).toEqual({
      items: [],
      page: 2,
      pageSize: 10,
      hasMore: false,
    });
  });

  it('maps INVALID_USER_KEY, OVER_QUOTA, and QPS errors to friendly ApiClientError instances', async () => {
    installMockAmap({
      onSearch: (query, _opts, cb) => {
        if (query === 'bad-key') cb('error', 'INVALID_USER_KEY');
        else if (query === 'quota') cb('error', 'OVER_QUOTA');
        else if (query === 'qps') cb('error', 'CUQPS_HAS_EXCEEDED_THE_LIMIT');
        else cb('error', 'INVALID_USER_SCODE');
      },
    });

    await expect(searchPoiViaJsSdk(TEST_SDK, { q: 'bad-key' })).rejects.toMatchObject({
      status: 502,
      code: 'MAP_UPSTREAM_ERROR',
    });
    await expect(searchPoiViaJsSdk(TEST_SDK, { q: 'quota' })).rejects.toMatchObject({
      status: 429,
      code: 'MAP_QUOTA_EXCEEDED',
    });
    await expect(searchPoiViaJsSdk(TEST_SDK, { q: 'qps' })).rejects.toMatchObject({
      status: 429,
      code: 'MAP_QUOTA_EXCEEDED',
    });
    await expect(searchPoiViaJsSdk(TEST_SDK, { q: 'bad-scode' })).rejects.toMatchObject({
      status: 502,
      code: 'MAP_UPSTREAM_ERROR',
    });
  });

  it('supports AbortSignal cancellation and 10-second timeout', async () => {
    vi.useFakeTimers();

    installMockAmap({
      onSearch: () => {
        // Never invoke callback to exercise abort and timeout paths.
      },
    });

    const controller = new AbortController();
    const abortedPromise = searchPoiViaJsSdk(TEST_SDK, { q: '解放碑' }, controller.signal);
    controller.abort();
    await expect(abortedPromise).rejects.toMatchObject({ name: 'AbortError' });

    const timeoutPromise = searchPoiViaJsSdk(TEST_SDK, { q: '超时测试' });
    const expectation = expect(timeoutPromise).rejects.toMatchObject({
      status: 504,
      code: 'MAP_UPSTREAM_TIMEOUT',
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await expectation;
  });

  it('routes localStore.searchPoi through JS SDK when only JS Key is configured, and rejects with 503 when unconfigured', async () => {
    await expect(localStore.searchPoi({ q: '解放碑' })).rejects.toBeInstanceOf(ApiClientError);
    await expect(searchPoiDirect({ q: '解放碑' })).rejects.toMatchObject({
      status: 503,
      code: 'MAP_NOT_CONFIGURED',
    });

    saveLocalAmapConfig({
      webJsKey: 'test-js-key-cocodot',
      securityJsCode: 'test-sec-code-cocodot',
      webServiceKey: '',
      preferredEngine: 'auto',
    });

    installMockAmap({
      onSearch: (_query, _opts, cb) => {
        cb('complete', {
          poiList: {
            count: 1,
            pois: [
              {
                id: 'B009',
                name: '朝天门广场',
                address: '渝中区朝天门',
                pname: '重庆市',
                cityname: '重庆市',
                adname: '渝中区',
                adcode: '500103',
                location: { lng: 106.587, lat: 29.566 },
              },
            ],
          },
        });
      },
    });

    const cfg = await localStore.getMapConfig();
    expect(cfg.placeSearchAvailable).toBe(true);
    const page = await localStore.searchPoi({ q: '朝天门' });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].name).toBe('朝天门广场');
    expect(page.hasMore).toBe(false);
  });
});
