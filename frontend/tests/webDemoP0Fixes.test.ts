// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloatingControls } from '../src/components/FloatingControls';
import { CitywalkPlannerSheet } from '../src/components/routes/CitywalkPlannerSheet';
import { SettingsModal } from '../src/components/SettingsModal';
import { supportsAppIconSwitch } from '../src/utils/appIcon';
import { glassHaptics } from '../src/utils/glassHaptics';
import { installMemoryLocalStorage } from './testHelpers';

function stubBrowserEnv() {
  installMemoryLocalStorage();
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

describe('P0-1 · unified neutral graphite yoru dark theme tokens', () => {
  it('uses neutral graphite surfaces in tokens.css with zero legacy navy blue values', () => {
    const tokensCss = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
    const yoruSection = tokensCss.slice(tokensCss.indexOf('[data-theme="yoru"]'));

    expect(yoruSection).toContain('--bg-base: #161618;');
    expect(yoruSection).toContain('--bg-surface: #1c1c1f;');
    expect(yoruSection).toContain('--bg-elevated: #242426;');
    expect(yoruSection).toContain('--bg-sunken: #111113;');
    expect(yoruSection).toContain('--bg-tint: #2c2c30;');
    expect(yoruSection).toContain('--glass-tint-rgb: 22, 22, 24;');
    expect(yoruSection).toContain('--glass-veil-bg: rgba(22, 22, 24, 0.82);');

    expect(yoruSection).not.toContain('#0b1020');
    expect(yoruSection).not.toContain('#131a2e');
    expect(yoruSection).not.toContain('#1b2340');
    expect(yoruSection).not.toContain('10, 15, 30');
  });
});

describe('P0-2 · layout, popover readability, and mobile map-mode sheet isolation', () => {
  it('scopes mobile absolute .map-sun-top strictly to [data-snap] so desktop header never overlaps date pills', () => {
    const css = readFileSync(new URL('../src/styles/v13-map-tools.css', import.meta.url), 'utf8');
    expect(css).toContain('.map-sun-sheet.desktop .map-sun-top');
    expect(css).toContain('.map-sun-sheet[data-snap] .map-sun-top');
    // Ensure no unscoped `.map-sun-top { position: absolute` remains.
    expect(css).not.toMatch(/(?<!\[data-snap\]\s)\.map-sun-top\s*\{[^}]*position:\s*absolute/s);
  });

  it('gives desktop PlaceDetailPanel share popover a high-contrast veil surface in akari, yoru, and matte modes', () => {
    const css = readFileSync(new URL('../src/styles/v13-cards-polish.css', import.meta.url), 'utf8');
    expect(css).toContain('.inline-menu.share-trigger-menu');
    expect(css).toContain('rgba(255, 255, 255, 0.94)');
    expect(css).toContain('rgba(34, 34, 38, 0.94)');
    expect(css).toContain("[data-glass-enabled='false']");
  });

  it('hides background mobile sheets when MapModeSheet is open while preserving overlay back handler', () => {
    const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const stageSource = readFileSync(new URL('../src/components/MapCanvas/MapStage.tsx', import.meta.url), 'utf8');
    const mapModeSource = readFileSync(new URL('../src/components/MapCanvas/MapModeSheet.tsx', import.meta.url), 'utf8');

    expect(appSource).toContain('hidden={mobileSettingsOpen || mobileSunActive || mobileMapModeOpen}');
    expect(appSource).toContain('data-mobile-map-mode-active={mobileMapModeOpen || undefined}');
    expect(stageSource).toContain('if (layerMenuOpen)');
    expect(stageSource).toContain('onLayerMenuOpenChange?.(isMobile && layerMenuOpen)');
    expect(mapModeSource).toContain("if (event.key !== 'Escape') return;");
  });
});

describe('P0-3 & P0-4 · Web gating, AMap hints, CORS notice, dark OpenFreeMap, and download entry', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gates Android-only app icon and haptics settings off on Web', () => {
    expect(supportsAppIconSwitch()).toBe(false);
    expect(glassHaptics.isSupported()).toBe(false);

    const html = renderToStaticMarkup(
      createElement(SettingsModal, {
        mapConfig: null,
        onRestored: async () => {},
        onGeoJsonImported: async () => {},
        onReplayOnboarding: () => {},
        onLogout: async () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('液态玻璃');
    expect(html).toContain('外观');
    expect(html).not.toContain('应用图标');
    expect(html).not.toContain('触感反馈');
  });

  it('marks desktop Map Mode popover AMap layers and includes clickable key guide CTA when AMap is inactive', () => {
    const stageSource = readFileSync(new URL('../src/components/MapCanvas/MapStage.tsx', import.meta.url), 'utf8');
    expect(stageSource).toContain("{useLiveAmap ? '实时路况' : '路况 · 高德'}");
    expect(stageSource).toContain("{useLiveAmap ? '卫星影像' : '卫星 · 高德'}");
    expect(stageSource).toContain('配置高德 Key（支持卫星与路况）');
    expect(stageSource).toContain('onOpenKeyGuide()');
  });

  it('surfaces upfront Web CORS notice and Android download link inside CitywalkPlannerSheet', () => {
    const html = renderToStaticMarkup(
      createElement(CitywalkPlannerSheet, {
        open: true,
        isMobile: false,
        places: [],
        initialMode: 'walking',
        origin: null,
        onApplyPlan: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('受浏览器安全限制');
    expect(html).toContain('离线排程');
    expect(html).toContain('Android 客户端');
    expect(html).toContain('/download/');
    expect(html).toContain('自托管后端');
  });

  it('enhances dark OpenFreeMap canvas contrast without affecting light mode or attribution', () => {
    const openMapSource = readFileSync(
      new URL('../src/components/MapCanvas/OpenMapView.tsx', import.meta.url),
      'utf8',
    );
    const mobileCss = readFileSync(
      new URL('../src/styles/mobile-cocodot.css', import.meta.url),
      'utf8',
    );
    expect(openMapSource).toContain("const isDarkOpenStyle = theme === 'yoru' && !droneHudActive;");
    expect(openMapSource).toContain("data-openmap-dark={isDarkOpenStyle ? 'true' : undefined}");
    expect(mobileCss).toContain(".open-map-host[data-openmap-dark='true'] .maplibregl-canvas");
  });

  it('renders tasteful desktop Web-only Android download shortcut in FloatingControls', () => {
    const desktopHtml = renderToStaticMarkup(
      createElement(FloatingControls, {
        isMobile: false,
        searchText: '',
        onSearchChange: () => {},
        places: [],
        loadingPlaces: false,
        activeFilterCount: 0,
        filterOpen: false,
        onToggleFilter: () => {},
        onOpenAdd: () => {},
        basketCount: 0,
        basketOpen: false,
        onToggleBasket: () => {},
        onOpenSettings: () => {},
        onSelectPlace: () => {},
        rightInsetPx: 0,
      }),
    );

    expect(desktopHtml).toContain('下载 Android 版');
    expect(desktopHtml).toContain('/download/');

    const mobileHtml = renderToStaticMarkup(
      createElement(FloatingControls, {
        isMobile: true,
        searchText: '',
        onSearchChange: () => {},
        places: [],
        loadingPlaces: false,
        activeFilterCount: 0,
        filterOpen: false,
        onToggleFilter: () => {},
        onOpenAdd: () => {},
        basketCount: 0,
        basketOpen: false,
        onToggleBasket: () => {},
        onOpenSettings: () => {},
        onSelectPlace: () => {},
        rightInsetPx: 0,
      }),
    );

    expect(mobileHtml).not.toContain('下载 Android 版');
  });
});
