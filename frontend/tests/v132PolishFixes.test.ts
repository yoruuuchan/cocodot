// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceCollection, PlaceSummary } from '../src/api/types';
import { LibraryPanel } from '../src/components/LibraryPanel';
import { MobileHomeSheet } from '../src/components/mobile/MobileHomeSheet';
import { localExtractAndParseLink } from '../src/local/localStore';
import { ONBOARDING_STEPS } from '../src/utils/onboarding';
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

const SAMPLE_COLLECTION: PlaceCollection = {
  id: 'col-cq',
  name: '示例 · 重庆',
  placeIds: ['p-1', 'p-2', 'p-3'],
  createdAt: '2026-12-17T08:00:00Z',
  updatedAt: '2026-12-18T08:00:00Z',
};

const SAMPLE_PLACE: PlaceSummary = {
  id: 'p-1',
  name: '鹅岭老厂房观景台',
  coordinate: { lng: 106.537, lat: 29.552, coordinateSystem: 'WGS84' },
  amapCoordinate: { lng: 106.541, lat: 29.549, coordinateSystem: 'GCJ02' },
  address: '渝中区鹅岭正街 1 号',
  category: '工业遗址',
  tags: ['工业遗址'],
  status: 'want_to_go',
  accessStatus: 'unknown',
  accessInfoDate: null,
  coverImageUrl: null,
  updatedAt: '2026-12-18T08:00:00Z',
};

