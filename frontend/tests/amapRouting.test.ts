// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AmapSdk, Gcj02, RoutePlan } from '../src/api/types';
import {
  createRouteLegEstimator,
  hasEphemeralRouteData,
  reverseGeocodeViaJsSdk,
  routeViaJsSdk,
  stripEphemeralRouteEstimate,
  stripEphemeralRoutePlan,
} from '../src/local/amapDirect';
import { resetLocalAmapConfig, saveLocalAmapConfig } from '../src/local/amapKeys';
import { resetAmapSdkCache } from '../src/local/amapSdk';
import { toAmapGcj02 } from '../src/local/coords';
import { localStore } from '../src/local/localStore';
import { installMemoryLocalStorage } from './testHelpers';

const TEST_SDK: AmapSdk = {
  version: '2.0',
  key: 'test-js-key-routing',
  securityProxyPath: '/_AMapService',
};

const ORIGIN: Gcj02 = { lng: 121.4737, lat: 31.2304, coordinateSystem: 'GCJ02' };
const DESTINATION: Gcj02 = { lng: 121.4998, lat: 31.2397, coordinateSystem: 'GCJ02' };

type RouteCallback = (status: string, result: unknown) => void;

interface MockRoutingHooks {
  onDriving?: (origin: unknown, dest: unknown, opts: Record<string, unknown>, cb: RouteCallback) => void;
  onWalking?: (origin: unknown, dest: unknown, opts: Record<string, unknown>, cb: RouteCallback) => void;
  onTransfer?: (origin: unknown, dest: unknown, opts: Record<string, unknown>, cb: RouteCallback) => void;
  onGeocoder?: (point: unknown, cb: RouteCallback) => void;
  deferGeocoder?: boolean;
}

function installMockAmapRouting(hooks: MockRoutingHooks) {
  const pluginsLoaded: string[] = [];
  const drivingOpts: Array<Record<string, unknown>> = [];
  const walkingOpts: Array<Record<string, unknown>> = [];
  const transferOpts: Array<Record<string, unknown>> = [];
  const geocoderOpts: Array<Record<string, unknown>> = [];

  class MockLngLat {
    constructor(
      public readonly lng: number,
      public readonly lat: number,
    ) {}
    getLng() {
      return this.lng;
    }
    getLat() {
      return this.lat;
    }
  }

  class MockDriving {
    constructor(private readonly opts: Record<string, unknown>) {
      drivingOpts.push(opts);
    }
    search(origin: unknown, dest: unknown, cb: RouteCallback) {
      hooks.onDriving?.(origin, dest, this.opts, cb);
    }
  }

  class MockWalking {
    constructor(private readonly opts: Record<string, unknown>) {
      walkingOpts.push(opts);
    }
    search(origin: unknown, dest: unknown, cb: RouteCallback) {
      hooks.onWalking?.(origin, dest, this.opts, cb);
    }
  }

  class MockTransfer {
    constructor(private readonly opts: Record<string, unknown>) {
      transferOpts.push(opts);
    }
    search(origin: unknown, dest: unknown, cb: RouteCallback) {
      hooks.onTransfer?.(origin, dest, this.opts, cb);
    }
  }

  class MockGeocoder {
    constructor(opts: Record<string, unknown>) {
      geocoderOpts.push(opts);
    }
    getAddress(point: unknown, cb: RouteCallback) {
      hooks.onGeocoder?.(point, cb);
    }
  }

  const mockAmap: Record<string, unknown> = {
    LngLat: MockLngLat,
    DrivingPolicy: { LEAST_TIME: 0 },
    TransferPolicy: { LEAST_TIME: 0 },
    plugin: (name: string, complete: () => void) => {
      pluginsLoaded.push(name);
      if (name === 'AMap.Geocoder') mockAmap.Geocoder = MockGeocoder;
      complete();
    },
    Driving: MockDriving,
    Walking: MockWalking,
    Transfer: MockTransfer,
  };

  if (hooks.onGeocoder && !hooks.deferGeocoder) mockAmap.Geocoder = MockGeocoder;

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

  return { pluginsLoaded, drivingOpts, walkingOpts, transferOpts, geocoderOpts, MockLngLat };
}

