// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_APP_PREFERENCES,
  loadAppPreferences,
  saveAppPreferences,
} from '../src/utils/appPreferences';
import {
  checkForAppUpdate,
  clearUpdatePromptSuppression,
  compareSemver,
  ignoreUpdateVersion,
  isAllowedApkDownloadUrl,
  isNewerRelease,
  parseGitHubRelease,
  parseReleaseManifest,
  shouldShowAutoUpdatePrompt,
  snoozeUpdateVersion,
} from '../src/utils/appUpdater';
import { AIRSPACE_DISCLAIMER } from '../src/local/overlaySources';
import {
  LocalLayerControls,
  OverseasLayerControls,
  resolveAirspaceDisclosureExpanded,
  TileLayerControls,
} from '../src/components/MapCanvas/AirspaceLayerControls';
import { offsetGcjCenterForInsets } from '../src/components/MapCanvas/AmapView';
import { SettingsModal } from '../src/components/SettingsModal';
import { installMemoryLocalStorage } from './testHelpers';

const PREFS_KEY = 'urbex-app-preferences-v1';

describe('Task 1: continuous fixed-radius sheet frost and unified 0.80 opacity curve', () => {
  it('keeps fixed-radius .am-sheet-frost active during drag motion and places .am-sheet-fill above frost across all 4 sheets', () => {
    const mobileCss = readFileSync(new URL('../src/styles/mobile-cocodot.css', import.meta.url), 'utf8');
    const toolsCss = readFileSync(new URL('../src/styles/v13-map-tools.css', import.meta.url), 'utf8');
    const engineSrc = readFileSync(new URL('../src/components/liquid-glass/engine.ts', import.meta.url), 'utf8');

    expect(mobileCss).not.toMatch(/\[data-glass-motion='true'\][\s\S]{0,220}background:\s*var\(--am-sheet-solid\)/);
    expect(toolsCss).not.toMatch(/\[data-glass-motion='true'\][\s\S]{0,160}background:\s*var\(--am-sheet-solid\)/);
    expect(mobileCss).not.toContain("[data-glass-motion='true'] .am-home-sheet .am-sheet-frost");
    expect(mobileCss).not.toContain("[data-glass-motion='true'] .am-detail-sheet, .am-detail-sheet.is-moving");
    expect(toolsCss).not.toContain("[data-glass-motion='true'] .map-sun-sheet[data-snap] > .am-sheet-frost");
    expect(mobileCss).toContain(':not([data-glass-host]):not(.am-sheet-frost)');
    expect(toolsCss).not.toContain('--sun-blur');
    expect(engineSrc).toContain('.map-sun-sheet[data-moving="true"]');
    expect(engineSrc).toContain('.map-sun-top');

    const homeSrc = readFileSync(new URL('../src/components/mobile/MobileHomeSheet.tsx', import.meta.url), 'utf8');
    const detailSrc = readFileSync(new URL('../src/components/PlaceDetailPanel.tsx', import.meta.url), 'utf8');
    const routeSrc = readFileSync(new URL('../src/components/routes/RoutePanel.tsx', import.meta.url), 'utf8');
    const snapSrc = readFileSync(new URL('../src/components/mobile/useMobileSnapSheet.ts', import.meta.url), 'utf8');
    const sunSrc = readFileSync(new URL('../src/components/MapCanvas/SunCompassSheet.tsx', import.meta.url), 'utf8');

    expect(homeSrc).toContain('OPAQUE_VIEWPORT_RATIO = 0.8');
    expect(detailSrc).toContain('DETAIL_OPAQUE_VIEWPORT_RATIO = 0.8');
    expect(routeSrc).toContain('ROUTE_OPAQUE_VIEWPORT_RATIO = 0.8');
    expect(snapSrc).toContain('OPAQUE_VIEWPORT_RATIO = 0.8');

    for (const src of [detailSrc, routeSrc, sunSrc]) {
      expect(src).toContain('className="am-sheet-surface"');
      expect(src).toContain('className="am-sheet-frost"');
      expect(src).toContain('className="am-sheet-fill"');
    }

    // All 4 bottom sheets animate via GPU-composited translate3d + fixed max-height (no per-frame height reflow)
    expect(toolsCss).toContain('transform: translate3d(0, calc((var(--am-snap-max-height) - var(--am-snap-lift)) * 1px), 0)');
    expect(mobileCss).toContain('transform: translate3d(0, calc((var(--am-detail-max-height) - var(--am-detail-lift)) * 1px), 0)');
    expect(mobileCss).toContain('transform: translate3d(0, calc((var(--am-route-max-height) - var(--am-route-lift)) * 1px), 0)');
  });
});