describe('v1.3.2 polish #1 · two-row CollectionsSection layout prevents 390px title truncation', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('places collection title and count on top row and action pills on a dedicated bottom bar', () => {
    const html = renderToStaticMarkup(
      createElement(LibraryPanel, {
        section: 'collections',
        isMobile: true,
        pickingOnMap: false,
        places: [SAMPLE_PLACE],
        collections: [SAMPLE_COLLECTION],
        onSectionChange: () => {},
        onCollectionsChange: () => {},
        onBrowseCollection: () => {},
        onPlanCollection: () => {},
        onAddCollectionToBasket: async () => {},
        onPickOnMap: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('am-list-row-wrap am-collection-row');
    expect(html).toContain('am-collection-actions-bar');
    expect(html).toContain('am-collection-primary-actions');
    expect(html).toContain('am-collection-secondary-actions');
    expect(html).toContain('示例 · 重庆');
    expect(html).toContain('3 个地点');
    expect(html).toContain('用合集「示例 · 重庆」规划路线');
    expect(html).toContain('把合集「示例 · 重庆」全部加入待规划');
    expect(html).toContain('编辑合集「示例 · 重庆」');
    expect(html).toContain('删除合集「示例 · 重庆」');
  });
});

describe('v1.3.2 polish #2 · localExtractAndParseLink strips #tag tokens from title', () => {
  it('extracts #tag into suggestedTags and strips it cleanly from title and suggestedName', () => {
    const result = localExtractAndParseLink(
      '鹅岭老厂房观景台 #工业遗址 https://example.com/spot',
    );
    expect(result.url).toBe('https://example.com/spot');
    expect(result.suggestedTags).toEqual(['工业遗址']);
    expect(result.title).toBe('鹅岭老厂房观景台');
    expect(result.suggestedName).toBe('鹅岭老厂房观景台');
  });

  it('collapses whitespace and trims surrounding separator punctuation after removing multiple tags', () => {
    const result = localExtractAndParseLink(
      '#日落 - 鹅岭老厂房观景台 · #工业遗址 #高机位 https://example.com/a',
    );
    expect(result.suggestedTags).toEqual(['日落', '工业遗址', '高机位']);
    expect(result.title).toBe('鹅岭老厂房观景台');
    expect(result.suggestedName).toBe('鹅岭老厂房观景台');
  });

  it('strips hashtags inside bracketed titles as well', () => {
    const result = localExtractAndParseLink(
      '【老厂房观景台 #工业遗址】顺路推荐 https://example.com/b',
    );
    expect(result.suggestedTags).toEqual(['工业遗址']);
    expect(result.title).toBe('老厂房观景台');
    expect(result.suggestedName).toBe('老厂房观景台');
  });

  it('falls back to the unstripped title only when stripping hashtags would yield an empty string', () => {
    const result = localExtractAndParseLink(
      '#工业遗址 #废墟 https://example.com/only-tags',
    );
    expect(result.suggestedTags).toEqual(['工业遗址', '废墟']);
    expect(result.title).toBe('#工业遗址 #废墟');
    expect(result.suggestedName).toBe('#工业遗址 #废墟');
  });
});

describe('v1.3.2 polish #3 · onboarding steps and README match v1.3.1+ features', () => {
  it('keeps the 4 anchors intact and reflects current basemap, batch-split, library and Citywalk features', () => {
    expect(ONBOARDING_STEPS.map((step) => step.anchor)).toEqual([
      'map-controls',
      'add-place',
      'search-home',
      'settings',
    ]);

    const [step1, step2, step3, step4] = ONBOARDING_STEPS;
    expect(step1.description).toContain('开源矢量底图');
    expect(step1.description).toContain('光影罗盘');
    expect(step1.description).toContain('飞行空域');
    expect(step1.description).toContain('高德 Key');

    expect(step2.description).toContain('粘贴链接');
    expect(step2.description).toContain('地图选点');
    expect(step2.description).toContain('照片识位');
    expect(step2.description).toContain('整篇攻略批量拆店');
    expect(step2.description).not.toContain('手机端也能粘贴');

    expect(step3.description).toContain('地点库');
    expect(step3.description).toContain('待规划');
    expect(step3.description).toContain('Citywalk 灵感排程');
    expect(step3.mobileDescription).toContain('上滑抽屉');
    expect(step3.mobileDescription).toContain('Citywalk 灵感排程');

    expect(step4.description).toContain('高德 Key');
    expect(step4.description).toContain('ZIP 备份');
  });

  it('documents four-step spotlight onboarding accurately in both README files', () => {
    const readmeZh = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
    const readmeEn = readFileSync(new URL('../../README.en.md', import.meta.url), 'utf8');

    expect(readmeZh).toContain('四步交互式聚光新手导览');
    expect(readmeZh).not.toContain('五步交互式聚光新手导览');
    expect(readmeEn).toContain('four-step spotlight tour');
    expect(readmeEn).not.toContain('5-step spotlight tour');
  });
});

describe('v1.3.2 polish #4 · 3D 俯瞰取景 entry wired across App, MapStage and MapModeSheet', () => {
  it('exposes 3D 俯瞰取景 in both mobile MapModeSheet and desktop map-layer-popover while keeping version-tap trigger', () => {
    const mapModeSource = readFileSync(
      new URL('../src/components/MapCanvas/MapModeSheet.tsx', import.meta.url),
      'utf8',
    );
    const mapStageSource = readFileSync(
      new URL('../src/components/MapCanvas/MapStage.tsx', import.meta.url),
      'utf8',
    );
    const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const homeSource = readFileSync(
      new URL('../src/components/mobile/MobileHomeSheet.tsx', import.meta.url),
      'utf8',
    );

    expect(mapModeSource).toContain('3D 俯瞰取景');
    expect(mapModeSource).toContain('高空视角预演机位与纵深，随时可退出');
    expect(mapModeSource).toContain('onActivateDroneHud');

    expect(mapStageSource).toContain('3D 俯瞰取景');
    expect(mapStageSource).toContain('requestFpvGyroPermission()');
    expect(mapStageSource).toContain('onActivateDroneHud={onActivateDroneHud ? activateDroneHud : undefined}');

    expect(appSource).toContain('onActivateDroneHud={handleActivateDroneHud}');
    expect(homeSource).toContain('if (tracker.count === 10)');
  });
});

describe('v1.3.2 polish #5 · Android / local empty-library cold-start 3-action home card', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderHome(places: PlaceSummary[]) {
    return renderToStaticMarkup(
      createElement(MobileHomeSheet, {
        snap: 'half',
        onSnapChange: () => {},
        searchText: '',
        onSearchChange: () => {},
        places,
        placesLoaded: true,
        loadingPlaces: false,
        activeFilterCount: 0,
        onOpenFilter: () => {},
        onOpenSettings: () => {},
        onOpenAddSheet: () => {},
        onOpenBatchGuideImport: () => {},
        onImportDemo: async () => {},
        onOpenLibrary: () => {},
        onOpenRoutePlanner: () => {},
        onOpenSavedRoutes: () => {},
        onSelectPlace: () => {},
        basket: { items: [], count: 0 },
        basketIds: new Set<string>(),
        onToggleBasket: () => {},
        savedRoutes: [],
        collections: [],
        recentPlaces: [],
        onRemoveRecent: () => {},
        onClearRecentScope: () => {},
        onSharePlaceSummary: () => {},
        onDeletePlaces: async () => {},
        onDeleteSavedRoute: async () => {},
        onShareSavedRoute: async () => {},
        onShareMyLocationImage: async () => {},
        onCopyMyLocationName: async () => true,
        onOpenFeedback: () => {},
        onToast: () => {},
      }),
    );
  }

  it('renders the 3-action cold-start card when placesLoaded is true and places is empty', () => {
    const html = renderHome([]);
    expect(html).toContain('am-card v13-coldstart-card');
    expect(html).toContain('整篇攻略批量拆店');
    expect(html).toContain('粘贴探店攻略或行程清单，一次批量落图');
    expect(html).toContain('导入重庆示例库先逛逛');
    expect(html).toContain('体验 14 个示例点位、光影罗盘与路线规划');
    expect(html).toContain('添加第一个地点');
    expect(html).toContain('粘贴链接、相册照片识位或在地图落针');
  });

  it('hides the cold-start card as soon as the library has places', () => {
    const html = renderHome([SAMPLE_PLACE]);
    expect(html).not.toContain('v13-coldstart-card');
    expect(html).not.toContain('导入重庆示例库先逛逛');
  });

  it('wires onOpenBatchGuideImport from App.tsx into MobileHomeSheet', () => {
    const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    expect(appSource).toContain('onOpenBatchGuideImport={() => {');
    expect(appSource).toContain('setBatchImportOpen(true);');
  });
});

describe('v1.3.2 polish #6 · PWA manifest.webmanifest alignment', () => {
  it('provides concise Chinese description and aligns theme/background colors with akari #f2f2f7', () => {
    const raw = readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8');
    const manifest = JSON.parse(raw) as {
      id: string;
      name: string;
      short_name: string;
      description?: string;
      start_url: string;
      scope: string;
      display: string;
      background_color: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    expect(manifest.id).toBe('/');
    expect(manifest.name).toBe('CocoDot');
    expect(manifest.short_name).toBe('CocoDot');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color).toBe('#f2f2f7');
    expect(manifest.theme_color).toBe('#f2f2f7');
    expect(manifest.description).toBeTruthy();
    expect(manifest.description).toMatch(/[\u4e00-\u9fa5]/);
    expect(manifest.icons).toEqual([
      { src: '/icons/map-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/map-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ]);
  });
});
