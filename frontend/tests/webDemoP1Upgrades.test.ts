// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceCollection, PlaceDetail, PlaceSummary, SavedRoute } from '../src/api/types';
import { FloatingControls } from '../src/components/FloatingControls';
import { LibraryPanel } from '../src/components/LibraryPanel';
import {
  mergeIntakeFieldsIntoForm,
  parseDesktopIntakeLocally,
  PlaceFormSheet,
} from '../src/components/PlaceFormSheet';
import { RoutePanel } from '../src/components/routes/RoutePanel';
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

function makePlaceSummary(index: number, overrides: Partial<PlaceSummary> = {}): PlaceSummary {
  return {
    id: `place-${index}`,
    name: `测试地点 ${index}`,
    coordinate: { lng: 106.57 + index * 0.001, lat: 29.55 + index * 0.001, coordinateSystem: 'WGS84' },
    amapCoordinate: { lng: 106.574 + index * 0.001, lat: 29.548 + index * 0.001, coordinateSystem: 'GCJ02' },
    address: `渝中区解放碑街道 ${index} 号`,
    category: '摄影点',
    tags: ['日落'],
    status: 'want_to_go',
    accessStatus: 'unknown',
    accessInfoDate: null,
    coverImageUrl: null,
    updatedAt: '2026-12-18T08:00:00Z',
    ...overrides,
  };
}

const SAMPLE_COLLECTIONS: PlaceCollection[] = [
  {
    id: 'col-1',
    name: '重庆江景机位',
    placeIds: ['place-1', 'place-2'],
    createdAt: '2026-12-17T08:00:00Z',
    updatedAt: '2026-12-18T08:00:00Z',
  },
];

const SAMPLE_SAVED_ROUTES: SavedRoute[] = [
  {
    id: 'route-1',
    name: '南岸废墟半日线',
    draft: {
      mode: 'transit',
      origin: { kind: 'pin', name: '解放碑', coordinate: { lng: 106.577, lat: 29.557, coordinateSystem: 'WGS84' } },
      stopIds: ['place-1', 'place-2', 'place-3'],
      endKind: 'last_stop',
      destination: null,
    },
    completedStopIds: ['place-1'],
    createdAt: '2026-12-17T08:00:00Z',
    updatedAt: '2026-12-18T08:00:00Z',
  },
];

describe('P1-1 · Desktop FloatingControls 地点库 pill & search dropdown footer', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders desktop 地点库 dew glass pill next to 筛选 and toggles active class', () => {
    const idleHtml = renderToStaticMarkup(
      createElement(FloatingControls, {
        isMobile: false,
        searchText: '',
        onSearchChange: () => {},
        places: [],
        loadingPlaces: false,
        activeFilterCount: 0,
        filterOpen: false,
        onToggleFilter: () => {},
        libraryOpen: false,
        onToggleLibrary: () => {},
        onOpenLibraryPlaces: () => {},
        onOpenAdd: () => {},
        basketCount: 0,
        basketOpen: false,
        onToggleBasket: () => {},
        onOpenSettings: () => {},
        onSelectPlace: () => {},
        rightInsetPx: 0,
      }),
    );

    expect(idleHtml).toContain('aria-label="地点库"');
    expect(idleHtml).toContain('地点库');
    expect(idleHtml).toContain('aria-expanded="false"');

    const activeHtml = renderToStaticMarkup(
      createElement(FloatingControls, {
        isMobile: false,
        searchText: '',
        onSearchChange: () => {},
        places: [],
        loadingPlaces: false,
        activeFilterCount: 0,
        filterOpen: false,
        onToggleFilter: () => {},
        libraryOpen: true,
        onToggleLibrary: () => {},
        onOpenLibraryPlaces: () => {},
        onOpenAdd: () => {},
        basketCount: 0,
        basketOpen: false,
        onToggleBasket: () => {},
        onOpenSettings: () => {},
        onSelectPlace: () => {},
        rightInsetPx: 0,
      }),
    );

    expect(activeHtml).toContain('ctrl-pill ya-glass-strong active');
    expect(activeHtml).toContain('aria-expanded="true"');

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
        libraryOpen: false,
        onToggleLibrary: () => {},
        onOpenAdd: () => {},
        basketCount: 0,
        basketOpen: false,
        onToggleBasket: () => {},
        onOpenSettings: () => {},
        onSelectPlace: () => {},
        rightInsetPx: 0,
      }),
    );

    expect(mobileHtml).not.toContain('aria-label="地点库"');
  });

  it('wires search dropdown footer action 查看全部 N 个地点 when places.length > 8', () => {
    const source = readFileSync(
      new URL('../src/components/FloatingControls.tsx', import.meta.url),
      'utf8',
    );
    expect(source).toContain('!isMobile && places.length > 8');
    expect(source).toContain('查看全部 {places.length} 个地点');
    expect(source).toContain('setSearchFocused(false)');
    expect(source).toContain('onOpenLibraryPlaces()');
  });
});

