// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import type {
  Basket,
  PlaceCollection,
  PlaceDetail,
  PlaceSummary,
  RouteDetail,
  RouteLocation,
  RouteMode,
  RoutePlan,
} from '../src/api/types';
import {
  basketCollectionDraft,
  collectionRouteStops,
  isRouteFullyCheckedIn,
  mergeEphemeralRoutePath,
  missingBasketPlaceIds,
  routeCollectionDraft,
  stripEphemeralFieldsDeep,
  stripPlanGeometry,
} from '../src/components/routes/routeFlow';
import {
  buildPlaceNameCardFileName,
  composePlaceNameCardModel,
  placeNameCardDataFromPlace,
  type PlaceNameCardData,
} from '../src/utils/locationCardCanvas';
import {
  buildRouteFinishCardFileName,
  composeRouteFinishCardModel,
  formatFinishDate,
} from '../src/utils/routeCardCanvas';
import { buildRouteExportData, type RouteExportData } from '../src/utils/routeExport';
import { ROUTE_STOP_LIMIT } from '../src/utils/routes';

const GCJ = (lng: number, lat: number) => ({ lng, lat, coordinateSystem: 'GCJ02' as const });
const WGS = (lng: number, lat: number) => ({ lng, lat });

function makePlace(index: number, overrides: Partial<PlaceSummary> = {}): PlaceSummary {
  return {
    id: `place-${index}`,
    name: `河湾机位 ${index}`,
    coordinate: WGS(106 + index * 0.01, 29 + index * 0.01),
    amapCoordinate: GCJ(106 + index * 0.01, 29 + index * 0.01),
    address: `重庆市南岸区合成街道 ${index} 号`,
    category: '废墟',
    additionalCategories: [],
    tags: ['日落'],
    status: 'want_to_go',
    accessStatus: 'unknown',
    coverImageUrl: null,
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  } as PlaceSummary;
}

function placeStop(index: number, overrides: Partial<RouteLocation> = {}): RouteLocation {
  return {
    endpoint: { kind: 'place', placeId: `place-${index}` },
    name: `河湾机位 ${index}`,
    amapCoordinate: GCJ(106 + index * 0.01, 29 + index * 0.01),
    ...overrides,
  } as RouteLocation;
}

function makeRoute(overrides: Partial<RouteDetail> = {}): RouteDetail {
  return {
    id: 'route-1',
    name: '周末南岸线',
    draft: {
      mode: 'walking',
      origin: { kind: 'place', placeId: 'place-0' },
      stopIds: ['place-1', 'place-2'],
      endKind: 'last_stop',
      destination: null,
    },
    completedStopIds: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    origin: placeStop(0),
    stops: [placeStop(1), placeStop(2)],
    destination: null,
    ...overrides,
  } as RouteDetail;
}

