// SPDX-License-Identifier: AGPL-3.0-only
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MapRouteOverlay } from '../src/components/MapCanvas/FallbackCanvasMap';
import { MapSourceAttribution, mapAttributions } from '../src/components/MapCanvas/MapSourceAttribution';
import {
  projectOverlayGeometry,
  resolveRoutePath,
  SUN_LAYER_STYLES,
  sunOverlayFeatures,
  type MapViewport,
} from '../src/components/MapCanvas/mapToolGeometry';
import { resolvePlaceStatusDecoration } from '../src/components/MapCanvas/markerStyle';
import { createTileLoader, validateMapTileTemplate } from '../src/components/MapCanvas/rasterTiles';
import {
  buildCalendarMonthGrid,
  formatIsoDate,
  parseIsoDate,
  SunDatePicker,
} from '../src/components/MapCanvas/SunDatePicker';
import {
  formatAzimuthCompass,
  formatShortChineseDate,
  formatSunEvent,
  SUN_CLOCK_MAX,
  sunCalendarDay,
  sunClockNow,
  sunClockText,
  sunDateLabel,
  sunDayBand,
  sunMinuteDate,
  sunShortcutMinute,
  type SunCalendarDay,
} from '../src/components/MapCanvas/sunCompassClock';
import { faaViewportHint, geoImportNotices } from '../src/components/MapCanvas/useAirspaceOverlays';
import { wgs84ToGcj02 } from '../src/local/coords';
import { parseKmlText, type GeoPosition } from '../src/local/geoParsers';
import { createCustomTileSource, deleteCustomTileSource } from '../src/local/overlaySources';
import { computeSunCompass, getSunPosition } from '../src/utils/sunCompass';

const DAY: SunCalendarDay = {
  label: '2026-03-20',
  midnightMs: Date.parse('2026-03-20T00:00:00+08:00'),
  utcOffsetMinutes: 480,
};
const LAT = 29.563;
const LNG = 106.5516;

afterEach(() => vi.unstubAllGlobals());

describe('sun compass controls and live geometry', () => {
  it('keeps every minute selectable and carries calendar changes across month boundaries', () => {
    expect(sunClockText(0)).toBe('00:00');
    expect(sunClockText(SUN_CLOCK_MAX)).toBe('23:59');
    expect(sunMinuteDate(DAY, -1).toISOString()).toBe('2026-03-19T16:00:00.000Z');
    expect(sunMinuteDate(DAY, 1440).toISOString()).toBe('2026-03-20T15:59:00.000Z');
    const now = new Date(2026, 11, 31, 13, 37);
    expect(sunClockNow(now)).toEqual({ day: '2026-12-31', minute: 13 * 60 + 37 });
    expect(sunDateLabel(now, 1)).toBe('2027-01-01');
    expect(sunCalendarDay('2026-12-31').label).toBe('2026-12-31');
  });

  it('maps shortcuts to the selected day and fills the entire timeline with real phase boundaries', () => {
    const snapshot = computeSunCompass(LAT, LNG, sunMinuteDate(DAY, 720), { utcOffsetMinutes: 480 });
    const sunrise = sunShortcutMinute(DAY, snapshot.times, 'sunrise');
    const golden = sunShortcutMinute(DAY, snapshot.times, 'golden');
    const sunset = sunShortcutMinute(DAY, snapshot.times, 'sunset');
    expect(sunrise).not.toBeNull();
    expect(golden).not.toBeNull();
    expect(sunset).not.toBeNull();
    expect(sunClockText(sunrise!)).toBe(formatSunEvent(DAY, snapshot.times.sunrise));
    expect(sunClockText(sunset!)).toBe(formatSunEvent(DAY, snapshot.times.sunset));
    expect(getSunPosition(LAT, LNG, sunMinuteDate(DAY, golden!)).phase).toBe('golden_hour');
    const bands = sunDayBand(DAY, LAT, LNG, snapshot.times);
    expect(new Set(bands.map(({ phase }) => phase))).toEqual(new Set(['night', 'blue_hour', 'golden_hour', 'day']));
    expect(bands.reduce((total, { widthPercent }) => total + widthPercent, 0)).toBeCloseTo(100);
  });

  it('removes the overlay on close and keeps the physical horizon in nighttime previews', () => {
    const snapshot = computeSunCompass(LAT, LNG, sunMinuteDate(DAY, 720), { utcOffsetMinutes: 480 });
    expect(sunOverlayFeatures({ geometry: snapshot.overlay, isDaylight: true }).map(({ properties }) => properties.role))
      .toEqual(['sector', 'arc', 'sunrise', 'sunset', 'sun', 'shadow', 'anchor']);
    expect(sunOverlayFeatures({ geometry: snapshot.overlay, isDaylight: false }).map(({ properties }) => properties.role))
      .toEqual(['sector', 'arc', 'sunrise', 'sunset', 'anchor']);
    expect(sunOverlayFeatures(null)).toEqual([]);
  });

  it('disables horizon shortcuts during polar night', () => {
    const winter = { ...DAY, midnightMs: Date.parse('2026-12-21T00:00:00+08:00') };
    const snapshot = computeSunCompass(89, 20, sunMinuteDate(winter, 720), { utcOffsetMinutes: 480 });
    expect(snapshot.times.polarState).toBe('polar_night');
    expect(sunShortcutMinute(winter, snapshot.times, 'sunrise')).toBeNull();
    expect(sunShortcutMinute(winter, snapshot.times, 'golden')).toBeNull();
    expect(sunShortcutMinute(winter, snapshot.times, 'sunset')).toBeNull();
  });

  it('formats sunrise/sunset compass bearings and uses thickened ray styles for readability', () => {
    expect(formatAzimuthCompass(0)).toBe('正北 0°');
    expect(formatAzimuthCompass(116.4)).toBe('东南 116°');
    expect(formatAzimuthCompass(244.2)).toBe('西南 244°');
    expect(formatAzimuthCompass(null)).toBe('无');
    expect(SUN_LAYER_STYLES.sunrise.width).toBeGreaterThanOrEqual(2.2);
    expect(SUN_LAYER_STYLES.sunset.width).toBeGreaterThanOrEqual(2.2);
  });

  it('builds a Monday-first Apple-style calendar grid and renders custom SunDatePicker without native input[type=date]', () => {
    const grid = buildCalendarMonthGrid(2026, 12);
    expect(grid.length === 35 || grid.length === 42).toBe(true);
    expect(grid.filter((c) => c.inCurrentMonth)).toHaveLength(31);
    expect(parseIsoDate('2026-06-21')).toEqual({ year: 2026, month: 6, day: 21 });
    expect(formatIsoDate(2026, 6, 21)).toBe('2026-06-21');
    expect(formatShortChineseDate('2026-12-21')).toContain('2026年12月21日');

    const html = renderToStaticMarkup(
      createElement(SunDatePicker, {
        value: '2026-12-21',
        expanded: true,
        onExpandedChange: () => {},
        onChange: () => {},
      }),
    );
    expect(html).not.toContain('type="date"');
    expect(html).toContain('2026年 12月');
    expect(html).toContain('夏至');
    expect(html).toContain('冬至');
  });
});