describe('AMap JS SDK routes and address lookup', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    resetLocalAmapConfig();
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

  it('resolves an address with only JS credentials and loads the plugin on demand', async () => {
    saveLocalAmapConfig({ webJsKey: TEST_SDK.key, securityJsCode: 'test-security-code', webServiceKey: '' });
    const point = { lng: 106.565, lat: 29.555, coordinateSystem: 'WGS84' } as const;
    const { pluginsLoaded, geocoderOpts } = installMockAmapRouting({
      deferGeocoder: true,
      onGeocoder: (sent, cb) => {
        const { lng, lat } = toAmapGcj02(point);
        expect(sent).toMatchObject({ lng, lat });
        cb('complete', {
          regeocode: {
            formattedAddress: '重庆市南岸区合成街道86号',
            addressComponent: { province: '重庆市', city: [], district: '南岸区', adcode: '500108' },
            pois: [{ name: '较远地标', distance: 171 }, { name: '合成商圈', distance: '18' }],
            roads: [{ name: '合成街道' }],
          },
        });
      },
    });

    expect(await localStore.getMapConfig()).toMatchObject({ sdk: TEST_SDK, reverseGeocodeAvailable: true });
    // The open basemap may still use credentials the user supplied for address lookup.
    saveLocalAmapConfig({ preferredEngine: 'open' });
    expect(await localStore.getMapConfig()).toMatchObject({ sdk: null, reverseGeocodeAvailable: true });
    expect(await localStore.reverseGeocode(point)).toEqual({
      address: '重庆市南岸区合成街道86号', province: '重庆市', city: '重庆市',
      district: '南岸区', adcode: '500108', landmark: '合成商圈', road: '合成街道',
    });
    expect(pluginsLoaded).toEqual(['AMap.Geocoder']);
    expect(geocoderOpts[0]).toMatchObject({ extensions: 'all' });
  });

  it('keeps the direct service preferred and uses the JS SDK if direct lookup fails', async () => {
    saveLocalAmapConfig({
      webJsKey: TEST_SDK.key, securityJsCode: 'test-security-code', webServiceKey: 'test-service-key',
    });
    const geocode = vi.fn<NonNullable<MockRoutingHooks['onGeocoder']>>((_point, cb) => {
      cb('complete', { regeocode: { formattedAddress: '浏览器解析地址' } });
    });
    installMockAmapRouting({ onGeocoder: geocode });
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({
        status: '1', regeocode: { formatted_address: '直连解析地址', roads: [{ name: '合成街道' }] },
      }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(localStore.reverseGeocode(ORIGIN)).resolves.toMatchObject({
      address: '直连解析地址', road: '合成街道',
    });
    expect(geocode).not.toHaveBeenCalled();
    await expect(localStore.reverseGeocode(ORIGIN)).resolves.toMatchObject({ address: '浏览器解析地址' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(geocode).toHaveBeenCalledTimes(1);
  });

  it('allows the caller to abort while a JS SDK address callback is outstanding', async () => {
    let sdkCallback: RouteCallback | undefined;
    installMockAmapRouting({ onGeocoder: (_point, cb) => { sdkCallback = cb; } });
    const controller = new AbortController();
    const lookup = reverseGeocodeViaJsSdk(TEST_SDK, ORIGIN, controller.signal);
    const rejected = expect(lookup).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(sdkCallback).toBeDefined());
    controller.abort();
    await rejected;
    sdkCallback?.('complete', { regeocode: { formattedAddress: '迟到的结果' } });
  });

  it('routes driving, walking, and transit via AMap JS SDK with real distance, duration, segments, and ephemeral polyline', async () => {
    const { pluginsLoaded, transferOpts, MockLngLat } = installMockAmapRouting({
      onDriving: (_origin, _dest, _opts, cb) => {
        cb('complete', {
          routes: [
            {
              distance: 4250,
              time: 720,
              steps: [
                {
                  instruction: '沿延安东路向东行驶 2.1 公里',
                  road: '延安东路',
                  distance: 2100,
                  time: 360,
                  path: [new MockLngLat(121.4737, 31.2304), new MockLngLat(121.485, 31.233)],
                },
                {
                  instruction: '左转进入中山东一路',
                  road: '中山东一路',
                  distance: 2150,
                  time: 360,
                  // Duplicate junction vertex should be deduplicated cleanly
                  path: [new MockLngLat(121.485, 31.233), new MockLngLat(121.4998, 31.2397)],
                },
              ],
            },
          ],
        });
      },
      onWalking: (_origin, _dest, _opts, cb) => {
        cb('complete', {
          routes: [
            {
              distance: 3180,
              time: 2460,
              steps: [
                {
                  instruction: '沿南京东路步行 1.6 公里',
                  road: '南京东路',
                  distance: 1600,
                  time: 1200,
                  path: [
                    { lng: 121.4737, lat: 31.2304 },
                    { lng: 121.487, lat: 31.236 },
                  ],
                },
                {
                  instruction: '过外白渡桥到达终点',
                  distance: 1580,
                  time: 1260,
                  path: [
                    [121.487, 31.236],
                    [121.4998, 31.2397],
                  ],
                },
              ],
            },
          ],
        });
      },
      onTransfer: (_origin, _dest, _opts, cb) => {
        cb('complete', {
          plans: [
            {
              distance: 3800,
              time: 1080,
              segments: [
                {
                  instruction: '步行 240 米至人民广场站',
                  distance: 240,
                  time: 180,
                  transit_mode: 'WALK',
                  transit: {
                    path: [new MockLngLat(121.4737, 31.2304), new MockLngLat(121.476, 31.232)],
                  },
                },
                {
                  instruction: '乘坐地铁 2 号线（2 站）',
                  distance: 3200,
                  time: 660,
                  transit_mode: 'SUBWAY',
                  transit: {
                    lines: [{ name: '地铁2号线(浦东国际机场方向)' }],
                    path: [
                      new MockLngLat(121.476, 31.232),
                      new MockLngLat(121.491, 31.237),
                      new MockLngLat(121.4998, 31.2397),
                    ],
                  },
                },
              ],
            },
          ],
        });
      },
    });

    const driving = await routeViaJsSdk(TEST_SDK, {
      mode: 'driving',
      origin: ORIGIN,
      destination: DESTINATION,
    });
    expect(driving.source).toBe('amap');
    expect(driving.isStraightFallback).toBe(false);
    expect(driving.distanceMeters).toBe(4250);
    expect(driving.durationSeconds).toBe(720);
    expect(driving.ephemeralPathGcj02).toEqual([
      [121.4737, 31.2304],
      [121.485, 31.233],
      [121.4998, 31.2397],
    ]);
    expect(driving.ephemeralSegments).toHaveLength(2);
    expect(driving.ephemeralSegments?.[0].road).toBe('延安东路');

    const walking = await routeViaJsSdk(TEST_SDK, {
      mode: 'walking',
      origin: ORIGIN,
      destination: DESTINATION,
    });
    expect(walking.source).toBe('amap');
    expect(walking.isStraightFallback).toBe(false);
    expect(walking.distanceMeters).toBe(3180);
    expect(walking.durationSeconds).toBe(2460);
    expect(walking.ephemeralPathGcj02).toEqual([
      [121.4737, 31.2304],
      [121.487, 31.236],
      [121.4998, 31.2397],
    ]);

    // Omit city intentionally — must NEVER inject hardcoded '重庆'
    const transit = await routeViaJsSdk(TEST_SDK, {
      mode: 'transit',
      origin: ORIGIN,
      destination: DESTINATION,
    });
    expect(transit.source).toBe('amap');
    expect(transit.isStraightFallback).toBe(false);
    expect(transit.distanceMeters).toBe(3800);
    expect(transit.durationSeconds).toBe(1080);
    expect(transit.transitLines).toEqual(['地铁2号线']);
    expect(transit.ephemeralPathGcj02).toHaveLength(4);
    expect(transferOpts[0]).not.toHaveProperty('city');
    expect(JSON.stringify(transferOpts)).not.toContain('重庆');
    expect(pluginsLoaded).toEqual(['AMap.Driving', 'AMap.Walking', 'AMap.Transfer']);
  });

  it('resolves transit city via JS Geocoder when city is omitted and never falls back to a hardcoded city', async () => {
    const { transferOpts } = installMockAmapRouting({
      onGeocoder: (_pt, cb) => {
        cb('complete', {
          regeocode: {
            addressComponent: {
              province: '上海市',
              city: '上海市',
            },
          },
        });
      },
      onTransfer: (_origin, _dest, _opts, cb) => {
        cb('complete', {
          plans: [{ distance: 2000, time: 600, segments: [] }],
        });
      },
    });

    await routeViaJsSdk(TEST_SDK, {
      mode: 'transit',
      origin: ORIGIN,
      destination: DESTINATION,
    });
    expect(transferOpts[0].city).toBe('上海市');
  });

  it('uses JS-Key routing for driving and walking in createRouteLegEstimator instead of degrading to offline straight-line', async () => {
    saveLocalAmapConfig({
      webJsKey: 'user-js-key-only',
      securityJsCode: 'user-sec-code',
      webServiceKey: '',
      preferredEngine: 'auto',
    });

    installMockAmapRouting({
      onWalking: (_origin, _dest, _opts, cb) => {
        cb('complete', {
          routes: [
            {
              distance: 1450,
              time: 1120,
              steps: [
                {
                  instruction: '沿江边步道向北步行',
                  path: [
                    [121.4737, 31.2304],
                    [121.481, 31.235],
                  ],
                },
              ],
            },
          ],
        });
      },
      onDriving: (_origin, _dest, _opts, cb) => {
        cb('complete', {
          routes: [
            {
              distance: 5600,
              time: 840,
              steps: [
                {
                  instruction: '沿高架向东行驶',
                  path: [
                    [121.4737, 31.2304],
                    [121.4998, 31.2397],
                  ],
                },
              ],
            },
          ],
        });
      },
    });

    const walkLeg = await createRouteLegEstimator('walking')(ORIGIN, DESTINATION);
    expect(walkLeg.source).toBe('amap');
    expect(walkLeg.isStraightFallback).toBe(false);
    expect(walkLeg.distanceMeters).toBe(1450);
    expect(walkLeg.ephemeralPathGcj02).toHaveLength(2);

    const driveLeg = await createRouteLegEstimator('driving')(ORIGIN, DESTINATION);
    expect(driveLeg.source).toBe('amap');
    expect(driveLeg.isStraightFallback).toBe(false);
    expect(driveLeg.distanceMeters).toBe(5600);
    expect(driveLeg.ephemeralPathGcj02).toHaveLength(2);
  });

  it('maps quota, invalid key/scode, no_data, and timeout errors accurately and falls back safely in createRouteLegEstimator', async () => {
    let modeError: { status: string; result: unknown } = { status: 'error', result: 'OVER_QUOTA' };
    installMockAmapRouting({
      onDriving: (_origin, _dest, _opts, cb) => {
        if (modeError.status === 'hang') return;
        cb(modeError.status, modeError.result);
      },
    });

    await expect(
      routeViaJsSdk(TEST_SDK, { mode: 'driving', origin: ORIGIN, destination: DESTINATION }),
    ).rejects.toMatchObject({ status: 429, code: 'MAP_QUOTA_EXCEEDED' });

    modeError = { status: 'error', result: 'INVALID_USER_SCODE' };
    await expect(
      routeViaJsSdk(TEST_SDK, { mode: 'driving', origin: ORIGIN, destination: DESTINATION }),
    ).rejects.toMatchObject({ status: 502, code: 'MAP_UPSTREAM_ERROR' });

    modeError = { status: 'error', result: 'INVALID_USER_KEY' };
    await expect(
      routeViaJsSdk(TEST_SDK, { mode: 'driving', origin: ORIGIN, destination: DESTINATION }),
    ).rejects.toMatchObject({ status: 502, code: 'MAP_UPSTREAM_ERROR' });

    modeError = { status: 'no_data', result: {} };
    await expect(
      routeViaJsSdk(TEST_SDK, { mode: 'driving', origin: ORIGIN, destination: DESTINATION }),
    ).rejects.toMatchObject({ status: 404, code: 'ROUTE_NO_RESULT' });

    // Resilient leg estimator degrades gracefully with isStraightFallback=true when SDK fails or no key is set
    resetAmapSdkCache();
    installMockAmapRouting({
      onDriving: (_origin, _dest, _opts, cb) => {
        if (modeError.status === 'hang') return;
        cb(modeError.status, modeError.result);
      },
    });
    saveLocalAmapConfig({
      webJsKey: 'user-js-key-only',
      securityJsCode: 'user-sec-code',
      webServiceKey: '',
      preferredEngine: 'auto',
    });
    modeError = { status: 'error', result: 'OVER_QUOTA' };
    const degraded = await createRouteLegEstimator('driving')(ORIGIN, DESTINATION);
    expect(degraded.source).toBe('offline');
    expect(degraded.isStraightFallback).toBe(true);
    expect(degraded.fallbackReason).toContain('超限');
    expect(degraded.ephemeralPathGcj02).toBeUndefined();

    // No keys at all -> immediate straight-line fallback
    resetLocalAmapConfig();
    const unconfigured = await createRouteLegEstimator('walking')(ORIGIN, DESTINATION);
    expect(unconfigured.source).toBe('offline');
    expect(unconfigured.isStraightFallback).toBe(true);
    expect(unconfigured.distanceMeters).toBeGreaterThan(0);

    // Timeout mapping on direct JS SDK routing
    resetAmapSdkCache();
    installMockAmapRouting({
      onDriving: (_origin, _dest, _opts, cb) => {
        if (modeError.status === 'hang') return;
        cb(modeError.status, modeError.result);
      },
    });
    vi.useFakeTimers();
    modeError = { status: 'hang', result: null };
    const timeoutPromise = routeViaJsSdk(TEST_SDK, {
      mode: 'driving',
      origin: ORIGIN,
      destination: DESTINATION,
    });
    const assertion = expect(timeoutPromise).rejects.toMatchObject({
      status: 504,
      code: 'MAP_UPSTREAM_TIMEOUT',
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
  });

  it('strips ephemeral polylines and segments cleanly before serialization (AMap ToS §3.5 / §7.3 compliance)', async () => {
    installMockAmapRouting({
      onDriving: (_origin, _dest, _opts, cb) => {
        cb('complete', {
          routes: [
            {
              distance: 3200,
              time: 540,
              steps: [
                {
                  instruction: '沿滨江路行驶',
                  road: '滨江路',
                  distance: 3200,
                  time: 540,
                  path: [
                    [121.4737, 31.2304],
                    [121.488, 31.235],
                    [121.4998, 31.2397],
                  ],
                },
              ],
            },
          ],
        });
      },
    });

    const liveEstimate = await routeViaJsSdk(TEST_SDK, {
      mode: 'driving',
      origin: ORIGIN,
      destination: DESTINATION,
    });
    expect(hasEphemeralRouteData(liveEstimate)).toBe(true);

    const cleanedEstimate = stripEphemeralRouteEstimate(liveEstimate);
    expect(hasEphemeralRouteData(cleanedEstimate)).toBe(false);
    expect(cleanedEstimate).toEqual({
      distanceMeters: 3200,
      durationSeconds: 540,
      transitLines: [],
      source: 'amap',
    });
    const serializedEstimate = JSON.stringify(cleanedEstimate);
    expect(serializedEstimate).not.toContain('ephemeralPathGcj02');
    expect(serializedEstimate).not.toContain('ephemeralSegments');

    const mockPlan: RoutePlan = {
      legs: [
        {
          origin: {
            endpoint: { kind: 'place', placeId: 'p1' },
            label: '起点',
            coordinate: { lng: 121.47, lat: 31.23, coordinateSystem: 'WGS84' },
            amapCoordinate: ORIGIN,
          },
          destination: {
            endpoint: { kind: 'place', placeId: 'p2' },
            label: '终点',
            coordinate: { lng: 121.49, lat: 31.24, coordinateSystem: 'WGS84' },
            amapCoordinate: DESTINATION,
          },
          waypoints: [],
          estimate: liveEstimate,
          issue: null,
        },
      ],
      omittedStopIds: [],
    };
    expect(hasEphemeralRouteData(mockPlan)).toBe(true);

    const cleanedPlan = stripEphemeralRoutePlan(mockPlan);
    expect(hasEphemeralRouteData(cleanedPlan)).toBe(false);
    expect(JSON.stringify(cleanedPlan)).not.toContain('ephemeralPathGcj02');
    expect(JSON.stringify(cleanedPlan)).not.toContain('ephemeralSegments');
    expect(cleanedPlan.legs[0].estimate?.distanceMeters).toBe(3200);
  });
});