describe('P1-1 · Desktop LibraryPanel 3-tab segmented panel & Mobile isolation', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const samplePlaces = [
    makePlaceSummary(1, { name: '白象居高机位', category: '摄影点', status: 'want_to_go' }),
    makePlaceSummary(2, { name: '老钢铁厂遗址', category: '废墟', status: 'visited' }),
  ];

  it('renders 全部地点 tab with CategoryBadge, metadata, and +/✓ basket toggles', () => {
    const html = renderToStaticMarkup(
      createElement(LibraryPanel, {
        section: 'places',
        isMobile: false,
        pickingOnMap: false,
        places: samplePlaces,
        basketIds: new Set(['place-1']),
        savedRoutes: SAMPLE_SAVED_ROUTES,
        collections: SAMPLE_COLLECTIONS,
        onSectionChange: () => {},
        onCollectionsChange: () => {},
        onBrowseCollection: () => {},
        onSelectPlace: () => {},
        onToggleBasket: () => {},
        onOpenAddPlace: () => {},
        onOpenSavedRoute: () => {},
        onStartNewRoute: () => {},
        onPickOnMap: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('地点库');
    expect(html).toContain('全部地点');
    expect(html).toContain('合集与出发点');
    expect(html).toContain('保存的路线');
    expect(html).toContain('白象居高机位');
    expect(html).toContain('老钢铁厂遗址');
    expect(html).toContain('摄影点 · 想去');
    expect(html).toContain('废墟 · 去过');
    expect(html).toContain('将「白象居高机位」移出待规划');
    expect(html).toContain('将「老钢铁厂遗址」加入待规划');
  });

  it('renders 合集与出发点 tab reusing CollectionsSection and DeparturePointsSection', () => {
    const html = renderToStaticMarkup(
      createElement(LibraryPanel, {
        section: 'collections',
        isMobile: false,
        pickingOnMap: false,
        places: samplePlaces,
        savedRoutes: SAMPLE_SAVED_ROUTES,
        collections: SAMPLE_COLLECTIONS,
        onSectionChange: () => {},
        onCollectionsChange: () => {},
        onBrowseCollection: () => {},
        onPickOnMap: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('地点合集 (1)');
    expect(html).toContain('重庆江景机位');
    expect(html).toContain('常用出发点');
  });

  it('renders 保存的路线 tab with saved route summary and 新建路线 CTA', () => {
    const html = renderToStaticMarkup(
      createElement(LibraryPanel, {
        section: 'routes',
        isMobile: false,
        pickingOnMap: false,
        places: [makePlaceSummary(1), makePlaceSummary(2), makePlaceSummary(3)],
        savedRoutes: SAMPLE_SAVED_ROUTES,
        collections: SAMPLE_COLLECTIONS,
        onSectionChange: () => {},
        onCollectionsChange: () => {},
        onBrowseCollection: () => {},
        onOpenSavedRoute: () => {},
        onStartNewRoute: () => {},
        onPickOnMap: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('保存的路线 (1)');
    expect(html).toContain('南岸废墟半日线');
    expect(html).toContain('公交 / 地铁 · 3 站 · 已打卡 1');
    expect(html).toContain('新建路线');
  });

  it('keeps Mobile LibraryPanel layout intact without desktop segmented tabs', () => {
    const mobileHtml = renderToStaticMarkup(
      createElement(LibraryPanel, {
        section: 'collections',
        isMobile: true,
        pickingOnMap: false,
        places: samplePlaces,
        savedRoutes: SAMPLE_SAVED_ROUTES,
        collections: SAMPLE_COLLECTIONS,
        onSectionChange: () => {},
        onCollectionsChange: () => {},
        onBrowseCollection: () => {},
        onPickOnMap: () => {},
        onClose: () => {},
      }),
    );

    expect(mobileHtml).toContain('am-sheet-full am-library-sheet');
    expect(mobileHtml).toContain('地点合集');
    expect(mobileHtml).not.toContain('am-library-desktop-tabs');
  });
});

describe('P1-2 · Desktop RoutePanel saved-route transition and footer actions', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders 新建路线 footer button in desktop saved view and reflects basket count', () => {
    const html = renderToStaticMarkup(
      createElement(RoutePanel, {
        isMobile: false,
        collections: SAMPLE_COLLECTIONS,
        basket: { items: [makePlaceSummary(1), makePlaceSummary(2)], count: 2 },
        initialView: 'saved',
        pickingOnMap: false,
        onPickOnMap: () => {},
        onRoutePreviewChange: () => {},
        onFocusCoordinate: () => {},
        onFitCoordinates: () => {},
        exportOpen: false,
        onOpenExport: () => {},
        onCloseExport: () => {},
        onExportSavedRoute: async () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('am-route-desktop-footer');
    expect(html).toContain('新建路线（含 2 站）');
  });

  it('shows trip loading transition, desktop back button, scrollRef binding, and 编辑路线/存成合集 footer actions', () => {
    const loadingTripHtml = renderToStaticMarkup(
      createElement(RoutePanel, {
        isMobile: false,
        collections: SAMPLE_COLLECTIONS,
        basket: { items: [], count: 0 },
        initialView: 'saved',
        initialRouteId: 'route-1',
        pickingOnMap: false,
        onPickOnMap: () => {},
        onRoutePreviewChange: () => {},
        onFocusCoordinate: () => {},
        onFitCoordinates: () => {},
        exportOpen: false,
        onOpenExport: () => {},
        onCloseExport: () => {},
        onExportSavedRoute: async () => {},
        onClose: () => {},
      }),
    );

    expect(loadingTripHtml).toContain('正在加载路线行程…');
    expect(loadingTripHtml).toContain('aria-label="返回保存的路线"');

    const source = readFileSync(
      new URL('../src/components/routes/RoutePanel.tsx', import.meta.url),
      'utf8',
    );
    expect(source).toContain('className="basket-scroll am-route-desktop-scroll" ref={scrollRef}');
    expect(source).toContain('if (scrollRef.current) scrollRef.current.scrollTop = 0;');
    expect(source).toContain('<span>编辑路线</span>');
    expect(source).toContain('<span>存成合集</span>');
    expect(source).toContain("<span>{basket.count > 0 ? `新建路线（含 ${basket.count} 站）` : '新建路线'}</span>");
  });
});

describe('P1-3 · Desktop PlaceFormSheet quick link/share intake & strict privacy boundary', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs pure-local extraction with zero network fetch and detects URL for explicit 联网识别', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const sample =
      '【重庆废弃发电厂机位】29.5572, 106.5771 傍晚光线绝美 #日落 #废墟 https://www.xiaohongshu.com/explore/abc123 复制打开小红书';
    const local = parseDesktopIntakeLocally(sample);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(local).not.toBeNull();
    expect(local?.hasUrl).toBe(true);
    expect(local?.parsed.suggestedName).toBe('重庆废弃发电厂机位');
    expect(local?.parsed.suggestedCategory).toBe('废墟');
    expect(local?.parsed.suggestedTags).toEqual(['日落', '废墟']);
    expect(local?.parsed.url).toBe('https://www.xiaohongshu.com/explore/abc123');
    expect(local?.coordinate).not.toBeNull();
    expect(local?.coordinate?.coordinateSystem).toBe('WGS84');
  });

  it('merges parsed intake fields without clobbering user-filled form fields', () => {
    const merged = mergeIntakeFieldsIntoForm(
      {
        name: '用户自己起的名字',
        address: '',
        coordinate: null,
        category: '',
        tags: ['夜景'],
        note: '用户已有备注',
        links: [{ url: 'https://example.com/existing', title: '已有链接' }],
      },
      {
        name: '解析出的名字',
        address: '渝中区某街道 88 号',
        coordinate: { lng: 106.5771, lat: 29.5572, coordinateSystem: 'WGS84' },
        category: '摄影点',
        tags: ['夜景', '日落'],
        note: '解析出的备注',
        linkUrl: 'https://www.xiaohongshu.com/explore/abc123',
        linkTitle: '小红书笔记',
      },
    );

    // Preserved user inputs
    expect(merged.next.name).toBe('用户自己起的名字');
    expect(merged.next.note).toBe('用户已有备注');
    // Filled empty fields & additively merged tags/links
    expect(merged.next.address).toBe('渝中区某街道 88 号');
    expect(merged.next.category).toBe('摄影点');
    expect(merged.next.coordinate).toEqual({
      lng: 106.5771,
      lat: 29.5572,
      coordinateSystem: 'WGS84',
    });
    expect(merged.next.tags).toEqual(['夜景', '日落']);
    expect(merged.next.links).toHaveLength(2);
    expect(merged.filledLabels).toEqual(['地址', '坐标', '类型', '标签', '链接']);
  });

  it('renders desktop quick-intake strip only in create desktop mode and gates 联网识别 behind explicit button', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const desktopCreateHtml = renderToStaticMarkup(
      createElement(PlaceFormSheet, {
        mode: 'create',
        editingPlace: null,
        isMobile: false,
        mapConfig: null,
        availableCategories: [],
        pickedCoordinate: null,
        initialPrefill: {
          sourceRawText: '【旧厂房】 https://www.xiaohongshu.com/explore/xyz999',
          highlightOnlineParse: true,
        },
        pickMode: false,
        onStartPickMode: () => {},
        onStopPickMode: () => {},
        onPreviewPoiCoord: () => {},
        onInspectExistingPlace: () => {},
        onDeletePlace: async () => {},
        onSaved: () => {},
        onClose: () => {},
      }),
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(desktopCreateHtml).toContain('粘贴链接 / 分享文案');
    expect(desktopCreateHtml).toContain('仅本地提取，联网需手动点击');
    expect(desktopCreateHtml).toContain('填入表单');
    expect(desktopCreateHtml).toContain('联网识别');

    const noUrlHtml = renderToStaticMarkup(
      createElement(PlaceFormSheet, {
        mode: 'create',
        editingPlace: null,
        isMobile: false,
        mapConfig: null,
        availableCategories: [],
        pickedCoordinate: null,
        initialPrefill: {
          sourceRawText: '【纯文字分享没有链接】#日落',
        },
        pickMode: false,
        onStartPickMode: () => {},
        onStopPickMode: () => {},
        onPreviewPoiCoord: () => {},
        onInspectExistingPlace: () => {},
        onDeletePlace: async () => {},
        onSaved: () => {},
        onClose: () => {},
      }),
    );

    expect(noUrlHtml).toContain('填入表单');
    expect(noUrlHtml).not.toContain('>联网识别<');

    const mobileCreateHtml = renderToStaticMarkup(
      createElement(PlaceFormSheet, {
        mode: 'create',
        editingPlace: null,
        isMobile: true,
        mapConfig: null,
        availableCategories: [],
        pickedCoordinate: null,
        pickMode: false,
        onStartPickMode: () => {},
        onStopPickMode: () => {},
        onPreviewPoiCoord: () => {},
        onInspectExistingPlace: () => {},
        onDeletePlace: async () => {},
        onSaved: () => {},
        onClose: () => {},
      }),
    );
    expect(mobileCreateHtml).not.toContain('v13-desktop-intake');

    const editingPlace: PlaceDetail = {
      ...makePlaceSummary(1),
      province: '重庆市',
      city: '重庆市',
      district: '渝中区',
      adcode: '500103',
      additionalCategories: [],
      note: null,
      transportNote: null,
      links: [],
      images: [],
      createdAt: '2026-12-17T08:00:00Z',
    };
    const desktopEditHtml = renderToStaticMarkup(
      createElement(PlaceFormSheet, {
        mode: 'edit',
        editingPlace,
        isMobile: false,
        mapConfig: null,
        availableCategories: [],
        pickedCoordinate: null,
        pickMode: false,
        onStartPickMode: () => {},
        onStopPickMode: () => {},
        onPreviewPoiCoord: () => {},
        onInspectExistingPlace: () => {},
        onDeletePlace: async () => {},
        onSaved: () => {},
        onClose: () => {},
      }),
    );
    expect(desktopEditHtml).not.toContain('v13-desktop-intake');
  });
});

describe('P2 · Web Demo vendor manualChunks & lazy modal code-splitting', () => {
  it('configures vendor manualChunks in vite.config.ts and lazy-loads heavy sheets in App.tsx', () => {
    const viteConfig = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
    expect(viteConfig).toContain('manualChunks');
    expect(viteConfig).toContain('vendor-maplibre');
    expect(viteConfig).toContain('vendor-jszip');
    expect(viteConfig).toContain('vendor-motion');
    expect(viteConfig).toContain('vendor-icons');
    expect(viteConfig).toContain('vendor-react');

    const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    expect(appSource).toContain("import('./components/SettingsModal')");
    expect(appSource).toContain("import('./components/GuideBatchImportSheet')");
    expect(appSource).toContain("import('./components/routes/RouteExportSheet')");
    expect(appSource).toContain("import('./components/LocationShareSheet')");
    expect(appSource).toContain("import('./components/FeedbackSheet')");
    expect(appSource).toContain("import('./components/AmapKeyGuideModal')");
    expect(appSource).toContain("import('./components/ImageLightbox')");
    expect(appSource).toContain("import('./components/LibraryPanel')");
    // Critical initial path stays eager
    expect(appSource).toContain("import { MapStage } from './components/MapCanvas/MapStage';");
    expect(appSource).toContain("import { FloatingControls } from './components/FloatingControls';");
    expect(appSource).toContain("import { OnboardingTour } from './components/OnboardingTour';");
  });
});
