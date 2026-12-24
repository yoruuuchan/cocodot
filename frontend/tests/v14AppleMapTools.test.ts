// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  LiquidGlassSlider,
  resolveSliderSnap,
  sliderProgressPercent,
} from '../src/components/glass/LiquidGlassSlider';
import {
  LocalLayerControls,
  OverseasLayerControls,
  TileLayerControls,
} from '../src/components/MapCanvas/AirspaceLayerControls';
import { AirspaceReferenceSheet } from '../src/components/MapCanvas/AirspaceReferenceSheet';
import { MapModeSheet, MapModeThumbnail } from '../src/components/MapCanvas/MapModeSheet';
import {
  resolveLocateFollowingState,
  resolveVisibleMapCenterWgs84,
  shouldShowMapCompass,
} from '../src/components/MapCanvas/MapStage';
import { buildSunSnapPoints, SunCompassSheet } from '../src/components/MapCanvas/SunCompassSheet';
import { sunMinuteDate, type SunCalendarDay } from '../src/components/MapCanvas/sunCompassClock';
import type { AirspaceOverlays } from '../src/components/MapCanvas/useAirspaceOverlays';
import { computeSunCompass } from '../src/utils/sunCompass';

function createMockOverlays(overrides: Partial<AirspaceOverlays> = {}): AirspaceOverlays {
  return {
    local: [],
    customTiles: [],
    openAip: undefined,
    storageStatus: { loading: false, error: null },
    tileErrors: {},
    faaEnabled: false,
    faaHint: null,
    faaError: null,
    faaLoading: false,
    activeFaa: null,
    ed269: [],
    rasterOverlays: [],
    vectorOverlays: [],
    overlayAttributions: [],
    onTileError: () => {},
    setFaaEnabled: () => {},
    retryFaa: () => {},
    importLocal: async () => '',
    patchLocal: async () => {},
    removeLocal: async () => {},
    saveTile: async () => '',
    patchTile: async () => {},
    saveTileAuth: async () => {},
    clearTileAuth: async () => {},
    removeTile: async () => {},
    saveOpenAip: async () => {},
    loadEd269: async () => '',
    importEd269: async () => '',
    toggleEd269: () => {},
    removeEd269: () => {},
    ...overrides,
  };
}

describe('LiquidGlassSlider snapping and SSR rendering', () => {
  it('magnetically snaps within threshold, selects nearest snap point, and quantizes freely outside', () => {
    const snaps = [
      { value: 380, label: '日出', threshold: 6 },
      { value: 740, label: '正午', threshold: 6 },
      { value: 1120, label: '日落', threshold: 6 },
    ];

    const hitSunrise = resolveSliderSnap(385.2, 0, 1439, 1, snaps);
    expect(hitSunrise.value).toBe(380);
    expect(hitSunrise.snappedTo?.label).toBe('日出');

    const hitBoundary = resolveSliderSnap(374, 0, 1439, 1, snaps);
    expect(hitBoundary.value).toBe(380);
    expect(hitBoundary.snappedTo?.label).toBe('日出');

    const outside = resolveSliderSnap(390.6, 0, 1439, 1, snaps);
    expect(outside.value).toBe(391);
    expect(outside.snappedTo).toBeNull();

    // Picks nearest when two snap windows overlap
    const crowded = resolveSliderSnap(
      103,
      0,
      200,
      1,
      [
        { value: 100, label: 'A', threshold: 8 },
        { value: 105, label: 'B', threshold: 8 },
      ],
    );
    expect(crowded.value).toBe(105);
    expect(crowded.snappedTo?.label).toBe('B');

    // Clamps out-of-range inputs and computes progress percentages
    expect(resolveSliderSnap(-50, 10, 100, 1).value).toBe(10);
    expect(resolveSliderSnap(180, 10, 100, 1).value).toBe(100);
    expect(sliderProgressPercent(55, 10, 100)).toBeCloseTo(50, 5);
    expect(sliderProgressPercent(0, 10, 100)).toBe(0);
    expect(sliderProgressPercent(200, 10, 100)).toBe(100);
  });

  it('renders cleanly in SSR with custom track content, ticks, and accessible range input', () => {
    const html = renderToStaticMarkup(
      createElement(LiquidGlassSlider, {
        id: 'test-sun-slider',
        min: 0,
        max: 1439,
        step: 1,
        value: 720,
        ariaLabel: '光影时间',
        ariaValueText: '12:00',
        snapPoints: [
          { value: 380, label: '日出', threshold: 6 },
          { value: 720, label: '正午', threshold: 6 },
        ],
        trackContent: createElement('div', { className: 'map-sun-band' }),
        onChange: () => {},
      }),
    );

    expect(html).toContain('class="lg-slider has-custom-track is-snapped"');
    expect(html).toContain('id="test-sun-slider"');
    expect(html).toContain('aria-label="光影时间"');
    expect(html).toContain('aria-valuetext="12:00"');
    expect(html).toContain('lg-slider-thumb-lens');
    expect(html).toContain('lg-slider-tick is-active');
  });
});