function makeCollection(placeIds: string[]): PlaceCollection {
  return {
    id: 'collection-1',
    name: '南岸废墟',
    placeIds,
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

const AMAP_URL = 'https://uri.amap.com/marker?position=106.5,29.5';

function makePlaceDetail(overrides: Partial<PlaceDetail> = {}): PlaceDetail {
  return {
    id: 'place-1',
    name: '白沙沱老码头',
    coordinate: WGS(106.5123, 29.3412),
    amapCoordinate: GCJ(106.5178, 29.3435),
    address: '重庆市江津区白沙镇某街 12 号',
    category: '废墟',
    additionalCategories: [],
    tags: ['码头', '江边', '日落', '机位', '台阶'],
    status: 'visited',
    accessStatus: 'blocked',
    coverImageUrl: 'https://cdn.example.com/cover.webp',
    updatedAt: '2026-12-01T00:00:00.000Z',
    province: '重庆市',
    city: '重庆',
    district: '江津区',
    adcode: '500116',
    accessInfoDate: null,
    note: '铁门换成了新的链条锁，绕到侧面的石阶可以翻过去。',
    transportNote: null,
    links: [],
    images: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  } as PlaceDetail;
}

function makePlan(withGeometry: boolean): RoutePlan {
  const leg = (from: RouteLocation, to: RouteLocation, path?: number[][]) => ({
    origin: from,
    destination: to,
    waypoints: [],
    estimate: {
      distanceMeters: 1200,
      durationSeconds: 900,
      transitLines: [],
      source: 'amap' as const,
      ...(path
        ? { ephemeralPathGcj02: path.map(([lng, lat]) => [lng, lat] as const) }
        : {}),
    },
    issue: null,
  });
  const origin = placeStop(0);
  const first = placeStop(1);
  const second = placeStop(2);
  return {
    legs: [
      leg(origin, first, withGeometry ? [[106, 29], [106.5, 29.5], [107, 30]] : undefined),
      leg(first, second, withGeometry ? [[107, 30], [107.5, 30.5]] : undefined),
    ],
    omittedStopIds: [],
  } as RoutePlan;
}

function exportDataFromRoute(mode: RouteMode = 'walking'): RouteExportData {
  return buildRouteExportData({
    name: '周末南岸线',
    mode,
    origin: placeStop(0),
    stops: [placeStop(1), placeStop(2)],
    endKind: 'last_stop',
    destination: null,
    plan: null,
  });
}

describe('LOOP-03 completion memorial card', () => {
  it('hides precise coordinates by default and keeps only share-safe copy', () => {
    const route = exportDataFromRoute();
    route.stops[0].name = `河湾 ${AMAP_URL}`;
    route.title = '沿河 106.517800, 29.343500';

    const model = composeRouteFinishCardModel(route);

    expect(model.redacted).toBe(true);
    expect(model.title).not.toContain('106.5178');
    expect(model.stopNames.join(' ')).not.toContain(AMAP_URL);
    const serialized = JSON.stringify(model);
    expect(serialized).not.toContain('106.5178');
    expect(serialized).not.toContain('uri.amap.com');
    expect(model.stopNames).toEqual(['河湾', '河湾机位 2']);
  });

  it('reveals what redaction removes only when the switch is turned off', () => {
    const route = exportDataFromRoute();
    route.title = '沿河 106.517800, 29.343500';
    route.stops[0].name = `河湾 ${AMAP_URL}`;

    const hidden = composeRouteFinishCardModel(route);
    const revealed = composeRouteFinishCardModel(route, { hideExactCoordinates: false });

    expect(hidden.redacted).toBe(true);
    expect(revealed.redacted).toBe(false);
    // Turning the switch off is the only way the card copy keeps the raw coordinates.
    expect(revealed.title).toContain('106.517800');
    expect(hidden.title).not.toContain('106.517800');
    expect(revealed.stopNames.join(' ')).toContain('uri.amap.com');
    expect(hidden.stopNames.join(' ')).not.toContain('uri.amap.com');
    // Both modes expose the same fields, so the switch can never invent a new leak.
    expect(Object.keys(revealed)).toEqual(Object.keys(hidden));
  });

  it('formats the completion date and derives the stop count label', () => {
    const model = composeRouteFinishCardModel(exportDataFromRoute(), {
      finishedAt: new Date(2026, 11, 13, 22, 5),
    });
    expect(model.finishedOnLabel).toBe('2026-12-13');
    expect(model.stopCountLabel).toBe('2 站');
    expect(formatFinishDate(new Date(2026, 0, 2))).toBe('2026-01-02');
  });

  it('builds a file name from the route title without coordinates', () => {
    const route = exportDataFromRoute();
    route.title = '周末南岸线';
    expect(buildRouteFinishCardFileName(route, 'png')).toBe('周末南岸线-完赛纪念卡.png');
  });
});

describe('DIST-02 single-place portrait name card', () => {
  it('hides precise coordinates and map links by default', () => {
    const data = placeNameCardDataFromPlace(makePlaceDetail({ amapCoordinate: { lng: 106.5, lat: 29.5, coordinateSystem: 'GCJ02' } }));
    const model = composePlaceNameCardModel(data);

    expect(model.redacted).toBe(true);
    expect(model.coordinateText).toBeNull();
    expect(model.amapUrl).toBeNull();
    expect(JSON.stringify(model)).not.toContain('106.5');
    expect(JSON.stringify(model)).not.toContain('uri.amap.com');
  });

  it('reveals the six-decimal coordinate pair only after switching redaction off', () => {
    const data = placeNameCardDataFromPlace(makePlaceDetail());
    const revealed = composePlaceNameCardModel(data, false);

    expect(revealed.redacted).toBe(false);
    expect(revealed.coordinateText).toBe('29.343500, 106.517800');
    expect(revealed.amapUrl).toContain('uri.amap.com');
  });

  it('keeps the region line, category badge and at most four tags', () => {
    const model = composePlaceNameCardModel(placeNameCardDataFromPlace(makePlaceDetail()));

    expect(model.region).toBe('重庆 · 江津区');
    expect(model.categoryLabel).toBe('废墟');
    expect(model.categoryColor).toMatch(/^#[0-9A-F]{6}$/i);
    expect(model.statusLabel).toBe('去过');
    expect(model.tags).toHaveLength(4);
  });

  it('redacts coordinate text that leaked into the region line', () => {
    const data: PlaceNameCardData = {
      ...placeNameCardDataFromPlace(makePlaceDetail()),
      region: '重庆 江津区 29.343500, 106.517800',
    };
    const model = composePlaceNameCardModel(data);
    expect(model.region).not.toContain('29.343500');
  });

  it('falls back to the address when the place has no city or district', () => {
    const data = placeNameCardDataFromPlace(makePlaceDetail({ city: null, district: null }));
    expect(data.region).toBe('重庆市江津区白沙镇某街 12 号');
  });

  it('names the file after the place without any coordinate', () => {
    const data = placeNameCardDataFromPlace(makePlaceDetail());
    expect(buildPlaceNameCardFileName(data, 'jpg')).toBe('白沙沱老码头-名片卡.jpg');
  });
});

describe('OPT-05 live polyline feed and the strip-before-save boundary', () => {
  it('stitches per-leg polylines into one continuous path without repeating junctions', () => {
    const path = mergeEphemeralRoutePath(makePlan(true));
    expect(path).toEqual([
      [106, 29],
      [106.5, 29.5],
      [107, 30],
      [107.5, 30.5],
    ]);
  });

  it('returns null when the plan only holds offline straight-line estimates', () => {
    expect(mergeEphemeralRoutePath(makePlan(false))).toBeNull();
    expect(mergeEphemeralRoutePath(null)).toBeNull();
  });

  it('strips every ephemeral field before a plan reaches a save or export boundary', () => {
    const plan = makePlan(true);
    const stripped = stripPlanGeometry(plan);

    expect(stripped).not.toBeNull();
    expect(JSON.stringify(stripped)).not.toContain('ephemeralPathGcj02');
    expect(mergeEphemeralRoutePath(stripped)).toBeNull();
    // Distances and durations survive so the export lane still shows real estimates.
    expect(stripped?.legs[0].estimate?.distanceMeters).toBe(1200);
  });

  it('keeps ephemeral geometry out of the exported route payload', () => {
    const plan = makePlan(true);
    const data = buildRouteExportData({
      name: '周末南岸线',
      mode: 'walking',
      origin: placeStop(0),
      stops: [placeStop(1), placeStop(2)],
      endKind: 'last_stop',
      destination: null,
      plan: stripPlanGeometry(plan),
    });
    expect(JSON.stringify(data)).not.toContain('ephemeralPathGcj02');
    expect(data.summary?.estimatedLegs).toBe(2);
  });

  it('deep-strips ephemeral fields from a draft payload before it is persisted', () => {
    const draft = {
      mode: 'walking',
      origin: { kind: 'place', placeId: 'place-0' },
      stopIds: ['place-1'],
      endKind: 'last_stop',
      destination: null,
      legs: [{ estimate: { distanceMeters: 10, ephemeralPathGcj02: [[1, 2]], ephemeralSegments: [] } }],
    };
    const safe = stripEphemeralFieldsDeep(draft);

    expect(JSON.stringify(safe)).not.toContain('ephemeralPathGcj02');
    expect(JSON.stringify(safe)).not.toContain('ephemeralSegments');
    expect(safe.stopIds).toEqual(['place-1']);
    // The input must stay untouched so live rendering keeps working.
    expect(JSON.stringify(draft)).toContain('ephemeralPathGcj02');
  });
});

describe('LOOP-04 collection, queue and route hand-off', () => {
  it('maps a collection to route stops in collection order and skips missing places', () => {
    const places = [makePlace(1), makePlace(2), makePlace(3)];
    const stops = collectionRouteStops(makeCollection(['place-3', 'place-1', 'place-404']), places);

    expect(stops.map((stop) => stop.name)).toEqual(['河湾机位 3', '河湾机位 1']);
  });

  it('caps a collection hand-off at the route stop limit', () => {
    const places = Array.from({ length: ROUTE_STOP_LIMIT + 4 }, (_, index) => makePlace(index));
    const collection = makeCollection(places.map((place) => place.id));
    expect(collectionRouteStops(collection, places)).toHaveLength(ROUTE_STOP_LIMIT);
  });

  it('lists only the places a collection would still add to the queue', () => {
    const collection = makeCollection(['place-1', 'place-2', 'place-3']);
    expect(missingBasketPlaceIds(collection, new Set(['place-2']))).toEqual([
      'place-1',
      'place-3',
    ]);
  });

  it('turns the pending queue into a collection draft in queue order', () => {
    const basket: Basket = {
      items: [makePlace(1), makePlace(2), makePlace(1)],
      count: 3,
    };
    const draft = basketCollectionDraft('  待规划合集  ', basket);
    expect(draft).toEqual({
      name: '待规划合集',
      placeIds: ['place-1', 'place-2', 'place-1'],
    });
  });

  it('turns a saved route into a de-duplicated collection draft and skips route-only pins', () => {
    const route = makeRoute({
      origin: { endpoint: { kind: 'pin', name: '当前位置', coordinate: WGS(106, 29) }, name: '当前位置', amapCoordinate: GCJ(106, 29) },
      stops: [placeStop(1), placeStop(2), placeStop(1)],
    });
    const draft = routeCollectionDraft('', route);

    expect(draft).toEqual({ name: '周末南岸线', placeIds: ['place-1', 'place-2'] });
  });

  it('reports completion only when every valid stop is checked in', () => {
    const route = makeRoute();
    expect(isRouteFullyCheckedIn(route)).toBe(false);
    expect(isRouteFullyCheckedIn({ ...route, completedStopIds: ['place-1'] })).toBe(false);
    expect(isRouteFullyCheckedIn({ ...route, completedStopIds: ['place-1', 'place-2'] })).toBe(true);
    expect(isRouteFullyCheckedIn(null)).toBe(false);
  });

  it('ignores stops whose place was deleted when deciding completion', () => {
    const route = makeRoute({
      stops: [placeStop(1), placeStop(2, { amapCoordinate: null })],
      completedStopIds: ['place-1'],
    });
    expect(isRouteFullyCheckedIn(route)).toBe(true);
  });
});