describe('Task 2: unified app updater logic & download URL allowlist', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    clearUpdatePromptSuppression();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('compares semver and versionCode accurately', () => {
    expect(compareSemver('1.4.0', '1.3.2')).toBeGreaterThan(0);
    expect(compareSemver('v1.3.2', '1.3.2')).toBe(0);
    expect(compareSemver('1.3.2-beta.1', '1.3.2')).toBeLessThan(0);
    expect(isNewerRelease({ version: '1.3.3', versionCode: 7 }, { version: '1.3.2', versionCode: 6 })).toBe(true);
    expect(isNewerRelease({ version: '1.3.2', versionCode: 7 }, { version: '1.3.2', versionCode: 6 })).toBe(true);
    expect(isNewerRelease({ version: '1.3.2', versionCode: 6 }, { version: '1.3.2', versionCode: 6 })).toBe(false);
  });

  it('strictly allowlists official and GitHub release HTTPS APK URLs', () => {
    expect(
      isAllowedApkDownloadUrl('https://urbex.yoru-and-akari.dev/download/CocoDot-v1.3.3-android-gms.apk'),
    ).toBe(true);
    expect(
      isAllowedApkDownloadUrl(
        'https://github.com/yoruuuchan/cocodot/releases/download/v1.3.3/CocoDot-v1.3.3-android-foss.apk',
      ),
    ).toBe(true);
    expect(isAllowedApkDownloadUrl('http://urbex.yoru-and-akari.dev/download/a.apk')).toBe(false);
    expect(isAllowedApkDownloadUrl('https://evil.example.org/download/CocoDot.apk')).toBe(false);
    expect(isAllowedApkDownloadUrl('https://github.com/other/repo/releases/download/v1/a.apk')).toBe(false);
  });

  it('parses manifest by flavor and falls back to GitHub Releases when manifest lags or fails', async () => {
    const manifestDoc = {
      version: '1.3.3',
      versionCode: 7,
      tag: 'v1.3.3',
      summary: '修复抽屉透明度并支持应用内更新',
      variants: [
        {
          id: 'gms',
          recommended: true,
          available: true,
          fileName: 'CocoDot-v1.3.3-android-gms.apk',
          sizeText: '约 14.0 MB',
          downloadUrl: 'https://urbex.yoru-and-akari.dev/download/CocoDot-v1.3.3-android-gms.apk',
          sha256: 'a'.repeat(64),
        },
        {
          id: 'foss',
          available: true,
          fileName: 'CocoDot-v1.3.3-android-foss.apk',
          sizeText: '约 13.8 MB',
          downloadUrl: 'https://urbex.yoru-and-akari.dev/download/CocoDot-v1.3.3-android-foss.apk',
          sha256: 'b'.repeat(64),
        },
      ],
    };

    const fossParsed = parseReleaseManifest(manifestDoc, 'foss');
    expect(fossParsed?.apkFileName).toBe('CocoDot-v1.3.3-android-foss.apk');
    expect(fossParsed?.sha256).toBe('b'.repeat(64));

    const manifestResult = await checkForAppUpdate({
      mode: 'auto',
      currentVersion: '1.3.2',
      currentVersionCode: 6,
      flavor: 'gms',
      fetcher: async (url) => {
        if (url.includes('release-manifest.json')) return { status: 200, data: manifestDoc };
        return { status: 500, data: null };
      },
    });
    expect(manifestResult.status).toBe('update-available');
    expect(manifestResult.release?.source).toBe('manifest');
    expect(manifestResult.release?.apkFileName).toBe('CocoDot-v1.3.3-android-gms.apk');

    const githubPayload = {
      tag_name: 'v1.4.0',
      html_url: 'https://github.com/yoruuuchan/cocodot/releases/tag/v1.4.0',
      body: '- 全新体验',
      assets: [
        {
          name: 'CocoDot-v1.4.0-android-foss.apk',
          size: 14_500_000,
          browser_download_url:
            'https://github.com/yoruuuchan/cocodot/releases/download/v1.4.0/CocoDot-v1.4.0-android-foss.apk',
        },
      ],
    };
    const ghParsed = parseGitHubRelease(githubPayload, 'foss');
    expect(ghParsed?.version).toBe('1.4.0');
    expect(ghParsed?.apkFileName).toBe('CocoDot-v1.4.0-android-foss.apk');

    const fallbackResult = await checkForAppUpdate({
      mode: 'manual',
      currentVersion: '1.3.2',
      currentVersionCode: 6,
      flavor: 'foss',
      fetcher: async (url) => {
        if (url.includes('release-manifest.json')) return { status: 503, data: null };
        return { status: 200, data: githubPayload };
      },
    });
    expect(fallbackResult.status).toBe('update-available');
    expect(fallbackResult.release?.source).toBe('github');
    expect(fallbackResult.release?.version).toBe('1.4.0');
  });

  it('trusts a valid official manifest when already up-to-date without calling GitHub Releases API', async () => {
    const upToDateManifest = {
      version: '1.3.2',
      versionCode: 6,
      tag: 'v1.3.2',
      summary: '当前版本',
      variants: [
        {
          id: 'gms',
          recommended: true,
          available: true,
          fileName: 'CocoDot-v1.3.2-android-gms.apk',
          downloadUrl: 'https://urbex.yoru-and-akari.dev/download/CocoDot-v1.3.2-android-gms.apk',
        },
      ],
    };
    const requestedUrls: string[] = [];
    const result = await checkForAppUpdate({
      mode: 'manual',
      currentVersion: '1.3.2',
      currentVersionCode: 6,
      flavor: 'gms',
      fetcher: async (url) => {
        requestedUrls.push(url);
        if (url.includes('release-manifest.json')) return { status: 200, data: upToDateManifest };
        throw new Error('GitHub should not be called when manifest succeeds for current flavor');
      },
    });
    expect(result.status).toBe('up-to-date');
    expect(requestedUrls).toHaveLength(1);
    expect(requestedUrls[0]).toContain('release-manifest.json');

    // Falls back to GitHub when manifest is missing the active flavor (e.g. foss)
    const fossUrls: string[] = [];
    const fossResult = await checkForAppUpdate({
      mode: 'manual',
      currentVersion: '1.3.2',
      currentVersionCode: 6,
      flavor: 'foss',
      fetcher: async (url) => {
        fossUrls.push(url);
        if (url.includes('release-manifest.json')) return { status: 200, data: upToDateManifest };
        return {
          status: 200,
          data: {
            tag_name: 'v1.3.3',
            assets: [
              {
                name: 'CocoDot-v1.3.3-android-foss.apk',
                browser_download_url:
                  'https://github.com/yoruuuchan/cocodot/releases/download/v1.3.3/CocoDot-v1.3.3-android-foss.apk',
              },
            ],
          },
        };
      },
    });
    expect(fossUrls).toHaveLength(2);
    expect(fossResult.status).toBe('update-available');
    expect(fossResult.release?.source).toBe('github');
  });

  it('persists snooze and ignore choices without suppressing newer versions', () => {
    const now = 1_700_000_000_000;
    expect(shouldShowAutoUpdatePrompt({ version: '1.3.3' }, now)).toBe(true);

    snoozeUpdateVersion('1.3.3', 24, now);
    expect(shouldShowAutoUpdatePrompt({ version: '1.3.3' }, now + 60_000)).toBe(false);
    expect(shouldShowAutoUpdatePrompt({ version: '1.3.3' }, now + 25 * 3600 * 1000)).toBe(true);
    expect(shouldShowAutoUpdatePrompt({ version: '1.3.4' }, now + 60_000)).toBe(true);

    ignoreUpdateVersion('1.3.3');
    expect(shouldShowAutoUpdatePrompt({ version: '1.3.3' }, now + 999 * 3600 * 1000)).toBe(false);
    expect(shouldShowAutoUpdatePrompt({ version: '1.3.4' }, now + 60_000)).toBe(true);
  });
});

