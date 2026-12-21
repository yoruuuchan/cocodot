// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceDetail, PlaceSummary } from '../src/api/types';
import {
  SwipeablePlaceRow,
  classifySwipeGesture,
  computeSwipeOffset,
  computeSwipeTrayWidth,
  didCrossSwipeThreshold,
  resolveMutualExclusionOpenId,
  shouldOpenSwipe,
} from '../src/components/mobile/SwipeablePlaceRow';
import { MobileHomeSheet, type HomeSubview } from '../src/components/mobile/MobileHomeSheet';
import { PlaceDetailPanel } from '../src/components/PlaceDetailPanel';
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

const SAMPLE_DETAIL: PlaceDetail = {
  ...SAMPLE_PLACE,
  city: '重庆市',
  district: '渝中区',
  note: '傍晚蓝调很出片',
  transportNote: '地铁 1 号线鹅岭站 2A 口步行 8 分钟',
  links: [],
  images: [],
  createdAt: '2026-12-17T08:00:00Z',
};

function renderHomeSheet(options: {
  places?: PlaceSummary[];
  searchText?: string;
  initialSubview?: HomeSubview;
  recentPlaces?: Array<{
    id: string;
    placeId: string;
    name: string;
    subtitle: string;
    category: string | null;
    status: PlaceSummary['status'];
    timestamp: number;
  }>;
} = {}) {
  return renderToStaticMarkup(
    createElement(MobileHomeSheet, {
      snap: 'expanded',
      onSnapChange: () => {},
      searchText: options.searchText ?? '',
      onSearchChange: () => {},
      places: options.places ?? [SAMPLE_PLACE],
      placesLoaded: true,
      searchResults: options.searchText ? [] : undefined,
      loadingPlaces: false,
      activeFilterCount: 0,
      onOpenFilter: () => {},
      onOpenSettings: () => {},
      onOpenAddSheet: () => {},
      onOpenLibrary: () => {},
      onOpenRoutePlanner: () => {},
      onOpenSavedRoutes: () => {},
      onSelectPlace: () => {},
      basket: { items: [], count: 0 },
      basketIds: new Set<string>(),
      onToggleBasket: () => {},
      savedRoutes: [],
      collections: [],
      recentPlaces: options.recentPlaces ?? [],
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
      initialSubview: options.initialSubview ?? 'home',
    }),
  );
}

function renderMobileDetail(options: {
  place: PlaceDetail | null;
  loading?: boolean;
  inBasket?: boolean;
  isMobile?: boolean;
}) {
  return renderToStaticMarkup(
    createElement(PlaceDetailPanel, {
      place: options.place,
      loading: options.loading ?? false,
      nearby: [],
      loadingNearby: false,
      inBasket: options.inBasket ?? false,
      basketIds: new Set<string>(options.inBasket && options.place ? [options.place.id] : []),
      isMobile: options.isMobile ?? true,
      mobileSnap: 'half',
      onMobileSnapChange: () => {},
      onClose: () => {},
      onEdit: () => {},
      onRelocate: () => {},
      onToggleBasket: () => {},
      onSelectNearby: () => {},
      onQuickPatch: async () => {},
      onUploadImages: async () => {},
      onDeleteImage: async () => {},
      onDeletePlace: async () => {},
      onOpenLightbox: () => {},
      uploadingImages: false,
      uploadFeedback: null,
      onCopySuccess: () => {},
      userWgsCoord: { lng: 106.54, lat: 29.555 },
      onOpenRoutes: () => {},
    }),
  );
}