describe('airspace map overlays', () => {
  it('projects all geometry kinds to GCJ-02 without mutating WGS-84 or dropping polygon holes', () => {
    const outer: GeoPosition[] = [[106.50, 29.50], [106.57, 29.50], [106.54, 29.57], [106.50, 29.50]];
    const hole: GeoPosition[] = [[106.53, 29.52], [106.54, 29.52], [106.54, 29.53], [106.53, 29.52]];
    const projected = projectOverlayGeometry({ type: 'MultiPolygon', coordinates: [[outer, hole], [outer]] });
    expect(projected).toHaveLength(2);
    expect(projected[0]).toEqual({
      type: 'Polygon',
      coordinates: [outer, hole].map((ring) => ring.map(([lng, lat]) => {
        const point = wgs84ToGcj02(lng, lat);
        return [point.lng, point.lat];
      })),
    });
    expect(outer[0]).toEqual([106.50, 29.50]);
    expect(projectOverlayGeometry({ type: 'MultiPoint', coordinates: [[-120, 40], [-121, 41]] })).toEqual([
      { type: 'Point', coordinates: [-120, 40] }, { type: 'Point', coordinates: [-121, 41] },
    ]);
    expect(projectOverlayGeometry({ type: 'MultiLineString', coordinates: [outer, hole] }).map(({ type }) => type))
      .toEqual(['LineString', 'LineString']);
  });

  it('reports skipped network links and out-of-range coordinates in Chinese', () => {
    const doc = parseKmlText(
      '<kml><Document><NetworkLink><Link><href>https://example.org/remote.kml</href></Link></NetworkLink>'
      + '<Placemark><Point><coordinates>181,91</coordinates></Point></Placemark>'
      + '<Placemark><Point><coordinates>106.55,29.56</coordinates></Point></Placemark></Document></kml>',
    );
    expect(doc.features).toHaveLength(1);
    expect(geoImportNotices(doc).join(' ')).toMatch(/拦截 1 条 KML 网络链接.*越界/);
  });

  it('gates FAA queries on both zoom and the entire WGS-84 bounding box', () => {
    const valid: MapViewport = {
      zoom: 10, center: { lng: -118.3, lat: 34.0 },
      bounds: { west: -118.7, east: -118.1, south: 33.9, north: 34.2 },
    };
    expect(faaViewportHint(null)).not.toBeNull();
    expect(faaViewportHint(valid)).toBeNull();
    expect(faaViewportHint({ ...valid, zoom: 8 })).toMatch(/放大/);
    expect(faaViewportHint({ ...valid, bounds: { ...valid.bounds, east: -112 } })).toMatch(/视口宽和高/);
    expect(faaViewportHint({ ...valid, bounds: { ...valid.bounds, west: Number.NaN } })).not.toBeNull();
  });
});