describe('Task 3: autoLocateOnStart default & legacy migration', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it('defaults autoLocateOnStart and autoCheckUpdates to true', () => {
    expect(DEFAULT_APP_PREFERENCES.autoLocateOnStart).toBe(true);
    expect(DEFAULT_APP_PREFERENCES.autoCheckUpdates).toBe(true);
    expect(loadAppPreferences().autoLocateOnStart).toBe(true);
  });

  it('migrates legacy v1 preferences to autoLocateOnStart=true once and preserves explicit opt-out thereafter', () => {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        themeMode: 'yoru',
        glassEnabled: true,
        defaultRouteMode: 'walking',
        coordFormat: 'gcj02',
        navApp: 'amap',
        autoLocateOnStart: false,
      }),
    );

    const migrated = loadAppPreferences();
    expect(migrated.autoLocateOnStart).toBe(true);
    expect(migrated.themeMode).toBe('yoru');

    saveAppPreferences({ autoLocateOnStart: false });
    expect(loadAppPreferences().autoLocateOnStart).toBe(false);
  });

  it('offsets AMap center south for mobile bottom sheet and east for desktop right panel', () => {
    const [mobLng, mobLat] = offsetGcjCenterForInsets(106.5715, 29.5473, 15.5, {
      isMobile: true,
      rightInsetPx: 0,
      bottomInsetPx: 440,
    });
    expect(mobLng).toBeCloseTo(106.5715, 6);
    expect(mobLat).toBeLessThan(29.5473);

    const [deskLng, deskLat] = offsetGcjCenterForInsets(106.5715, 29.5473, 15.5, {
      isMobile: false,
      rightInsetPx: 404,
      bottomInsetPx: 0,
    });
    expect(deskLng).toBeGreaterThan(106.5715);
    expect(deskLat).toBeCloseTo(29.5473, 6);
  });
});