describe('SunCompassSheet magnetic solar snap points and slider migration', () => {
  it('builds sunrise, morning/evening golden hour, solar noon, and sunset snap points', () => {
    const day: SunCalendarDay = {
      label: '2026-03-20',
      midnightMs: Date.parse('2026-03-20T00:00:00+08:00'),
      utcOffsetMinutes: 480,
    };
    const snapshot = computeSunCompass(29.563, 106.5516, sunMinuteDate(day, 720), {
      utcOffsetMinutes: 480,
    });
    const points = buildSunSnapPoints(day, snapshot.times);
    expect(points.map((p) => p.label)).toEqual(['日出', '晨间黄金', '正午', '傍晚黄金', '日落']);
    expect(points.every((p) => p.threshold === 6)).toBe(true);
    for (let i = 1; i < points.length; i += 1) {
      expect(points[i].value).toBeGreaterThan(points[i - 1].value);
    }

    // Polar night gracefully omits missing horizon events while staying valid
    const winter: SunCalendarDay = {
      label: '2026-12-21',
      midnightMs: Date.parse('2026-12-21T00:00:00+08:00'),
      utcOffsetMinutes: 480,
    };
    const polar = computeSunCompass(89, 20, sunMinuteDate(winter, 720), { utcOffsetMinutes: 480 });
    const polarPoints = buildSunSnapPoints(winter, polar.times);
    expect(polarPoints.every((p) => p.value >= 0 && p.value <= 1439)).toBe(true);
    expect(polarPoints.some((p) => p.label === '日出')).toBe(false);
  });

  it('replaces native range input with LiquidGlassSlider and stays SSR-safe', () => {
    const sunSrc = readFileSync(
      new URL('../src/components/MapCanvas/SunCompassSheet.tsx', import.meta.url),
      'utf8',
    );
    expect(sunSrc).toContain('LiquidGlassSlider');
    expect(sunSrc).not.toContain('type="range"');

    const html = renderToStaticMarkup(
      createElement(SunCompassSheet, {
        anchor: { label: '重庆', wgsLng: 106.5516, wgsLat: 29.563 },
        zoom: 13,
        rightInsetPx: 0,
        onOverlayChange: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toBe('');
  });
});

describe('AirspaceLayerControls & AirspaceReferenceSheet native control removal', () => {
  it('eliminates native <select>, <details>, and <input type=range> in AirspaceLayerControls while preserving SSR output', () => {
    const controlsSrc = readFileSync(
      new URL('../src/components/MapCanvas/AirspaceLayerControls.tsx', import.meta.url),
      'utf8',
    );
    expect(controlsSrc).not.toContain('<select');
    expect(controlsSrc).not.toContain('<details');
    expect(controlsSrc).not.toContain('type="range"');
    expect(controlsSrc).toContain('GlassMenu');
    expect(controlsSrc).toContain('LiquidGlassSlider');
    expect(controlsSrc).toContain('AnimatePresence');

    const overlays = createMockOverlays({
      local: [
        {
          id: 'loc-1',
          name: '测试禁飞区',
          format: 'kml',
          featureCount: 3,
          visible: true,
          opacity: 0.75,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });

    const localHtml = renderToStaticMarkup(
      createElement(LocalLayerControls, { overlays, busy: false, run: async () => true }),
    );
    expect(localHtml).toContain('lg-slider');
    expect(localHtml).toContain('75%');

    const overseasHtml = renderToStaticMarkup(
      createElement(OverseasLayerControls, {
        overlays,
        busy: false,
        run: async () => true,
        initialExpanded: true,
        initialCountry: 'FRA',
      }),
    );
    expect(overseasHtml).toContain('aria-expanded="true"');
    expect(overseasHtml).toContain('data-open="true"');
    expect(overseasHtml).toContain('DGAC / SIA 法国航空信息服务');
    expect(overseasHtml).toContain('v14-country-trigger');
    expect(overseasHtml).not.toContain('<select');
    expect(overseasHtml).not.toContain('<details');

    const tilesHtml = renderToStaticMarkup(
      createElement(TileLayerControls, {
        overlays,
        busy: false,
        run: async () => true,
        initialExpanded: true,
      }),
    );
    expect(tilesHtml).not.toContain('<details');
  });

  it('eliminates native <details> in AirspaceReferenceSheet and adds mobile pull-down dismiss', () => {
    const sheetSrc = readFileSync(
      new URL('../src/components/MapCanvas/AirspaceReferenceSheet.tsx', import.meta.url),
      'utf8',
    );
    expect(sheetSrc).not.toContain('<details');
    expect(sheetSrc).toContain('新手起飞前速览');
    expect(sheetSrc).toContain('useDragControls');
    expect(sheetSrc).toContain('v14-sheet-grabber-zone');

    const html = renderToStaticMarkup(
      createElement(AirspaceReferenceSheet, {
        open: true,
        isMobile: true,
        target: { label: '当前地图中心', wgsLng: 106.565, wgsLat: 29.555 },
        overlays: createMockOverlays(),
        onClose: () => {},
      }),
    );
    expect(html).toBe('');
  });
});

describe('MapModeSheet dark-mode SVG thumbnails and pull-down dismiss', () => {
  it('renders distinct dark graphite palettes in yoru mode vs light palettes in akari mode', () => {
    const lightVector = renderToStaticMarkup(
      createElement(MapModeThumbnail, { id: 'vector', theme: 'akari' }),
    );
    const darkVector = renderToStaticMarkup(
      createElement(MapModeThumbnail, { id: 'vector', theme: 'yoru' }),
    );
    const lightTraffic = renderToStaticMarkup(
      createElement(MapModeThumbnail, { id: 'traffic', theme: 'akari' }),
    );
    const darkTraffic = renderToStaticMarkup(
      createElement(MapModeThumbnail, { id: 'traffic', theme: 'yoru' }),
    );

    expect(lightVector).toContain('data-theme="akari"');
    expect(lightVector).toContain('#eef1ec');
    expect(darkVector).toContain('data-theme="yoru"');
    expect(darkVector).toContain('#1c212b');
    expect(darkVector).not.toContain('#eef1ec');

    expect(lightTraffic).toContain('data-theme="akari"');
    expect(lightTraffic).toContain('#eceee9');
    expect(darkTraffic).toContain('data-theme="yoru"');
    expect(darkTraffic).toContain('#1b2029');
    expect(darkTraffic).toContain('#ff453a');
    expect(darkTraffic).toContain('#30d158');
    expect(darkTraffic).not.toContain('#eceee9');

    const sheetSrc = readFileSync(
      new URL('../src/components/MapCanvas/MapModeSheet.tsx', import.meta.url),
      'utf8',
    );
    expect(sheetSrc).toContain('MutationObserver');
    expect(sheetSrc).toContain('drag={reduceMotion ? false : \'y\'}');
    expect(sheetSrc).toContain('glassHaptics.snap()');

    const ssrHtml = renderToStaticMarkup(
      createElement(MapModeSheet, {
        open: true,
        mode: 'vector',
        theme: 'yoru',
        useLiveAmap: true,
        onOpenAirspaceReference: () => {},
        onSelect: () => {},
        onClose: () => {},
      }),
    );
    expect(ssrHtml).toBe('');
  });
});

describe('MapStage locate-following state and auto-appearing compass capsule', () => {
  it('transitions locateFollowing cleanly between centered follow and manual pan', () => {
    expect(resolveLocateFollowingState(false, 'locate_centered')).toBe(true);
    expect(resolveLocateFollowingState(true, 'user_interaction')).toBe(false);
    expect(resolveLocateFollowingState(true, 'pick_mode')).toBe(false);
    expect(resolveLocateFollowingState(false, 'user_interaction')).toBe(false);
  });

  it('shows the compass capsule only when rotated > 1.5° or pitched > 2° outside FPV HUD', () => {
    expect(shouldShowMapCompass(0, 0, false)).toBe(false);
    expect(shouldShowMapCompass(1.5, 2, false)).toBe(false);
    expect(shouldShowMapCompass(-1.5, 0, false)).toBe(false);
    expect(shouldShowMapCompass(1.6, 0, false)).toBe(true);
    expect(shouldShowMapCompass(-12, 0, false)).toBe(true);
    expect(shouldShowMapCompass(0, 2.5, false)).toBe(true);
    expect(shouldShowMapCompass(45, 30, true)).toBe(false);
  });

  it('wires resetNorth, rotationDeg/pitchDeg, solid locate arrow, and compass capsule across map views', () => {
    const fallbackSrc = readFileSync(
      new URL('../src/components/MapCanvas/FallbackCanvasMap.tsx', import.meta.url),
      'utf8',
    );
    const amapSrc = readFileSync(
      new URL('../src/components/MapCanvas/AmapView.tsx', import.meta.url),
      'utf8',
    );
    const openSrc = readFileSync(
      new URL('../src/components/MapCanvas/OpenMapView.tsx', import.meta.url),
      'utf8',
    );
    const stageSrc = readFileSync(
      new URL('../src/components/MapCanvas/MapStage.tsx', import.meta.url),
      'utf8',
    );

    expect(fallbackSrc).toContain('resetNorth?: () => void;');
    expect(fallbackSrc).toContain('rotationDeg?: number;');
    expect(fallbackSrc).toContain('pitchDeg?: number;');

    expect(amapSrc).toContain('resetNorth:');
    expect(amapSrc).toContain('rotationDeg:');
    expect(amapSrc).toContain('pitchDeg:');

    expect(openSrc).toContain('resetNorth:');
    expect(openSrc).toContain('rotationDeg: bearing');
    expect(openSrc).toContain('pitchDeg: pitch');
    expect(openSrc).toContain("map.on('rotate'");

    expect(stageSrc).toContain('locateFollowing');
    expect(stageSrc).toContain("fill={locateFollowing ? 'currentColor' : 'none'}");
    expect(stageSrc).toContain('v14-compass-btn');
    expect(stageSrc).toContain('handleResetNorth');
    expect(stageSrc).toContain('handleUserMapInteraction');
  });

  it('positions Sun Compass at the unobstructed visible center and keeps it locked during map drags', () => {
    const center = { lng: 106.565, lat: 29.555 };

    // Zero insets leaves the center unchanged
    expect(
      resolveVisibleMapCenterWgs84(center, 14, { isMobile: true, rightInsetPx: 0, bottomInsetPx: 0 }),
    ).toEqual(center);

    // Mobile half-sheet shifts anchor NORTH into the unobstructed upper map above the drawer
    const mobileUpper = resolveVisibleMapCenterWgs84(
      center,
      14,
      { isMobile: true, rightInsetPx: 0, bottomInsetPx: 440, topInsetPx: 52 },
      0,
      256,
    );
    expect(mobileUpper.lat).toBeGreaterThan(center.lat);
    expect(mobileUpper.lng).toBeCloseTo(center.lng, 6);

    // MapLibre 512px tile scale shifts half as far in degrees at the same numeric zoom
    const mobileUpperOpen = resolveVisibleMapCenterWgs84(
      center,
      14,
      { isMobile: true, rightInsetPx: 0, bottomInsetPx: 440, topInsetPx: 52 },
      0,
      512,
    );
    expect(mobileUpperOpen.lat - center.lat).toBeCloseTo((mobileUpper.lat - center.lat) / 2, 5);

    // Desktop right drawer shifts anchor WEST left of the side panel
    const desktopLeft = resolveVisibleMapCenterWgs84(
      center,
      14,
      { isMobile: false, rightInsetPx: 380, bottomInsetPx: 0 },
      0,
      256,
    );
    expect(desktopLeft.lng).toBeLessThan(center.lng);
    expect(desktopLeft.lat).toBeCloseTo(center.lat, 6);

    // 90° clockwise bearing (East at top of screen) shifts mobile anchor EAST into upper area
    const rotatedEast = resolveVisibleMapCenterWgs84(
      center,
      14,
      { isMobile: true, rightInsetPx: 0, bottomInsetPx: 440, topInsetPx: 52 },
      90,
      256,
    );
    expect(rotatedEast.lng).toBeGreaterThan(center.lng);
    expect(rotatedEast.lat).toBeCloseTo(center.lat, 5);

    const stageSrc = readFileSync(
      new URL('../src/components/MapCanvas/MapStage.tsx', import.meta.url),
      'utf8',
    );
    const sunSrc = readFileSync(
      new URL('../src/components/MapCanvas/SunCompassSheet.tsx', import.meta.url),
      'utf8',
    );
    expect(stageSrc).toContain('customSunAnchor');
    expect(stageSrc).toContain('handleMapTap');
    expect(stageSrc).toContain('handleRecenterSunAnchor');
    expect(stageSrc).toContain('getVisibleCenterWgs');
    expect(sunSrc).toContain('onRecenterAnchor');
    expect(sunSrc).toContain('对齐视野');
  });
});