describe('place status, driving paths, and attribution', () => {
  it('composes visited, blocked, and pinned indicators and retains the ghost opacity', () => {
    const decorated = resolvePlaceStatusDecoration('visited', 'closed', true);
    expect(decorated.visitedBadge.visible).toBe(true);
    expect(decorated.blockedIndicator.visible).toBe(true);
    expect(decorated.pinnedRing).toMatchObject({ visible: true, ringColor: '#E5A93C' });
    expect(decorated.classNames).toEqual(['is-visited', 'is-blocked', 'is-pinned']);
    expect(resolvePlaceStatusDecoration('on_hold', 'blocked')).toMatchObject({
      isGhost: true, opacity: 0.52, pinnedRing: { visible: false }, blockedIndicator: { visible: true },
    });
  });

  it('renders ephemeral vertices ahead of the straight stop connection in both engines', () => {
    const first = wgs84ToGcj02(LNG, LAT);
    const middle = wgs84ToGcj02(LNG + 0.02, LAT - 0.008);
    const last = wgs84ToGcj02(LNG + 0.025, LAT);
    const route: MapRouteOverlay = {
      mode: 'driving',
      points: [
        { key: 'origin', name: 'Origin', kind: 'origin', lng: first.lng, lat: first.lat },
        { key: 'destination', name: 'Destination', kind: 'destination', lng: last.lng, lat: last.lat },
      ],
      ephemeralPathGcj02: [[first.lng, first.lat], [middle.lng, middle.lat], [last.lng, last.lat]],
    };
    expect(resolveRoutePath(route, 'GCJ02')).toEqual(route.ephemeralPathGcj02);
    const wgs = resolveRoutePath(route, 'WGS84');
    expect(wgs).toHaveLength(3);
    expect(wgs[1][0]).toBeCloseTo(LNG + 0.02, 5);
    expect(wgs[1][1]).toBeCloseTo(LAT - 0.008, 5);
    const broken = { ...route, ephemeralPathGcj02: [[181, 91], [first.lng, first.lat]] as GeoPosition[] };
    expect(resolveRoutePath(broken, 'GCJ02')).toEqual([[first.lng, first.lat], [last.lng, last.lat]]);
    expect(resolveRoutePath(broken, 'WGS84')).toHaveLength(2);
    expect(route.ephemeralPathGcj02).toHaveLength(3);
  });

  it('renders the OpenFreeMap credits once, appends unique credits and escapes user text', () => {
    const extra = ['FAA UASFM', '  faa uasfm ', '  ', '<img src=x onerror=alert(1)>'];
    const html = renderToStaticMarkup(createElement(MapSourceAttribution, { engine: 'open', extra }));
    expect(html.match(/>OpenFreeMap</g)).toHaveLength(1);
    expect(html.match(/OpenMapTiles</g)).toHaveLength(1);
    expect(html.match(/OpenStreetMap contributors</g)).toHaveLength(1);
    expect(html.match(/>FAA UASFM</g)).toHaveLength(1);
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<img');
    expect(mapAttributions('open')).toHaveLength(3);
    expect(mapAttributions('amap', extra).map(({ label }) => label)).toEqual([
      '地图数据来源于高德地图', 'FAA UASFM', '<img src=x onerror=alert(1)>',
    ]);
  });
});

describe('authenticated raster requests', () => {
  const PUBLIC_TEMPLATE = 'https://tiles.example.org/{z}/{x}/{y}.png';

  it('rejects inline credential parameters and non-HTTPS or private hosts', () => {
    expect(validateMapTileTemplate(PUBLIC_TEMPLATE + '?key={token}')).toBe(PUBLIC_TEMPLATE + '?key={token}');
    expect(() => validateMapTileTemplate(PUBLIC_TEMPLATE + '?apiKey=inline')).toThrow(/\{token\}/);
    expect(() => validateMapTileTemplate('https://{token}.example.org/{z}/{x}/{y}.png')).toThrow();
    expect(() => validateMapTileTemplate(PUBLIC_TEMPLATE.replace('https', 'http'))).toThrow(/https/);
    expect(() => validateMapTileTemplate(PUBLIC_TEMPLATE.replace('tiles.example.org', '127.0.0.1'))).toThrow();
  });

  it('sends stored auth only in the tile request and suppresses URLs in errors', async () => {
    const source = await createCustomTileSource({
      name: 'Raster',
      urlTemplate: PUBLIC_TEMPLATE,
      token: 'sample-local-token',
      headers: { Authorization: 'Bearer sample-header' },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response('Bad credentials', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const report = vi.fn();
    try {
      const load = createTileLoader(source, report);
      await expect(load({ z: 2, x: 0, y: 1 }, new AbortController().signal)).rejects.toThrow('HTTP 401');
      const [url, options] = fetchMock.mock.calls[0];
      expect(url.href).toBe('https://tiles.example.org/2/0/1.png?apiKey=sample-local-token');
      expect(options).toMatchObject({
        headers: { Authorization: 'Bearer sample-header' },
        credentials: 'omit', redirect: 'error', cache: 'no-store',
      });
      expect(JSON.stringify(source)).not.toMatch(/sample-local-token|sample-header/);
      expect(report).toHaveBeenCalledExactlyOnceWith('瓦片服务返回 HTTP 401');
    } finally {
      await deleteCustomTileSource(source.id);
    }
  });
});