describe('Track C #1 · SwipeablePlaceRow gesture discrimination, damping, and mutual exclusion', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('strictly distinguishes horizontal left-swipe from vertical scroll and edge-back swipes', () => {
    expect(classifySwipeGesture(-4, 2, false)).toBe('pending');
    expect(classifySwipeGesture(3, 12, false)).toBe('vertical');
    expect(classifySwipeGesture(-12, 12, false)).toBe('vertical');
    expect(classifySwipeGesture(18, 2, false)).toBe('vertical');
    expect(classifySwipeGesture(-16, 4, false)).toBe('horizontal');
    expect(classifySwipeGesture(16, 4, true)).toBe('horizontal');
  });

  it('computes tray width, rubber-band damping, threshold haptics, and snap decisions', () => {
    const twoActionWidth = computeSwipeTrayWidth(2);
    const threeActionWidth = computeSwipeTrayWidth(3);
    expect(twoActionWidth).toBeGreaterThan(120);
    expect(threeActionWidth).toBeGreaterThan(twoActionWidth);

    expect(computeSwipeOffset(-60, twoActionWidth)).toBe(-60);
    const overPulled = computeSwipeOffset(-twoActionWidth - 80, twoActionWidth);
    expect(overPulled).toBeLessThan(-twoActionWidth);
    expect(overPulled).toBeGreaterThan(-twoActionWidth - 30);
    expect(computeSwipeOffset(40, twoActionWidth)).toBeLessThanOrEqual(10);

    expect(shouldOpenSwipe(-twoActionWidth * 0.5, 0, twoActionWidth)).toBe(true);
    expect(shouldOpenSwipe(-twoActionWidth * 0.2, 0, twoActionWidth)).toBe(false);
    expect(shouldOpenSwipe(-12, -0.5, twoActionWidth)).toBe(true);
    expect(shouldOpenSwipe(-twoActionWidth * 0.8, 0.5, twoActionWidth)).toBe(false);

    expect(didCrossSwipeThreshold(-twoActionWidth * 0.3, -twoActionWidth * 0.5, twoActionWidth)).toBe(true);
    expect(didCrossSwipeThreshold(-twoActionWidth * 0.5, -twoActionWidth * 0.3, twoActionWidth)).toBe(true);
    expect(didCrossSwipeThreshold(-10, -20, twoActionWidth)).toBe(false);
  });

  it('enforces list-wide mutual exclusion so at most one row stays open', () => {
    expect(resolveMutualExclusionOpenId(null, 'row-a', true)).toBe('row-a');
    expect(resolveMutualExclusionOpenId('row-a', 'row-b', true)).toBe('row-b');
    expect(resolveMutualExclusionOpenId('row-b', 'row-a', false)).toBe('row-b');
    expect(resolveMutualExclusionOpenId('row-b', 'row-b', false)).toBeNull();
  });

  it('renders accessible closed and open states via SSR without losing row content', () => {
    const actions = [
      { id: 'pin', label: '置顶', tone: 'orange' as const, icon: null, onAction: () => {} },
      { id: 'basket', label: '待规划', tone: 'blue' as const, icon: null, onAction: () => {} },
    ];
    const closedHtml = renderToStaticMarkup(
      createElement(
        SwipeablePlaceRow,
        {
          rowId: 'r-1',
          isOpen: false,
          onOpenChange: () => {},
          actions,
        },
        createElement('span', null, '示例地点'),
      ),
    );
    expect(closedHtml).toContain('data-swipe-row-id="r-1"');
    expect(closedHtml).toContain('data-swipe-open="false"');
    expect(closedHtml).toContain('aria-hidden="true"');
    expect(closedHtml).toContain('tabindex="-1"');
    expect(closedHtml).toContain('示例地点');

    const openHtml = renderToStaticMarkup(
      createElement(
        SwipeablePlaceRow,
        {
          rowId: 'r-1',
          isOpen: true,
          onOpenChange: () => {},
          actions,
        },
        createElement('span', null, '示例地点'),
      ),
    );
    expect(openHtml).toContain('v14-swipe-row is-open');
    expect(openHtml).toContain('aria-hidden="false"');
    expect(openHtml).toContain('tabindex="0"');
    expect(openHtml).toContain('tone-orange');
    expect(openHtml).toContain('tone-blue');
  });
});

describe('Track C #2 · MobileHomeSheet Apple Maps refinements', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps bottom share, feedback, and check-update pills alongside version 10-tap Easter egg and upgrades settings gear to dew glass circle', () => {
    const homeSrc = readFileSync(
      new URL('../src/components/mobile/MobileHomeSheet.tsx', import.meta.url),
      'utf8',
    );
    const html = renderHomeSheet();

    // Red-line preservation
    expect(homeSrc).toContain('OPAQUE_VIEWPORT_RATIO = 0.8');
    expect(homeSrc).toContain('className="am-sheet-surface"');
    expect(homeSrc).toContain('className="am-sheet-frost"');
    expect(homeSrc).toContain('className="am-sheet-fill"');

    // Bottom actions
    expect(html).toContain('共享我的位置');
    expect(html).toContain('am-split-pill-row');
    expect(html).toContain('报告问题');
    expect(html).toContain('检查更新');
    expect(html).toContain('am-version-btn');
    expect(html).toContain('GitHub');
    expect(homeSrc).toContain('if (tracker.count === 10)');

    // Unified dew glass settings circle with Lucide Settings icon
    expect(html).toContain('am-settings-gear-btn v14-settings-glass-btn');
    expect(html).toContain('data-tour="settings"');
    expect(html).toContain('data-glass-tier="dew"');
    expect(html).toContain('v14-settings-glass-surface');
    expect(homeSrc).not.toContain('<circle cx="12" cy="12" r="3.2" />');
  });

  it('wraps place rows with SwipeablePlaceRow while keeping the trailing more button intact', () => {
    const html = renderHomeSheet({
      recentPlaces: [
        {
          id: 'recent-p-1',
          placeId: 'p-1',
          name: SAMPLE_PLACE.name,
          subtitle: SAMPLE_PLACE.address,
          category: SAMPLE_PLACE.category,
          status: SAMPLE_PLACE.status,
          timestamp: Date.now(),
        },
      ],
    });
    expect(html).toContain('v14-swipe-row');
    expect(html).toContain('tone-orange');
    expect(html).toContain('tone-blue');
    expect(html).toContain('tone-red');
    expect(html).toContain('am-row-more-btn');
  });

  it('renders large collapsible titles and Apple ContentUnavailableView empty states across subviews and search', () => {
    const pinnedHtml = renderHomeSheet({ places: [SAMPLE_PLACE], initialSubview: 'places-pinned' });
    expect(pinnedHtml).toContain('v14-has-large-title');
    expect(pinnedHtml).toContain('v14-subview-large-title-text');
    expect(pinnedHtml).toContain('v14-empty-state');
    expect(pinnedHtml).toContain('还没有置顶地点');
    expect(pinnedHtml).toContain('添加置顶');
    expect(pinnedHtml).not.toContain('<p>还没有置顶地点。</p>');

    const savedHtml = renderHomeSheet({ places: [], initialSubview: 'places-saved' });
    expect(savedHtml).toContain('v14-empty-state');
    expect(savedHtml).toContain('暂无已存地点');
    expect(savedHtml).toContain('添加地点');
    expect(savedHtml).not.toContain('<p>暂无已存地点。</p>');

    const recentsHtml = renderHomeSheet({ places: [], initialSubview: 'recents' });
    expect(recentsHtml).toContain('v14-empty-state');
    expect(recentsHtml).toContain('还没有最近查看记录');

    const routesHtml = renderHomeSheet({ places: [], initialSubview: 'routes' });
    expect(routesHtml).toContain('v14-empty-state');
    expect(routesHtml).toContain('还没有保存的路线');
    expect(routesHtml).toContain('新建路线');

    const searchHtml = renderHomeSheet({ places: [SAMPLE_PLACE], searchText: '不存在关键词' });
    expect(searchHtml).toContain('v14-empty-state');
    expect(searchHtml).toContain('没有匹配的收藏地点');
    expect(searchHtml).toContain('清空搜索');
  });
});