describe('Task 4: plain-language Airspace Reference sheet', () => {
  it('presents 2-segment domestic-first layout while preserving disclaimer and avoiding raw switches', () => {
    const sheetSrc = readFileSync(
      new URL('../src/components/MapCanvas/AirspaceReferenceSheet.tsx', import.meta.url),
      'utf8',
    );
    expect(sheetSrc).toContain('LiquidGlassSegmented');
    expect(sheetSrc).toContain("label: '国内核验'");
    expect(sheetSrc).toContain('更多图层');
    expect(sheetSrc).toContain('复制坐标');
    expect(sheetSrc).toContain('中国民航 UOM');
    expect(sheetSrc).toContain('大疆飞行安全地图');
    expect(sheetSrc).toContain('新手起飞前速览');
    expect(sheetSrc).toContain('AIRSPACE_DISCLAIMER');
    expect(AIRSPACE_DISCLAIMER).toContain('仅供辅助参考');

    const overlaysMock = {
      local: [],
      customTiles: [],
      openAip: undefined,
      storageStatus: 'ready' as const,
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
    };
    const localHtml = renderToStaticMarkup(
      createElement(LocalLayerControls, {
        overlays: overlaysMock,
        busy: false,
        run: async () => true,
      }),
    );
    const overseasCollapsedHtml = renderToStaticMarkup(
      createElement(OverseasLayerControls, {
        overlays: overlaysMock,
        busy: false,
        run: async () => true,
      }),
    );
    const overseasExpandedFranceHtml = renderToStaticMarkup(
      createElement(OverseasLayerControls, {
        overlays: overlaysMock,
        busy: false,
        run: async () => true,
        initialExpanded: true,
        initialCountry: 'FRA',
      }),
    );
    const customHtml = renderToStaticMarkup(
      createElement(TileLayerControls, {
        overlays: overlaysMock,
        busy: false,
        run: async () => true,
        initialExpanded: true,
      }),
    );

    expect(localHtml).toContain('KML');
    expect(localHtml).not.toContain('map-tool-switch');
    expect(overseasCollapsedHtml).toContain('aria-expanded="false"');
    expect(overseasExpandedFranceHtml).toContain('aria-expanded="true"');
    expect(overseasExpandedFranceHtml).toContain('data-open="true"');
    expect(overseasExpandedFranceHtml).toContain('lg-sw');
    expect(overseasExpandedFranceHtml).toContain('DGAC / SIA 法国航空信息服务');
    expect(overseasExpandedFranceHtml).not.toContain('map-tool-switch');
    expect(customHtml).toContain('自定义');
    expect(customHtml).not.toContain('map-tool-switch');

    // Controlled disclosure state stays open across country switches when activeOverseasCount === 0,
    // auto-opens on 0 -> 1 activation, and honours manual collapse when count stays 1 -> 1.
    expect(resolveAirspaceDisclosureExpanded(true, 0, 0)).toBe(true);
    expect(resolveAirspaceDisclosureExpanded(false, 1, 0)).toBe(true);
    expect(resolveAirspaceDisclosureExpanded(false, 1, 1)).toBe(false);

    const controlsSrc = readFileSync(
      new URL('../src/components/MapCanvas/AirspaceLayerControls.tsx', import.meta.url),
      'utf8',
    );
    expect(controlsSrc).not.toMatch(/<details\b[^>]*\bopen=/);
    expect(controlsSrc).toContain('aria-expanded={expanded}');
  });
});

describe('Task 6 & 7 polish: Sun ray dot CSS, Settings switches, and dead CSS cleanup', () => {
  it('defines .map-sun-ray-dot, removes dead .v12-about-list CSS, and eliminates native checkboxes in Settings Data page', () => {
    const toolsCss = readFileSync(new URL('../src/styles/v13-map-tools.css', import.meta.url), 'utf8');
    const settingsCss = readFileSync(new URL('../src/styles/v12-settings-share.css', import.meta.url), 'utf8');
    const settingsSrc = readFileSync(new URL('../src/components/SettingsModal.tsx', import.meta.url), 'utf8');

    expect(toolsCss).toContain('.map-sun-ray-dot');
    expect(settingsCss).not.toContain('.v12-about-list');
    expect(settingsSrc).not.toContain('type="checkbox"');
  });
});

describe('Task 7: Apple iOS Inset Grouped Settings IA & Advanced subpage', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it('moves coordinate format, AI assistant, and auto-update toggle out of root into Advanced subpage', () => {
    const rootHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        mapConfig: null,
        onRestored: async () => {},
        onGeoJsonImported: async () => {},
        onReplayOnboarding: () => {},
        onLogout: async () => {},
        onClose: () => {},
      }),
    );

    expect(rootHtml).toContain('外观与体验');
    expect(rootHtml).toContain('地图与出行');
    expect(rootHtml).toContain('数据与高级');
    expect(rootHtml).toContain('高级');
    expect(rootHtml).toContain('settings-ios-ico');
    expect(rootHtml).toContain('settings-group-card');
    expect(rootHtml).toContain('am-circle-close');
    expect(rootHtml).not.toContain('坐标格式');
    expect(rootHtml).not.toContain('AI 助手接口');

    const advancedHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        mapConfig: null,
        initialPage: 'advanced',
        onRestored: async () => {},
        onGeoJsonImported: async () => {},
        onReplayOnboarding: () => {},
        onLogout: async () => {},
        onClose: () => {},
      }),
    );

    expect(advancedHtml).toContain('坐标格式');
    expect(advancedHtml).toContain('国内地图默认用 GCJ-02');
    expect(advancedHtml).toContain('AI 助手接口');
    expect(advancedHtml).toContain('启动时自动检查更新');
    expect(advancedHtml).toContain('settings-back-btn');
  });
});