describe('Track C #3 · PlaceDetailPanel fixed 3-button action bar and shimmer skeleton', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps a fixed 3-button action bar with no 4th remove button when inBasket toggles', () => {
    const detailSrc = readFileSync(
      new URL('../src/components/PlaceDetailPanel.tsx', import.meta.url),
      'utf8',
    );
    expect(detailSrc).toContain('DETAIL_OPAQUE_VIEWPORT_RATIO = 0.8');
    expect(detailSrc).toContain('className="am-sheet-surface"');
    expect(detailSrc).toContain('className="am-sheet-frost"');
    expect(detailSrc).toContain('className="am-sheet-fill"');
    expect(detailSrc).toContain('去规划路线');
    expect(detailSrc).toContain('移出待规划');
    expect(detailSrc).not.toContain('am-place-route-remove');

    const notInBasketHtml = renderMobileDetail({ place: SAMPLE_DETAIL, inBasket: false });
    expect(notInBasketHtml).toContain('am-detail-primary-cta');
    expect(notInBasketHtml).toContain('v14-basket-menu-wrap');
    expect(notInBasketHtml).toContain('加入待规划');
    expect(notInBasketHtml).toContain('am-place-pin-btn');
    expect(notInBasketHtml).not.toContain('am-place-route-remove');

    const inBasketHtml = renderMobileDetail({ place: SAMPLE_DETAIL, inBasket: true });
    expect(inBasketHtml).toContain('am-detail-primary-cta');
    expect(inBasketHtml).toContain('v14-basket-menu-wrap');
    expect(inBasketHtml).toContain('已在待规划');
    expect(inBasketHtml).toContain('aria-haspopup="menu"');
    expect(inBasketHtml).toContain('am-place-pin-btn');
    expect(inBasketHtml).not.toContain('am-place-route-remove');
  });

  it('renders the 1:1 Apple shimmer skeleton while loading place details', () => {
    const mobileLoadingHtml = renderMobileDetail({ place: null, loading: true, isMobile: true });
    expect(mobileLoadingHtml).toContain('v14-detail-skeleton');
    expect(mobileLoadingHtml).toContain('v14-skel-hero');
    expect(mobileLoadingHtml).toContain('v14-skel-pills');
    expect(mobileLoadingHtml).toContain('v14-skel-actions');
    expect(mobileLoadingHtml).toContain('v14-skel-photos');
    expect(mobileLoadingHtml).toContain('v14-skel-card');
    expect(mobileLoadingHtml).not.toContain('detail-loading');

    const desktopLoadingHtml = renderMobileDetail({ place: null, loading: true, isMobile: false });
    expect(desktopLoadingHtml).toContain('v14-detail-skeleton is-desktop');
    expect(desktopLoadingHtml).toContain('v14-skel-card');
  });

  it('covers yoru, glass-off, reduced transparency, and reduced motion in v14-apple-home-detail.css', () => {
    const css = readFileSync(
      new URL('../src/styles/v14-apple-home-detail.css', import.meta.url),
      'utf8',
    );
    expect(css).toContain("[data-theme='yoru']");
    expect(css).toContain("[data-glass-enabled='false']");
    expect(css).toContain("[data-glass-motion='true']");
    expect(css).toContain('prefers-reduced-transparency: reduce');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain('v14-skel-quiet-pulse');
  });
});
