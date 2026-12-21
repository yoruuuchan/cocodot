// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  type AnimationPlaybackControls,
} from 'motion/react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  FolderOpen,
  Image as ImageIcon,
  ListPlus,
  MapPin,
  MessageSquareWarning,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Route,
  Search,
  Settings,
  Share,
  SlidersHorizontal,
  SquarePlus,
  Trash2,
  X,
} from 'lucide-react';
import {
  APP_VERSION,
  GITHUB_REPO_URL,
  PLACE_STATUS_LABELS,
  type Basket,
  type PlaceCollection,
  type PlaceSummary,
  type SavedRoute,
} from '../../api/types';
import { isNativeApp } from '../../local/amapKeys';
import { applyRubberBand, GLASS_SPRING } from '../../utils/glassOptics';
import { fpvHaptics, glassHaptics } from '../../utils/glassHaptics';
import { openExternalUrl } from '../../utils/nativeBridge';
import { getRecentTimeBucket, type RecentPlaceEntry, type RecentTimeBucket } from '../../utils/recentSearches';
import { useUserProfile } from '../../utils/userProfile';
import { CategoryBadge } from '../CategoryBadge';
import { GlassConfirmDialog } from '../glass/GlassConfirmDialog';
import { GlassMenu } from '../glass/GlassMenu';
import { LiquidGlassLayer } from '../glass/LiquidGlassLayer';
import { createGlassBackdropRefresh } from '../liquid-glass/backdrop-refresh';
import { notifyGlassBackdropChanged, wakeGlassRedraw, wakeGlassSharedRedraw } from '../liquid-glass/engine';
import type { GlassLensInsets, GlassSharedSceneFrame } from '../liquid-glass/glass-layer';
import { createScrollBand, type ScrollBand } from '../liquid-glass/scroll-band';
import { EditablePlacesList } from './EditablePlacesList';
import { PinPlacesSheet } from './PinPlacesSheet';
import { RouteCardContextMenu, type RouteCardMenuTarget } from './RouteCardContextMenu';
import {
  SwipeablePlaceRow,
  resolveMutualExclusionOpenId,
  type SwipePlaceAction,
} from './SwipeablePlaceRow';
import { requestFpvGyroPermission } from '../MapCanvas/DroneHudOverlay';
import { preloadEarthDiveBundle } from '../MapCanvas/MapStage';
import '../../styles/v13-cards-polish.css';
import '../../styles/v14-apple-home-detail.css';

export type MobileHomeSnap = 'collapsed' | 'half' | 'expanded';
export interface MobileHomeVisualState {
  heightPx: number;
  liftPx: number;
  mapControlsOpacity: number;
}

export type HomeSubview = 'home' | 'places' | 'places-pinned' | 'places-saved' | 'recents' | 'routes';

const HOME_SUBVIEW_DEPTH: Record<HomeSubview, number> = {
  home: 0,
  places: 1,
  recents: 1,
  routes: 1,
  'places-pinned': 2,
  'places-saved': 2,
};

const HOME_SUBVIEW_TITLES: Record<Exclude<HomeSubview, 'home'>, string> = {
  places: '地点',
  'places-pinned': '已置顶',
  'places-saved': '已存地点',
  recents: '最近查看',
  routes: '路线',
};

interface MobileHomeSheetProps {
  hidden?: boolean;
  snap: MobileHomeSnap;
  onSnapChange: (snap: MobileHomeSnap) => void;
  searchText: string;
  onSearchChange: (value: string) => void;
  places: PlaceSummary[];
  placesLoaded?: boolean;
  searchResults?: PlaceSummary[];
  loadingPlaces: boolean;
  activeFilterCount: number;
  onOpenFilter: () => void;
  onOpenSettings: () => void;
  onOpenAddSheet: () => void;
  onOpenBatchGuideImport?: () => void;
  /** OPT-07: loads the demo library so a first-run user can try the flow with data. */
  onImportDemo?: () => Promise<void> | void;
  onOpenLibrary: (section: 'collections' | 'departures') => void;
  onOpenRoutePlanner: () => void;
  onOpenSavedRoutes: (routeId: string) => void;
  onSelectPlace: (placeId: string) => void;
  basket: Basket;
  basketIds: Set<string>;
  onToggleBasket: (placeId: string) => void;
  savedRoutes: SavedRoute[];
  collections: PlaceCollection[];
  recentPlaces: RecentPlaceEntry[];
  onRemoveRecent: (id: string) => void;
  onClearRecentScope: (scope: RecentTimeBucket) => void;
  onSharePlaceSummary: (placeId: string, fallbackName: string) => void;
  onDeletePlaces: (targets: Array<{ id: string; name: string }>) => Promise<void>;
  onDeleteSavedRoute: (routeId: string, title: string) => Promise<void>;
  onShareSavedRoute: (routeId: string, title: string) => Promise<void>;
  onShareMyLocationImage: () => Promise<void>;
  onCopyMyLocationName: () => Promise<boolean>;
  onOpenFeedback: () => void;
  onCheckUpdate?: () => void;
  checkingUpdate?: boolean;
  hasAvailableUpdate?: boolean;
  onToast: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onActivateDroneHud?: () => void;
  onVisualStateChange?: (state: MobileHomeVisualState) => void;
  onSettledHeightChange?: (height: number) => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
  initialSubview?: HomeSubview;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

const COLLAPSED_BOTTOM_MARGIN = 24;
const COLLAPSED_HEIGHT = 60;
const OPEN_SHEET_INSET = 8;
const DOCK_TRAVEL = 84 - (COLLAPSED_BOTTOM_MARGIN - OPEN_SHEET_INSET);
const OPAQUE_VIEWPORT_RATIO = 0.8;
const MAP_CONTROLS_FADE_FRACTION = 0.3;

export const initialMobileHomeVisualState: MobileHomeVisualState = {
  heightPx: COLLAPSED_HEIGHT,
  liftPx: COLLAPSED_HEIGHT + COLLAPSED_BOTTOM_MARGIN,
  mapControlsOpacity: 1,
};

function getSnapHeights(viewportH: number) {
  const collapsed = COLLAPSED_HEIGHT;
  const half = Math.max(320, Math.round(viewportH * 0.52));
  const expanded = Math.max(half + 140, Math.round(viewportH * 0.92));
  return { collapsed, half, expanded };
}

// Lift includes the floating inset so the grabber follows the pointer as that inset closes.
function getPanelHeight(lift: number, collapsedLift: number): number {
  const dock = clamp((lift - collapsedLift) / DOCK_TRAVEL, 0, 1);
  return lift - (OPEN_SHEET_INSET + (1 - dock) * (COLLAPSED_BOTTOM_MARGIN - OPEN_SHEET_INSET));
}

function getSearchInsets(lift: number, height: number, collapsedLift: number, halfHeight: number): GlassLensInsets {
  const dock = clamp((lift - collapsedLift) / DOCK_TRAVEL, 0, 1);
  const header = clamp((height - COLLAPSED_HEIGHT) / ((halfHeight - COLLAPSED_HEIGHT) * 0.4), 0, 1);
  const unrevealed = 1 - header * header * (3 - 2 * header);
  return { x: 14 * (1 - dock) - 9 * unrevealed, y: 3 * unrevealed };
}

export function MobileHomeSheet({
  hidden = false,
  snap,
  onSnapChange,
  searchText,
  onSearchChange,
  places,
  placesLoaded = false,
  searchResults,
  loadingPlaces,
  activeFilterCount,
  onOpenFilter,
  onOpenSettings,
  onOpenAddSheet,
  onOpenBatchGuideImport,
  onImportDemo,
  onOpenLibrary,
  onOpenRoutePlanner,
  onOpenSavedRoutes,
  onSelectPlace,
  basket,
  basketIds,
  onToggleBasket,
  savedRoutes,
  collections,
  recentPlaces,
  onRemoveRecent,
  onClearRecentScope,
  onSharePlaceSummary,
  onDeletePlaces,
  onDeleteSavedRoute,
  onShareSavedRoute,
  onShareMyLocationImage,
  onCopyMyLocationName,
  onOpenFeedback,
  onCheckUpdate,
  checkingUpdate = false,
  hasAvailableUpdate = false,
  onToast,
  onActivateDroneHud,
  onVisualStateChange,
  onSettledHeightChange,
  registerBackHandler,
  initialSubview = 'home',
}: MobileHomeSheetProps) {
  const [subview, setSubview] = useState<HomeSubview>(initialSubview);
  const [subviewDir, setSubviewDir] = useState<1 | -1 | 0>(0);
  const [openSwipeRowId, setOpenSwipeRowId] = useState<string | null>(null);
  const openSwipeRowIdRef = useRef<string | null>(null);
  openSwipeRowIdRef.current = openSwipeRowId;
  const {
    pinnedIds,
    savedOrderIds,
    togglePin,
    setPinnedOrder,
    addPinnedMany,
    removePinnedMany,
    setSavedOrder,
  } = useUserProfile();
  const [viewportH, setViewportH] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844,
  );
  const [dragging, setDragging] = useState(false);
  const [settling, setSettling] = useState(false);
  const [settledSnap, setSettledSnap] = useState(snap);
  const sheetRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [routeMenu, setRouteMenu] = useState<RouteCardMenuTarget | null>(null);
  const [editingSubview, setEditingSubview] = useState<'places-pinned' | 'places-saved' | null>(null);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedEditIds, setSelectedEditIds] = useState<Set<string>>(() => new Set());
  const [pinSheetOpen, setPinSheetOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    | { scope: 'places-pinned' | 'places-saved'; items: PlaceSummary[] }
    | { scope: 'route-saved'; routeId: string; title: string }
    | null
  >(null);
  const [deletingPending, setDeletingPending] = useState(false);
  const [shareLocMenuOpen, setShareLocMenuOpen] = useState(false);
  const [shareLocBusy, setShareLocBusy] = useState<'image' | 'copy' | null>(null);
  const [shareLocCopied, setShareLocCopied] = useState(false);
  const [importingDemo, setImportingDemo] = useState(false);
  const shareLocCopiedTimerRef = useRef<number | null>(null);
  const versionTapsRef = useRef<{ count: number; lastTap: number }>({ count: 0, lastTap: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startLift: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    moved: boolean;
    halfZone: 'below' | 'above' | 'at';
  } | null>(null);
  const settleAnimation = useRef<AnimationPlaybackControls | null>(null);
  const releaseVelocity = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const onResize = () => setViewportH(window.innerHeight);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (snap === 'collapsed') {
      setSubviewDir(0);
      setSubview('home');
      setOpenMenuId(null);
      setOpenSwipeRowId(null);
      setRouteMenu(null);
      setShareLocMenuOpen(false);
      setEditingSubview(null);
      setMultiSelectMode(false);
      setSelectedEditIds(new Set());
      setPinSheetOpen(false);
      setPendingDelete(null);
      sheetRef.current?.style.setProperty('--v14-subview-collapse', '0');
    }
  }, [snap]);

  useEffect(() => {
    setRouteMenu(null);
    setShareLocMenuOpen(false);
    setOpenSwipeRowId(null);
    sheetRef.current?.style.setProperty('--v14-subview-collapse', '0');
    if (editingSubview && editingSubview !== subview) {
      setEditingSubview(null);
      setMultiSelectMode(false);
      setSelectedEditIds(new Set());
      setPendingDelete(null);
    }
    if (subview !== 'places-pinned') {
      setPinSheetOpen(false);
    }
  }, [subview, editingSubview]);

  useEffect(() => {
    if (!openMenuId && !shareLocMenuOpen) return;
    const onDocPointer = (e: PointerEvent) => {
      if (e.target instanceof Element && !e.target.closest('.am-more-wrap')) {
        setOpenMenuId(null);
        setShareLocMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDocPointer);
    return () => document.removeEventListener('pointerdown', onDocPointer);
  }, [openMenuId, shareLocMenuOpen]);

  useEffect(() => {
    if (!openSwipeRowId) return;
    const onDocPointer = (e: PointerEvent) => {
      if (!(e.target instanceof Element)) {
        setOpenSwipeRowId(null);
        return;
      }
      const row = e.target.closest('.v14-swipe-row');
      if (!row || row.getAttribute('data-swipe-row-id') !== openSwipeRowId) {
        setOpenSwipeRowId(null);
      }
    };
    document.addEventListener('pointerdown', onDocPointer);
    return () => document.removeEventListener('pointerdown', onDocPointer);
  }, [openSwipeRowId]);

  useEffect(() => {
    return () => {
      if (shareLocCopiedTimerRef.current !== null) {
        window.clearTimeout(shareLocCopiedTimerRef.current);
      }
    };
  }, []);

  const heights = useMemo(() => getSnapHeights(viewportH), [viewportH]);
  const opaqueHeight = clamp(viewportH * OPAQUE_VIEWPORT_RATIO, heights.collapsed + 1, heights.expanded);
  const mapControlsFadeDistance = (heights.expanded - heights.half) * MAP_CONTROLS_FADE_FRACTION;
  const collapsedLift = heights.collapsed + COLLAPSED_BOTTOM_MARGIN;
  const targetLift = snap === 'collapsed' ? collapsedLift : heights[snap] + OPEN_SHEET_INSET;
  const visualLift = useMotionValue(targetLift);
  const searchInsets = useMotionValue(getSearchInsets(targetLift, heights[snap], collapsedLift, heights.half));
  const backdropRefresh = useMemo(() => createGlassBackdropRefresh(), []);
  const isMoving = dragging || settling;
  const isCollapsed = snap === 'collapsed' && !isMoving;
  // The map's own canvas is the shared backdrop (see glass-layer's `sharedScene`): the search pill
  // reads it directly while its list sits at the top of the home sheet, under the flat veil the
  // sheet paints there. Once the list scrolls under the pill, the glass pictures the page again.
  const lastBackdropLift = useRef(targetLift);
  const scrollTopRef = useRef(0);
  const subviewRef = useRef(subview);
  subviewRef.current = subview;
  const veilRef = useRef({ rgb: '22, 22, 24', satellite: false, dark: true });
  // The list as one band of pixels the glass can read while it scrolls (see scroll-band.ts).
  const bandRef = useRef<ScrollBand | null>(null);
  const getBand = useCallback(() => {
    if (!bandRef.current) {
      bandRef.current = createScrollBand({
        scroll: () => scrollRef.current,
        paint: () => {
          const look = sheetLookRef.current();
          return { rgb: look.rgb, alpha: look.alpha };
        },
        map: () => document.querySelector<HTMLCanvasElement>('canvas.amap-layer'),
      });
    }
    return bandRef.current;
  }, []);
  useEffect(() => () => bandRef.current?.release(), []);
  // Folded away: the band is not read any more, and its texture is given back.
  useEffect(() => {
    if (!isCollapsed) return;
    bandRef.current?.release();
  }, [isCollapsed]);
  useEffect(() => {
    const read = () => {
      const theme = document.documentElement.getAttribute('data-theme');
      const satellite = document.querySelector('.map-stage')?.getAttribute('data-map-layer') === 'satellite';
      const sheet = sheetRef.current;
      const rgb =
        (sheet ? getComputedStyle(sheet).getPropertyValue('--am-sheet-rgb') : '').trim() ||
        (theme === 'yoru' ? '22, 22, 24' : '242, 242, 247');
      veilRef.current = { rgb, satellite, dark: theme === 'yoru' };
      bandRef.current?.invalidate();
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributes: true,
      subtree: true,
      attributeFilter: ['data-theme', 'data-map-layer'],
    });
    return () => observer.disconnect();
  }, []);
  /**
   * The sheet's fill as CSS computes it: the original cubic alpha, and the fixed-radius frost's
   * opacity (`4c(1−c)`, zero at both ends, at its strongest half way). One source for the sheet, the
   * search pill's veil and the scroll band's floor.
   */
  const sheetLook = useCallback(() => {
    const lift = visualLift.get();
    const dock = clamp((lift - collapsedLift) / DOCK_TRAVEL, 0, 1);
    const height = lift - (OPEN_SHEET_INSET + (1 - dock) * (COLLAPSED_BOTTOM_MARGIN - OPEN_SHEET_INSET));
    const coverage = clamp((height - heights.collapsed) / Math.max(1e-3, opaqueHeight - heights.collapsed), 0, 1);
    const cube = coverage * coverage * coverage;
    const { rgb, satellite, dark } = veilRef.current;
    const alpha = satellite ? (dark ? 0.32 + 0.68 * cube : 0.28 + 0.72 * cube) : 0.13 + 0.87 * cube;
    return { coverage, rgb, alpha, frost: 4 * coverage * (1 - coverage) };
  }, [visualLift, collapsedLift, heights.collapsed, opaqueHeight]);
  const sheetLookRef = useRef(sheetLook);
  sheetLookRef.current = sheetLook;
  /**
   * Whether the pill may read a shared picture this frame, and which one: the map's own canvas with
   * the sheet's fill as a veil while the list is at its top, or the band of the list once it scrolls
   * (the band already carries the list, its fill and the blurred map under it, so it takes no veil).
   */
  const sharedLook = useCallback((frame: GlassSharedSceneFrame) => {
    if (subviewRef.current !== 'home') return { enabled: false };
    const scrollTop = scrollTopRef.current;
    if (scrollTop > 2) {
      const plan = getBand().look(frame, scrollTop);
      return plan
        ? { enabled: true, scene: 'band' as const, sourceRect: plan.sourceRect }
        : { enabled: false };
    }
    const look = sheetLookRef.current();
    const [r, g, b] = look.rgb.split(',').map((value) => Number.parseFloat(value) / 255);
    return {
      enabled: true,
      veil: [r, g, b, look.alpha] as [number, number, number, number],
      // Over the frosted sheet the map behind the pill is soft too, like the sheet around it: one
      // extra mip level, no extra pass.
      blurBias: look.frost * 2.4,
    };
  }, [getBand]);
  const handleScroll = useCallback(() => {
    const next = scrollRef.current?.scrollTop ?? 0;
    const prev = scrollTopRef.current;
    const crossed = next <= 2 !== prev <= 2;
    scrollTopRef.current = next;
    if (openSwipeRowIdRef.current !== null && Math.abs(next - prev) > 2) {
      setOpenSwipeRowId(null);
    }
    if (subviewRef.current !== 'home') {
      const collapse = clamp(next / 42, 0, 1);
      sheetRef.current?.style.setProperty('--v14-subview-collapse', String(collapse));
    }
    // The glass leaves the map's canvas for the list's band (or comes back) once, on the crossing:
    // neither may be drawn with the other's backdrop.
    if (crossed) notifyGlassBackdropChanged({ sceneChanged: false });
    // From here on the glass reads the band where it scrolls to: draw again from what it has.
    wakeGlassRedraw();
  }, []);

  const navigateSubview = useCallback((next: HomeSubview, silent = false) => {
    const current = subviewRef.current;
    if (current === next) return;
    const delta = HOME_SUBVIEW_DEPTH[next] - HOME_SUBVIEW_DEPTH[current];
    setSubviewDir(silent ? 0 : delta > 0 ? 1 : delta < 0 ? -1 : 0);
    setOpenMenuId(null);
    setOpenSwipeRowId(null);
    setRouteMenu(null);
    setShareLocMenuOpen(false);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    scrollTopRef.current = 0;
    sheetRef.current?.style.setProperty('--v14-subview-collapse', '0');
    setSubview(next);
  }, []);

  const handleSwipeRowOpenChange = useCallback((rowId: string, open: boolean) => {
    setOpenSwipeRowId((prev) => resolveMutualExclusionOpenId(prev, rowId, open));
    if (open) {
      setOpenMenuId(null);
      setRouteMenu(null);
      setShareLocMenuOpen(false);
    }
  }, []);

  useEffect(() => () => backdropRefresh.cancel(), [backdropRefresh]);

  const finishSettling = useCallback(() => {
    settleAnimation.current = null;
    setSettling(false);
    setSettledSnap(snap);
    onSettledHeightChange?.(heights[snap]);
    if (snap === 'collapsed' && scrollRef.current) scrollRef.current.scrollTop = 0;
    backdropRefresh.settle();
  }, [backdropRefresh, heights, onSettledHeightChange, snap]);

  useLayoutEffect(() => {
    if (dragging) return;
    const distance = targetLift - visualLift.get();
    const momentum = releaseVelocity.current ?? visualLift.getVelocity();
    releaseVelocity.current = null;
    if (reduceMotion || (Math.abs(distance) < 0.25 && Math.abs(momentum) < 6)) {
      visualLift.jump(targetLift);
      finishSettling();
      return;
    }

    setSettling(true);
    const maxVelocity = momentum * distance < 0 ? 310 : Math.min(1450, 140 + Math.abs(distance) * 12);
    const animation = animate(visualLift, targetLift, {
      ...GLASS_SPRING,
      velocity: clamp(momentum, -maxVelocity, maxVelocity),
      restDelta: 0.25,
      restSpeed: 6,
      onComplete: finishSettling,
    });
    settleAnimation.current = animation;
    return () => animation.stop();
  }, [dragging, finishSettling, reduceMotion, targetLift, visualLift]);

  const reportLift = useCallback((lift: number) => {
    const heightPx = getPanelHeight(lift, collapsedLift);
    const insets = getSearchInsets(lift, heightPx, collapsedLift, heights.half);
    const previous = searchInsets.get();
    sheetRef.current?.style.setProperty('--am-home-lift', String(lift));
    if (insets.x !== previous.x || insets.y !== previous.y) searchInsets.set(insets);
    const fade = clamp((heightPx - heights.half) / mapControlsFadeDistance, 0, 1);
    onVisualStateChange?.({
      heightPx,
      liftPx: lift,
      mapControlsOpacity: 1 - fade * fade * (3 - 2 * fade),
    });
    if (lastBackdropLift.current !== lift) {
      lastBackdropLift.current = lift;
      backdropRefresh.move();
      // Glass reading the map's texture has nothing to paint and nothing to upload: it follows the
      // sheet on every frame instead of the 30 Hz a picture of the page is taken at.
      wakeGlassSharedRedraw();
    }
  }, [backdropRefresh, collapsedLift, heights.half, mapControlsFadeDistance, onVisualStateChange, searchInsets]);
  useMotionValueEvent(visualLift, 'change', reportLift);

  useLayoutEffect(() => {
    reportLift(visualLift.get());
  }, [reportLift, visualLift]);

  const placeCoverById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of places) {
      if (p.coverImageUrl) map.set(p.id, p.coverImageUrl);
    }
    for (const item of basket.items) {
      if (item.coverImageUrl) map.set(item.id, item.coverImageUrl);
    }
    return map;
  }, [places, basket.items]);

  // Filter out stale recent entries whose place no longer exists in the library
  const activePlaceIds = useMemo(() => new Set(places.map((p) => p.id)), [places]);
  const validRecentPlaces = useMemo(
    () =>
      placesLoaded || activePlaceIds.size > 0
        ? recentPlaces.filter((entry) => activePlaceIds.has(entry.placeId))
        : recentPlaces,
    [recentPlaces, activePlaceIds, placesLoaded],
  );

  const pinnedPlaces = useMemo(() => {
    const byId = new Map(places.map((p) => [p.id, p]));
    return pinnedIds.map((id) => byId.get(id)).filter((p): p is PlaceSummary => Boolean(p));
  }, [places, pinnedIds]);

  const orderedSavedPlaces = useMemo(() => {
    if (savedOrderIds.length === 0) return places;
    const rank = new Map(savedOrderIds.map((id, index) => [id, index]));
    const known: PlaceSummary[] = [];
    const newlyAdded: PlaceSummary[] = [];
    for (const place of places) {
      if (rank.has(place.id)) known.push(place);
      else newlyAdded.push(place);
    }
    known.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    return [...newlyAdded, ...known];
  }, [places, savedOrderIds]);

  const isManagedPlacesSubview = subview === 'places-pinned' || subview === 'places-saved';
  const isEditingPlaces = isManagedPlacesSubview && editingSubview === subview;
  const activeEditablePlaces = subview === 'places-pinned' ? pinnedPlaces : orderedSavedPlaces;

  useEffect(() => {
    if (!isEditingPlaces) return;
    const validIds = new Set(activeEditablePlaces.map((place) => place.id));
    if (validIds.size === 0) {
      setEditingSubview(null);
      setMultiSelectMode(false);
      setSelectedEditIds(new Set());
      return;
    }
    setSelectedEditIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [isEditingPlaces, activeEditablePlaces]);

  const handleReorderPlaces = useCallback(
    (scope: 'places-pinned' | 'places-saved', fromIndex: number, toIndex: number) => {
      const source = scope === 'places-pinned' ? pinnedPlaces : orderedSavedPlaces;
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= source.length ||
        toIndex >= source.length
      ) {
        return;
      }
      const nextIds = source.map((place) => place.id);
      const [moved] = nextIds.splice(fromIndex, 1);
      nextIds.splice(toIndex, 0, moved);
      if (scope === 'places-pinned') {
        setPinnedOrder(nextIds);
      } else {
        setSavedOrder(nextIds);
      }
    },
    [pinnedPlaces, orderedSavedPlaces, setPinnedOrder, setSavedOrder],
  );

  const handleToggleSelectPlace = useCallback((placeId: string) => {
    setSelectedEditIds((prev) => {
      const next = new Set(prev);
      if (next.has(placeId)) next.delete(placeId);
      else next.add(placeId);
      return next;
    });
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    glassHaptics.selection();
    const allIds = activeEditablePlaces.map((place) => place.id);
    setSelectedEditIds((prev) => {
      const allSelected = allIds.length > 0 && allIds.every((id) => prev.has(id));
      return allSelected ? new Set() : new Set(allIds);
    });
  }, [activeEditablePlaces]);

  const handleConfirmPendingDelete = useCallback(async () => {
    if (!pendingDelete || deletingPending) return;

    if (pendingDelete.scope === 'route-saved') {
      setDeletingPending(true);
      try {
        await onDeleteSavedRoute(pendingDelete.routeId, pendingDelete.title);
        setPendingDelete(null);
      } finally {
        setDeletingPending(false);
      }
      return;
    }

    const { scope, items } = pendingDelete;
    const ids = items.map((item) => item.id);
    if (ids.length === 0) {
      setPendingDelete(null);
      return;
    }

    if (scope === 'places-pinned') {
      removePinnedMany(ids);
      glassHaptics.confirm();
      setPendingDelete(null);
      setSelectedEditIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      if (multiSelectMode) {
        setMultiSelectMode(false);
      }
      onToast(
        items.length === 1
          ? `已取消置顶「${items[0].name}」`
          : `已取消置顶 ${items.length} 个地点`,
        'ok',
      );
      return;
    }

    setDeletingPending(true);
    try {
      await onDeletePlaces(items.map((item) => ({ id: item.id, name: item.name })));
      setPendingDelete(null);
      setSelectedEditIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      if (multiSelectMode) {
        setMultiSelectMode(false);
      }
    } finally {
      setDeletingPending(false);
    }
  }, [
    pendingDelete,
    deletingPending,
    onDeleteSavedRoute,
    removePinnedMany,
    multiSelectMode,
    onToast,
    onDeletePlaces,
  ]);

  const allEditableSelected =
    activeEditablePlaces.length > 0 &&
    activeEditablePlaces.every((place) => selectedEditIds.has(place.id));

  const selectedEditablePlaces = useMemo(
    () => activeEditablePlaces.filter((place) => selectedEditIds.has(place.id)),
    [activeEditablePlaces, selectedEditIds],
  );

  const pinnedIdSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const unpinnedSelectedPlaces = useMemo(
    () => selectedEditablePlaces.filter((place) => !pinnedIdSet.has(place.id)),
    [selectedEditablePlaces, pinnedIdSet],
  );
  const allSelectedArePinned =
    selectedEditablePlaces.length > 0 && unpinnedSelectedPlaces.length === 0;

  const handleBatchTogglePin = useCallback(() => {
    if (selectedEditablePlaces.length === 0) return;
    if (allSelectedArePinned) {
      const ids = selectedEditablePlaces.map((place) => place.id);
      removePinnedMany(ids);
      glassHaptics.selection();
      setSelectedEditIds(new Set());
      setMultiSelectMode(false);
      onToast(
        selectedEditablePlaces.length === 1
          ? `已取消置顶「${selectedEditablePlaces[0].name}」`
          : `已取消置顶 ${selectedEditablePlaces.length} 个地点`,
        'ok',
      );
      return;
    }
    const idsToPin = unpinnedSelectedPlaces.map((place) => place.id);
    const added = addPinnedMany(idsToPin);
    if (added > 0) glassHaptics.snap();
    setSelectedEditIds(new Set());
    setMultiSelectMode(false);
    if (added === 1 && selectedEditablePlaces.length === 1) {
      onToast(`已置顶「${unpinnedSelectedPlaces[0].name}」`, 'ok');
    } else if (added < selectedEditablePlaces.length) {
      onToast(`已新置顶 ${added} 个地点（共 ${selectedEditablePlaces.length} 个已置顶）`, 'ok');
    } else if (added > 0) {
      onToast(`已置顶 ${added} 个地点`, 'ok');
    }
  }, [
    selectedEditablePlaces,
    allSelectedArePinned,
    unpinnedSelectedPlaces,
    removePinnedMany,
    addPinnedMany,
    onToast,
  ]);

  const confirmDialogCopy = useMemo(() => {
    if (!pendingDelete) return null;
    if (pendingDelete.scope === 'route-saved') {
      return {
        title: `删除路线「${pendingDelete.title}」？`,
        description: '删除后无法恢复，路线内的地点仍会保留在你的收藏中。',
        confirmLabel: '删除',
      };
    }
    const { scope, items } = pendingDelete;
    const count = items.length;
    if (scope === 'places-pinned') {
      return count === 1
        ? {
            title: `取消置顶「${items[0].name}」？`,
            description: '仅从「已置顶」列表移除，不会删除地点本身，仍可在「已存地点」中查看。',
            confirmLabel: '取消置顶',
          }
        : {
            title: `取消置顶选中的 ${count} 个地点？`,
            description: '仅从「已置顶」列表移除，地点仍会保留在「已存地点」中。',
            confirmLabel: `取消置顶 (${count})`,
          };
    }
    return count === 1
      ? {
          title: `删除地点「${items[0].name}」？`,
          description: '删除后将从收藏地图与待规划中移出，可在顶部提示中立即撤销。',
          confirmLabel: '删除',
        }
      : {
          title: `删除选中的 ${count} 个地点？`,
          description: '删除后将从收藏地图与待规划中移出，可在顶部提示中立即撤销。',
          confirmLabel: `删除 (${count})`,
        };
  }, [pendingDelete]);

  const collectionNamesByPlaceId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const col of collections) {
      for (const pid of col.placeIds ?? []) {
        const list = map.get(pid) ?? [];
        list.push(col.name);
        map.set(pid, list);
      }
    }
    return map;
  }, [collections]);

  const previewRecents: RecentPlaceEntry[] = useMemo(() => {
    if (validRecentPlaces.length > 0) return validRecentPlaces.slice(0, 3);
    return places.slice(0, 3).map((place) => ({
      id: `fallback-${place.id}`,
      placeId: place.id,
      name: place.name,
      subtitle: place.address || place.category || '我的收藏',
      category: place.category ?? null,
      status: place.status,
      timestamp: Date.now(),
    }));
  }, [validRecentPlaces, places]);

  const todayRecents = useMemo(
    () => validRecentPlaces.filter((item) => getRecentTimeBucket(item.timestamp) === 'today'),
    [validRecentPlaces],
  );
  const weekRecents = useMemo(
    () => validRecentPlaces.filter((item) => getRecentTimeBucket(item.timestamp) === 'week'),
    [validRecentPlaces],
  );
  const earlierRecents = useMemo(
    () => validRecentPlaces.filter((item) => getRecentTimeBucket(item.timestamp) === 'earlier'),
    [validRecentPlaces],
  );

  const basketCover = useMemo(
    () => basket.items.find((i) => i.coverImageUrl)?.coverImageUrl ?? null,
    [basket.items],
  );

  // Use the same saved routes and covers in the preview carousel and full list.
  const routeCards = useMemo(() => {
    const usedCovers = new Set<string>();
    const placeCovers = places
      .map((place) => place.coverImageUrl)
      .filter((url): url is string => Boolean(url));

    const palettes = [
      'linear-gradient(145deg, #e06824 0%, #ff9456 100%)',
      'linear-gradient(145deg, #1ea8a0 0%, #34d399 100%)',
      'linear-gradient(145deg, #6366f1 0%, #ec4899 100%)',
      'linear-gradient(145deg, #334155 0%, #64748b 100%)',
    ];

    return savedRoutes.map((route, idx) => {
      const rawStopIds = route.draft.stopIds ?? [];
      const activeStopIds =
        placesLoaded || activePlaceIds.size > 0
          ? rawStopIds.filter((id) => activePlaceIds.has(id))
          : rawStopIds;
      const activeStopIdSet = new Set(activeStopIds);
      const stopCount = activeStopIds.length;
      const doneCount = (route.completedStopIds ?? []).filter((id) =>
        activeStopIdSet.has(id),
      ).length;
      const stopCovers = activeStopIds
        .map((id) => placeCoverById.get(id))
        .filter((url): url is string => Boolean(url));
      const uniqueStopCover = stopCovers.find((url) => !usedCovers.has(url));
      const fallbackPlaceCover = placeCovers.find((url) => !usedCovers.has(url));
      const coverUrl =
        uniqueStopCover ??
        fallbackPlaceCover ??
        stopCovers[0] ??
        basketCover ??
        null;
      if (coverUrl) usedCovers.add(coverUrl);
      return {
        id: route.id,
        title: route.name,
        subtitle:
          doneCount > 0 ? `${stopCount} 个地点 · 已打卡 ${doneCount}` : `${stopCount} 个地点`,
        coverUrl,
        palette: palettes[idx % palettes.length],
      };
    });
  }, [basketCover, savedRoutes, places, placeCoverById, activePlaceIds, placesLoaded]);

  const openRouteCardMenu = useCallback(
    (
      event: React.MouseEvent<HTMLButtonElement>,
      card: { id: string; title: string },
    ) => {
      event.stopPropagation();
      setOpenMenuId(null);
      if (routeMenu?.cardId === card.id) {
        setRouteMenu(null);
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      setRouteMenu({
        cardId: card.id,
        title: card.title,
        anchorRect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
      });
    },
    [routeMenu?.cardId],
  );

  const handleGrabPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest('button, input, a')) return;
    backdropRefresh.cancel();
    setRouteMenu(null);
    setOpenSwipeRowId(null);
    settleAnimation.current?.stop();
    const startLift = visualLift.get();
    const startHeight = getPanelHeight(startLift, collapsedLift);
    const halfZone: 'below' | 'above' | 'at' =
      startHeight <= heights.half - 12
        ? 'below'
        : startHeight >= heights.half + 12
          ? 'above'
          : 'at';
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startLift,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      moved: false,
      halfZone,
    };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  };

  const handleGrabPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dy) > 4) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const instantVy = dt < 100 ? (e.clientY - drag.lastY) / dt : 0;
    drag.velocityY = drag.velocityY * 0.5 + instantVy * 0.5;
    drag.lastY = e.clientY;
    drag.lastTime = now;

    const lift = drag.startLift - dy;
    const expandedLift = heights.expanded + OPEN_SHEET_INSET;
    const nextLift =
      lift > expandedLift
        ? expandedLift + applyRubberBand(lift - expandedLift, 34)
        : lift < collapsedLift
          ? collapsedLift + applyRubberBand(lift - collapsedLift, 24)
          : lift;
    visualLift.set(nextLift);

    // Subtle mid-detent crossing tick when dragging past the half snap threshold
    const curHeight = getPanelHeight(nextLift, collapsedLift);
    if (drag.halfZone === 'below' && curHeight >= heights.half + 12) {
      drag.halfZone = 'above';
      glassHaptics.selection();
    } else if (drag.halfZone === 'above' && curHeight <= heights.half - 12) {
      drag.halfZone = 'below';
      glassHaptics.selection();
    } else if (drag.halfZone === 'at') {
      if (curHeight <= heights.half - 16) drag.halfZone = 'below';
      else if (curHeight >= heights.half + 16) drag.halfZone = 'above';
    }
  };

  const finishGrabDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    const finalHeight = getPanelHeight(visualLift.get(), collapsedLift);
    const vy = !cancelled && drag.moved && performance.now() - drag.lastTime < 90 ? drag.velocityY : 0;
    const moved = drag.moved;
    releaseVelocity.current = -vy * 1000;
    setDragging(false);

    if (cancelled) return;
    const commitUserSnap = (nextSnap: MobileHomeSnap) => {
      if (nextSnap !== snap) {
        glassHaptics.snap();
      }
      onSnapChange(nextSnap);
    };

    if (!moved) {
      commitUserSnap(snap === 'collapsed' ? 'half' : snap === 'half' ? 'expanded' : 'collapsed');
      return;
    }

    // Velocity-aware 3-stop snap
    if (vy < -0.4) {
      commitUserSnap(finalHeight > heights.half * 0.85 ? 'expanded' : 'half');
      return;
    }
    if (vy > 0.36) {
      commitUserSnap(finalHeight < heights.half * 1.15 ? 'collapsed' : 'half');
      return;
    }

    // Gentle drag thresholds from half -> collapsed and collapsed -> half (unified with Detail & Route sheets)
    const startHeight = getPanelHeight(drag.startLift, collapsedLift);
    if (snap === 'half' && startHeight - finalHeight > 55) {
      commitUserSnap('collapsed');
      return;
    }
    if (snap === 'collapsed' && finalHeight - startHeight > 40) {
      commitUserSnap('half');
      return;
    }

    const dCollapsed = Math.abs(finalHeight - heights.collapsed);
    const dHalf = Math.abs(finalHeight - heights.half);
    const dExpanded = Math.abs(finalHeight - heights.expanded);
    if (dCollapsed <= dHalf && dCollapsed <= dExpanded) {
      commitUserSnap('collapsed');
    } else if (dExpanded <= dHalf) {
      commitUserSnap('expanded');
    } else {
      commitUserSnap('half');
    }
  };

  const handleVersionTap = () => {
    const now = Date.now();
    const tracker = versionTapsRef.current;
    if (now - tracker.lastTap > 1400) {
      tracker.count = 1;
    } else {
      tracker.count += 1;
    }
    tracker.lastTap = now;

    if (tracker.count === 3) {
      // Silently warm up Three.js chunk and Earth textures well ahead of the 10th tap.
      preloadEarthDiveBundle();
    }
    if (tracker.count === 10) {
      tracker.count = 0;
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      // Keep taps 1-9 completely silent; match the entry tactile cue to the active visual path.
      if (reduceMotion) {
        glassHaptics.snap();
      } else {
        fpvHaptics.play('ignition');
      }
      // Trigger iOS DeviceOrientation permission inside the user tap gesture before entering FPV mode.
      void requestFpvGyroPermission();
      navigateSubview('home', true);
      onSnapChange('collapsed');
      onActivateDroneHud?.();
    }
  };

  const renderUnavailableCard = ({
    icon,
    title,
    description,
    compact = false,
    primaryAction,
    secondaryAction,
  }: {
    icon: ReactNode;
    title: string;
    description: string;
    compact?: boolean;
    primaryAction?: { label: string; onClick: () => void };
    secondaryAction?: { label: string; onClick: () => void };
  }) => (
    <div className={`am-card v14-empty-state${compact ? ' is-compact' : ''}`}>
      <span className="v14-empty-icon" aria-hidden="true">
        {icon}
      </span>
      <h3 className="v14-empty-title">{title}</h3>
      <p className="v14-empty-desc">{description}</p>
      {(primaryAction || secondaryAction) && (
        <div className="v14-empty-actions">
          {primaryAction && (
            <button
              type="button"
              className="v14-empty-cta"
              onClick={() => {
                glassHaptics.selection();
                primaryAction.onClick();
              }}
            >
              {primaryAction.label}
            </button>
          )}
          {secondaryAction && (
            <button
              type="button"
              className="v14-empty-cta is-secondary"
              onClick={() => {
                glassHaptics.selection();
                secondaryAction.onClick();
              }}
            >
              {secondaryAction.label}
            </button>
          )}
        </div>
      )}
    </div>
  );

  const renderPlaceRow = (
    item: {
      menuKey: string;
      placeId: string;
      name: string;
      subtitle: string;
      category: string | null;
      status?: PlaceSummary['status'];
      collectionTag?: string | null;
      removableRecentId?: string;
    },
  ) => {
    const inBasket = basketIds.has(item.placeId);
    const isPinned = pinnedIds.includes(item.placeId);
    const menuOpen = openMenuId === item.menuKey;
    const handleTogglePinAction = () => {
      const pinned = togglePin(item.placeId);
      if (pinned) glassHaptics.snap();
      else glassHaptics.selection();
      onToast(pinned ? `已置顶「${item.name}」` : `已取消置顶「${item.name}」`, 'ok');
    };
    const swipeActions: SwipePlaceAction[] = [
      {
        id: 'pin',
        label: isPinned ? '取消置顶' : '置顶',
        ariaLabel: isPinned ? `取消置顶：${item.name}` : `置顶：${item.name}`,
        tone: 'orange',
        icon: isPinned ? <PinOff size={17} strokeWidth={2.1} /> : <Pin size={17} strokeWidth={2.1} />,
        onAction: handleTogglePinAction,
      },
      {
        id: 'basket',
        label: inBasket ? '移出' : '待规划',
        ariaLabel: inBasket ? `移出待规划：${item.name}` : `加入待规划：${item.name}`,
        tone: 'blue',
        icon: inBasket ? <Check size={17} strokeWidth={2.3} /> : <Plus size={17} strokeWidth={2.3} />,
        onAction: () => {
          glassHaptics.selection();
          onToggleBasket(item.placeId);
        },
      },
    ];
    if (item.removableRecentId) {
      const recentId = item.removableRecentId;
      swipeActions.push({
        id: 'remove-recent',
        label: '移除',
        ariaLabel: `移除最近查看：${item.name}`,
        tone: 'red',
        icon: <Trash2 size={17} strokeWidth={2.1} />,
        onAction: () => {
          glassHaptics.selection();
          onRemoveRecent(recentId);
        },
      });
    }

    return (
      <SwipeablePlaceRow
        key={item.menuKey}
        rowId={item.menuKey}
        isOpen={openSwipeRowId === item.menuKey}
        onOpenChange={handleSwipeRowOpenChange}
        actions={swipeActions}
      >
        <button
          type="button"
          className="am-list-row"
          onClick={() => {
            setOpenMenuId(null);
            setOpenSwipeRowId(null);
            onSelectPlace(item.placeId);
          }}
        >
          <CategoryBadge category={item.category} status={item.status} size={40} />
          <span className="am-list-main">
            <span className="am-list-title">{item.name}</span>
            <span className="am-list-sub">{item.subtitle}</span>
            {item.collectionTag && (
              <span className="am-list-collection-tag">
                <Check size={12} strokeWidth={2.4} />
                <span>{item.collectionTag}</span>
              </span>
            )}
          </span>
        </button>

        <div className="am-more-wrap">
          <button
            type="button"
            className="am-row-more-btn"
            aria-label={`更多操作：${item.name}`}
            aria-expanded={menuOpen}
            onClick={(e) => {
              e.stopPropagation();
              setOpenSwipeRowId(null);
              setOpenMenuId(menuOpen ? null : item.menuKey);
            }}
          >
            <MoreHorizontal size={20} strokeWidth={2.4} />
          </button>

          <GlassMenu open={menuOpen} className="am-popover-menu">
            <button
              type="button"
              className="am-popover-item"
              onClick={() => {
                setOpenMenuId(null);
                handleTogglePinAction();
              }}
            >
              <Pin size={15} strokeWidth={2} />
              <span>{isPinned ? '取消置顶' : '置顶到主页'}</span>
            </button>
            <button
              type="button"
              className="am-popover-item"
              onClick={() => {
                setOpenMenuId(null);
                onSharePlaceSummary(item.placeId, item.name);
              }}
            >
              <Share size={15} strokeWidth={2} />
              <span>分享</span>
            </button>
            <button
              type="button"
              className="am-popover-item"
              onClick={() => {
                setOpenMenuId(null);
                onToggleBasket(item.placeId);
              }}
            >
              {inBasket ? <Check size={15} strokeWidth={2.2} /> : <Plus size={15} strokeWidth={2.2} />}
              <span>{inBasket ? '移出待规划' : '加入待规划'}</span>
            </button>
            {item.removableRecentId && (
              <button
                type="button"
                className="am-popover-item danger"
                onClick={() => {
                  setOpenMenuId(null);
                  onRemoveRecent(item.removableRecentId!);
                }}
              >
                <Trash2 size={15} strokeWidth={2} />
                <span>清除</span>
              </button>
            )}
          </GlassMenu>
        </div>
      </SwipeablePlaceRow>
    );
  };

  // Register granular Android back-stack unwinding for home subviews, edit mode, menus & dialogs (CD-17)
  const homeBackRef = useRef<() => boolean>(() => false);
  homeBackRef.current = () => {
    if (pendingDelete !== null) {
      if (!deletingPending) setPendingDelete(null);
      return true;
    }
    if (pinSheetOpen) {
      setPinSheetOpen(false);
      return true;
    }
    if (openSwipeRowId !== null) {
      setOpenSwipeRowId(null);
      return true;
    }
    if (routeMenu || openMenuId || shareLocMenuOpen) {
      setRouteMenu(null);
      setOpenMenuId(null);
      setShareLocMenuOpen(false);
      return true;
    }
    if (multiSelectMode) {
      setMultiSelectMode(false);
      setSelectedEditIds(new Set());
      return true;
    }
    if (editingSubview !== null) {
      setEditingSubview(null);
      return true;
    }
    if (subview === 'places-pinned' || subview === 'places-saved') {
      navigateSubview('places');
      return true;
    }
    if (subview !== 'home') {
      navigateSubview('home');
      return true;
    }
    if (searchText.trim().length > 0) {
      onSearchChange('');
      return true;
    }
    if (snap !== 'collapsed') {
      onSnapChange('collapsed');
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (!registerBackHandler) return;
    registerBackHandler(() => homeBackRef.current());
    return () => registerBackHandler(null);
  }, [registerBackHandler]);

  const matchedSearchPlaces = searchResults ?? places;

  return (
    <section
      ref={sheetRef}
      className={`am-home-sheet ${isCollapsed ? 'is-collapsed' : ''} ${isMoving ? 'is-moving' : ''} ${!isMoving && snap === 'expanded' ? 'is-opaque' : ''}`}
      style={
        {
          display: hidden ? 'none' : undefined,
          '--am-home-lift': visualLift.get(),
          '--am-home-collapsed-lift': collapsedLift,
          '--am-home-collapsed-height': heights.collapsed,
          '--am-home-half-height': heights.half,
          '--am-home-opaque-height': opaqueHeight,
          '--am-home-max-height': heights.expanded,
          '--am-home-scroll-tail': settledSnap === 'half' ? heights.expanded - heights.half : 0,
          '--am-home-dock-travel': DOCK_TRAVEL,
          '--am-home-floating-inset': COLLAPSED_BOTTOM_MARGIN,
          '--am-home-open-inset': OPEN_SHEET_INSET,
        } as CSSProperties
      }
      aria-label="地图主控抽屉"
    >
      <div className="am-sheet-surface" aria-hidden="true">
        <div className="am-sheet-frost" />
        <div className="am-sheet-fill" />
      </div>
      {/* Grabber + Top Bar (1:1 draggable across collapsed / half / expanded) */}
      <div
        className={`am-sheet-header-drag${subview !== 'home' ? ' is-subview' : ''}`}
        onPointerDown={handleGrabPointerDown}
        onPointerMove={handleGrabPointerMove}
        onPointerUp={(e) => finishGrabDrag(e, false)}
        onPointerCancel={(e) => finishGrabDrag(e, true)}
        onLostPointerCapture={(e) => finishGrabDrag(e, true)}
      >
        <div className="am-grabber-bar" aria-hidden="true" />

        {subview === 'home' ? (
          <div className="am-search-row">
            <div className="am-search-pill" data-glass-host="" data-tour="search-home">
              <LiquidGlassLayer tier="prism" live={false} satelliteVeil={isCollapsed || isMoving} lensInsets={searchInsets} sharedScene={sharedLook} />
              <Search size={18} strokeWidth={2.25} className="am-search-ico" />
              <input
                type="text"
                className="am-search-input"
                placeholder="搜索地点或地址"
                value={searchText}
                onFocus={() => {
                  if (snap === 'collapsed') onSnapChange('half');
                }}
                onChange={(e) => {
                  onSearchChange(e.target.value);
                  if (snap === 'collapsed') onSnapChange('half');
                }}
                aria-label="搜索地点或地址"
              />
              {loadingPlaces && <span className="ya-breathe" />}
              {searchText ? (
                <button
                  type="button"
                  className="am-input-clear"
                  onClick={() => onSearchChange('')}
                  aria-label="清空搜索"
                >
                  <X size={13} strokeWidth={2.2} />
                </button>
              ) : (
                <button
                  type="button"
                  className={`am-search-filter-btn ${activeFilterCount > 0 ? 'active' : ''}`}
                  onClick={onOpenFilter}
                  aria-label="筛选收藏地点"
                  title="筛选"
                >
                  <SlidersHorizontal size={18} strokeWidth={2.15} />
                  {activeFilterCount > 0 && (
                    <span className="am-filter-dot ya-mono">{activeFilterCount}</span>
                  )}
                </button>
              )}
            </div>

            <button
              type="button"
              className="am-settings-gear-btn v14-settings-glass-btn"
              data-tour="settings"
              data-glass-tier="dew"
              onClick={onOpenSettings}
              aria-label="打开设置"
              title="设置"
            >
              <span className="v14-settings-glass-surface" aria-hidden="true" />
              <Settings size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        ) : isEditingPlaces ? (
          <div className="am-subview-header is-editing">
            <button
              type="button"
              className="am-edit-header-pill"
              data-glass-host=""
              onClick={() => {
                if (multiSelectMode) {
                  handleToggleSelectAll();
                } else {
                  setMultiSelectMode(true);
                  setSelectedEditIds(new Set());
                }
              }}
            >
              <LiquidGlassLayer tier="dew" />
              <span>{multiSelectMode ? (allEditableSelected ? '取消全选' : '全选') : '多选'}</span>
            </button>

            <h2 className="am-edit-header-title">
              {multiSelectMode
                ? selectedEditIds.size > 0
                  ? `已选 ${selectedEditIds.size} 项`
                  : '选择地点'
                : subview === 'places-pinned'
                  ? '已置顶'
                  : '已存地点'}
            </h2>

            {multiSelectMode ? (
              <button
                type="button"
                className="am-edit-header-pill"
                data-glass-host=""
                onClick={() => {
                  setMultiSelectMode(false);
                  setSelectedEditIds(new Set());
                }}
              >
                <LiquidGlassLayer tier="dew" />
                <span>取消</span>
              </button>
            ) : (
              <span className="am-edit-head-spacer" aria-hidden="true" />
            )}
          </div>
        ) : (
          <div className="am-subview-header v14-has-large-title">
            <div className="am-subview-title-group">
              {(subview === 'places-pinned' || subview === 'places-saved') && (
                <button
                  type="button"
                  className="am-circle-close"
                  data-glass-tier="dew"
                  onClick={() => navigateSubview('places')}
                  aria-label="返回地点"
                >
                  <ChevronLeft size={19} strokeWidth={2.2} />
                </button>
              )}
              <h2>{HOME_SUBVIEW_TITLES[subview]}</h2>
            </div>
            <button
              type="button"
              className="am-circle-close"
              data-glass-tier="dew"
              onClick={() => navigateSubview('home')}
              aria-label="返回主页"
            >
              <X size={18} strokeWidth={2.2} />
            </button>
          </div>
        )}
      </div>

      {/* Sheet Scrollable Content (visible once expanded past collapsed) */}
      <div className="am-sheet-scroll" ref={scrollRef} inert={isCollapsed} onScroll={handleScroll}>
        <AnimatePresence mode="popLayout" initial={false} custom={subviewDir}>
          <motion.div
            key={subview}
            className="v14-subview-stage"
            custom={subviewDir}
            initial={
              reduceMotion || subviewDir === 0
                ? { opacity: 1, x: 0 }
                : { opacity: 0, x: subviewDir > 0 ? '24%' : '-16%' }
            }
            animate={{ opacity: 1, x: 0 }}
            exit={
              reduceMotion || subviewDir === 0
                ? { opacity: 0, x: 0 }
                : { opacity: 0, x: subviewDir > 0 ? '-14%' : '24%' }
            }
            transition={
              reduceMotion
                ? { duration: 0 }
                : { duration: 0.26, ease: [0.22, 1, 0.36, 1] }
            }
          >
          {subview === 'places' ? (
            /* ==================== 图8：地点完整子页（目录卡片 + 最近添加） ==================== */
            <div className="am-subview-body">
              <div className="v14-subview-large-title" aria-hidden="true">
                <div className="v14-subview-large-title-text">{HOME_SUBVIEW_TITLES.places}</div>
              </div>
              <div className="am-card am-grouped-list am-dir-list">
                <button
                  type="button"
                  className="am-dir-row"
                  onClick={() => navigateSubview('places-pinned')}
                >
                  <Pin size={20} strokeWidth={1.9} className="am-dir-icon" />
                  <span className="am-dir-label">已置顶</span>
                  <span className="am-dir-count ya-mono">{pinnedPlaces.length} 个</span>
                  <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                </button>

                <button
                  type="button"
                  className="am-dir-row"
                  onClick={() => navigateSubview('places-saved')}
                >
                  <MapPin size={20} strokeWidth={1.9} className="am-dir-icon" />
                  <span className="am-dir-label">已存地点</span>
                  <span className="am-dir-count ya-mono">{places.length} 个</span>
                  <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                </button>

                <button
                  type="button"
                  className="am-dir-row"
                  onClick={() => onOpenLibrary('collections')}
                >
                  <FolderOpen size={20} strokeWidth={1.9} className="am-dir-icon" />
                  <span className="am-dir-label">地点合集</span>
                  <span className="am-dir-count ya-mono">{collections.length} 个</span>
                  <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                </button>

              </div>

              <section className="am-section">
                <h3 className="am-section-heading">最近添加</h3>
                {places.length === 0 ? (
                  renderUnavailableCard({
                    icon: <MapPin size={22} strokeWidth={1.85} />,
                    title: '还没有收藏地点',
                    description: '添加探店链接、照片识位或在地图落针，点位会自动出现在这里。',
                    primaryAction: { label: '添加地点', onClick: onOpenAddSheet },
                  })
                ) : (
                  <div className="am-card am-grouped-list">
                    {places.slice(0, 20).map((place) => {
                      const cols = collectionNamesByPlaceId.get(place.id);
                      return renderPlaceRow({
                        menuKey: `recent-added-${place.id}`,
                        placeId: place.id,
                        name: place.name,
                        subtitle: [place.category || '未分类', place.address].filter(Boolean).join(' · '),
                        category: place.category ?? null,
                        status: place.status,
                        collectionTag: cols?.[0] ?? null,
                      });
                    })}
                  </div>
                )}
              </section>
            </div>
          ) : subview === 'places-pinned' ? (
            <div className="am-subview-body am-has-floating-dock">
              {!isEditingPlaces && (
                <div className="v14-subview-large-title" aria-hidden="true">
                  <div className="v14-subview-large-title-text">
                    {HOME_SUBVIEW_TITLES['places-pinned']}
                  </div>
                </div>
              )}
              {pinnedPlaces.length === 0 ? (
                <div className="v14-subview-empty-stage">
                  {renderUnavailableCard({
                    icon: <Pin size={22} strokeWidth={1.85} />,
                    title: '还没有置顶地点',
                    description: '把常去或最想拍的点位置顶，打开首页抽屉就能一键直达。',
                    primaryAction: {
                      label: '添加置顶',
                      onClick: () => setPinSheetOpen(true),
                    },
                  })}
                </div>
              ) : isEditingPlaces ? (
                <EditablePlacesList
                  places={pinnedPlaces}
                  collectionNamesByPlaceId={collectionNamesByPlaceId}
                  multiSelect={multiSelectMode}
                  selectedIds={selectedEditIds}
                  deleteActionLabel="取消置顶"
                  onToggleSelect={handleToggleSelectPlace}
                  onRequestDeleteOne={(place) =>
                    setPendingDelete({ scope: 'places-pinned', items: [place] })
                  }
                  onReorder={(from, to) => handleReorderPlaces('places-pinned', from, to)}
                />
              ) : (
                <div className="am-card am-grouped-list">
                  {pinnedPlaces.map((place) =>
                    renderPlaceRow({
                      menuKey: `pinned-${place.id}`,
                      placeId: place.id,
                      name: place.name,
                      subtitle: [place.category || '未分类', place.address].filter(Boolean).join(' · '),
                      category: place.category ?? null,
                      status: place.status,
                      collectionTag: collectionNamesByPlaceId.get(place.id)?.[0] ?? null,
                    }),
                  )}
                </div>
              )}
            </div>
          ) : subview === 'places-saved' ? (
            <div className="am-subview-body am-has-floating-dock">
              {!isEditingPlaces && (
                <div className="v14-subview-large-title" aria-hidden="true">
                  <div className="v14-subview-large-title-text">
                    {HOME_SUBVIEW_TITLES['places-saved']}
                  </div>
                </div>
              )}
              {orderedSavedPlaces.length === 0 ? (
                <div className="v14-subview-empty-stage">
                  {renderUnavailableCard({
                    icon: <MapPin size={22} strokeWidth={1.85} />,
                    title: '暂无已存地点',
                    description: '粘贴攻略链接、从相册照片识位或在地图落针，开始整理你的私藏地图。',
                    primaryAction: {
                      label: '添加地点',
                      onClick: onOpenAddSheet,
                    },
                  })}
                </div>
              ) : isEditingPlaces ? (
                <EditablePlacesList
                  places={orderedSavedPlaces}
                  collectionNamesByPlaceId={collectionNamesByPlaceId}
                  multiSelect={multiSelectMode}
                  selectedIds={selectedEditIds}
                  deleteActionLabel="删除"
                  onToggleSelect={handleToggleSelectPlace}
                  onRequestDeleteOne={(place) =>
                    setPendingDelete({ scope: 'places-saved', items: [place] })
                  }
                  onReorder={(from, to) => handleReorderPlaces('places-saved', from, to)}
                />
              ) : (
                <div className="am-card am-grouped-list">
                  {orderedSavedPlaces.map((place) =>
                    renderPlaceRow({
                      menuKey: `saved-${place.id}`,
                      placeId: place.id,
                      name: place.name,
                      subtitle: [place.category || '未分类', place.address].filter(Boolean).join(' · '),
                      category: place.category ?? null,
                      status: place.status,
                      collectionTag: collectionNamesByPlaceId.get(place.id)?.[0] ?? null,
                    }),
                  )}
                </div>
              )}
            </div>
          ) : subview === 'recents' ? (
            /* ==================== 最近查看完整页 ==================== */
            <div className="am-subview-body">
              <div className="v14-subview-large-title" aria-hidden="true">
                <div className="v14-subview-large-title-text">{HOME_SUBVIEW_TITLES.recents}</div>
              </div>
              {validRecentPlaces.length === 0 ? (
                places.length > 0 ? (
                  <div className="am-group-block">
                    <div className="am-group-head">
                      <span>收藏地点（查看后将记录到最近查看）</span>
                    </div>
                    <div className="am-card am-grouped-list">
                      {places.slice(0, 12).map((place) =>
                        renderPlaceRow({
                          menuKey: `rec-fb-${place.id}`,
                          placeId: place.id,
                          name: place.name,
                          subtitle: place.address || place.category || '我的收藏',
                          category: place.category ?? null,
                          status: place.status,
                        }),
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="v14-subview-empty-stage">
                    {renderUnavailableCard({
                      icon: <Clock size={22} strokeWidth={1.85} />,
                      title: '还没有最近查看记录',
                      description: '在地图点选或搜索打开过的地点，会自动按时间整理在这里。',
                      primaryAction: {
                        label: '添加地点',
                        onClick: onOpenAddSheet,
                      },
                    })}
                  </div>
                )
              ) : (
                <>
                  {todayRecents.length > 0 && (
                    <div className="am-group-block">
                      <div className="am-group-head">
                        <span>今天</span>
                        <button
                          type="button"
                          className="am-link-blue-btn"
                          onClick={() => onClearRecentScope('today')}
                        >
                          清除
                        </button>
                      </div>
                      <div className="am-card am-grouped-list">
                        {todayRecents.map((entry) =>
                          renderPlaceRow({
                            menuKey: `rec-t-${entry.id}`,
                            placeId: entry.placeId,
                            name: entry.name,
                            subtitle: entry.subtitle,
                            category: entry.category,
                            status: entry.status,
                            removableRecentId: entry.id,
                          }),
                        )}
                      </div>
                    </div>
                  )}

                  {weekRecents.length > 0 && (
                    <div className="am-group-block">
                      <div className="am-group-head">
                        <span>本周</span>
                        <button
                          type="button"
                          className="am-link-blue-btn"
                          onClick={() => onClearRecentScope('week')}
                        >
                          清除
                        </button>
                      </div>
                      <div className="am-card am-grouped-list">
                        {weekRecents.map((entry) =>
                          renderPlaceRow({
                            menuKey: `rec-w-${entry.id}`,
                            placeId: entry.placeId,
                            name: entry.name,
                            subtitle: entry.subtitle,
                            category: entry.category,
                            status: entry.status,
                            removableRecentId: entry.id,
                          }),
                        )}
                      </div>
                    </div>
                  )}

                  {earlierRecents.length > 0 && (
                    <div className="am-group-block">
                      <div className="am-group-head">
                        <span>更早</span>
                        <button
                          type="button"
                          className="am-link-blue-btn"
                          onClick={() => onClearRecentScope('earlier')}
                        >
                          清除
                        </button>
                      </div>
                      <div className="am-card am-grouped-list">
                        {earlierRecents.map((entry) =>
                          renderPlaceRow({
                            menuKey: `rec-e-${entry.id}`,
                            placeId: entry.placeId,
                            name: entry.name,
                            subtitle: entry.subtitle,
                            category: entry.category,
                            status: entry.status,
                            removableRecentId: entry.id,
                          }),
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : subview === 'routes' ? (
            /* ==================== 图8：路线完整页 ==================== */
            <div className="am-subview-body am-routes-subview-body">
              <div className="v14-subview-large-title" aria-hidden="true">
                <div className="v14-subview-large-title-text">{HOME_SUBVIEW_TITLES.routes}</div>
              </div>
              <div className="am-routes-vertical-list">
                {basket.count > 0 && (
                  <div className="am-card am-route-row-card is-draft">
                    <button
                      type="button"
                      className="am-route-row-main"
                      onClick={() => onOpenRoutePlanner()}
                    >
                      <span
                        className="am-route-row-thumb is-draft-thumb"
                      >
                        <Route size={24} strokeWidth={1.9} />
                      </span>
                      <span className="am-route-row-info">
                        <span className="am-list-title">待规划</span>
                        <span className="am-list-sub">{basket.count} 个地点</span>
                      </span>
                      <span className="am-draft-go-pill">去规划</span>
                    </button>
                  </div>
                )}
                {basket.count === 0 && routeCards.length === 0 && (
                  <div className="v14-subview-empty-stage">
                    {renderUnavailableCard({
                      icon: <Route size={22} strokeWidth={1.85} />,
                      title: '还没有保存的路线',
                      description: '把想去的几个地点加入待规划，一键排好顺路行程并保存。',
                      primaryAction: {
                        label: '新建路线',
                        onClick: onOpenRoutePlanner,
                      },
                    })}
                  </div>
                )}
                {routeCards.map((card) => (
                  <div key={card.id} className="am-card am-route-row-card">
                    <button
                      type="button"
                      className="am-route-row-main"
                      onClick={() => onOpenSavedRoutes(card.id)}
                    >
                      <span
                        className="am-route-row-thumb"
                        style={card.coverUrl ? undefined : { background: card.palette }}
                      >
                        {card.coverUrl ? (
                          <img src={card.coverUrl} alt={card.title} />
                        ) : (
                          <Route size={22} strokeWidth={1.9} />
                        )}
                      </span>
                      <span className="am-route-row-info">
                        <span className="am-list-title">{card.title}</span>
                        <span className="am-list-sub">{card.subtitle}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`am-row-more-btn${routeMenu?.cardId === card.id ? ' is-menu-open' : ''}`}
                      aria-label={`更多操作：${card.title}`}
                      aria-haspopup="menu"
                      aria-expanded={routeMenu?.cardId === card.id}
                      onClick={(e) => openRouteCardMenu(e, card)}
                    >
                      <MoreHorizontal size={18} strokeWidth={2.2} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : searchText.trim().length > 0 ? (
            /* ==================== Live Private Search Results ==================== */
            <div className="am-subview-body">
              <div className="am-group-head">
                <span>收藏匹配 · {matchedSearchPlaces.length}</span>
                <span className="am-muted-caption">仅搜索我的收藏</span>
              </div>
              {matchedSearchPlaces.length === 0 ? (
                renderUnavailableCard({
                  icon: <Search size={22} strokeWidth={1.85} />,
                  title: '没有匹配的收藏地点',
                  description: '试试换个关键词、地名或分类，也可以直接把新地点收进地图。',
                  primaryAction: {
                    label: '添加地点',
                    onClick: onOpenAddSheet,
                  },
                  secondaryAction: {
                    label: '清空搜索',
                    onClick: () => onSearchChange(''),
                  },
                })
              ) : (
                <div className="am-card am-grouped-list">
                  {matchedSearchPlaces.slice(0, 15).map((place) =>
                    renderPlaceRow({
                      menuKey: `srch-${place.id}`,
                      placeId: place.id,
                      name: place.name,
                      subtitle: `${place.category || '未分类'} · ${PLACE_STATUS_LABELS[place.status]}${
                        place.address ? ` · ${place.address}` : ''
                      }`,
                      category: place.category ?? null,
                      status: place.status,
                    }),
                  )}
                </div>
              )}
            </div>
          ) : (
            /* ==================== 图3 / 图4 / 图9：主页内容 ==================== */
            <div className="am-home-sections">
              {/* OPT-07: cold-start guidance card, only while the library is truly empty */}
              {placesLoaded && !loadingPlaces && places.length === 0 && (
                <section className="am-section" aria-label="快速开始">
                  <div className="am-card v13-coldstart-card">
                    <div className="v13-coldstart-head">
                      <h3 className="v13-coldstart-title">开始建你的私人地图</h3>
                      <p className="v13-coldstart-copy">
                        把攻略好店、拍过的机位和想去的地方落到图上，顺路排成一条行程。
                      </p>
                    </div>
                    <div className="am-grouped-list v13-coldstart-list">
                      {onOpenBatchGuideImport && (
                        <button
                          type="button"
                          className="v13-coldstart-row"
                          onClick={() => {
                            glassHaptics.selection();
                            onOpenBatchGuideImport();
                          }}
                        >
                          <span className="v13-coldstart-icon is-primary" aria-hidden="true">
                            <ListPlus size={19} strokeWidth={2} />
                          </span>
                          <span className="v13-coldstart-row-main">
                            <span className="v13-coldstart-row-title">整篇攻略批量拆店</span>
                            <span className="v13-coldstart-row-sub">
                              粘贴探店攻略或行程清单，一次批量落图
                            </span>
                          </span>
                          <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                        </button>
                      )}
                      {onImportDemo && (
                        <button
                          type="button"
                          className="v13-coldstart-row"
                          disabled={importingDemo}
                          onClick={() => {
                            glassHaptics.selection();
                            setImportingDemo(true);
                            void Promise.resolve(onImportDemo()).finally(() =>
                              setImportingDemo(false),
                            );
                          }}
                        >
                          <span className="v13-coldstart-icon" aria-hidden="true">
                            {importingDemo ? (
                              <span className="ya-breathe" />
                            ) : (
                              <Compass size={19} strokeWidth={1.95} />
                            )}
                          </span>
                          <span className="v13-coldstart-row-main">
                            <span className="v13-coldstart-row-title">
                              {importingDemo ? '正在导入重庆示例库…' : '导入重庆示例库先逛逛'}
                            </span>
                            <span className="v13-coldstart-row-sub">
                              体验 14 个示例点位、光影罗盘与路线规划
                            </span>
                          </span>
                          <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                        </button>
                      )}
                      <button
                        type="button"
                        className="v13-coldstart-row"
                        onClick={() => {
                          glassHaptics.selection();
                          onOpenAddSheet();
                        }}
                      >
                        <span className="v13-coldstart-icon" aria-hidden="true">
                          <Plus size={19} strokeWidth={2.2} />
                        </span>
                        <span className="v13-coldstart-row-main">
                          <span className="v13-coldstart-row-title">添加第一个地点</span>
                          <span className="v13-coldstart-row-sub">
                            粘贴链接、相册照片识位或在地图落针
                          </span>
                        </span>
                        <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* 1. 地点 > （图7：仅保留 + 添加 及已置顶地点圆钮，点击标题进图8） */}
              <section className="am-section">
                <button
                  type="button"
                  className="am-section-title-btn"
                  onClick={() => {
                    onSnapChange('expanded');
                    navigateSubview('places');
                  }}
                >
                  <span>地点</span>
                  <ChevronRight size={17} strokeWidth={2.2} className="am-muted-chevron" />
                </button>
                <div className="am-quick-circles">
                  <button
                    type="button"
                    className="am-quick-circle-item"
                    data-tour="add-place"
                    onClick={onOpenAddSheet}
                  >
                    <span className="am-quick-circle primary-soft">
                      <Plus size={32} strokeWidth={2.6} />
                    </span>
                    <span className="am-quick-circle-label">添加</span>
                  </button>

                  {pinnedPlaces.map((place) => (
                    <button
                      key={`pin-circle-${place.id}`}
                      type="button"
                      className="am-quick-circle-item"
                      onClick={() => onSelectPlace(place.id)}
                    >
                      <CategoryBadge category={place.category} status={place.status} size={76} />
                      <span className="am-quick-circle-label">{place.name}</span>
                    </button>
                  ))}
                </div>
              </section>

              {/* 2. 合集 > （LOOP-04：把合集提到首页，一键载入待规划或直接规划） */}
              <section className="am-section">
                <button
                  type="button"
                  className="am-section-title-btn"
                  onClick={() => {
                    onSnapChange('expanded');
                    onOpenLibrary('collections');
                  }}
                >
                  <span>合集</span>
                  <ChevronRight size={17} strokeWidth={2.2} className="am-muted-chevron" />
                </button>

                {collections.length === 0 ? (
                  <button
                    type="button"
                    className="am-card am-empty-card v13-collection-hint"
                    onClick={() => {
                      onSnapChange('expanded');
                      onOpenLibrary('collections');
                    }}
                  >
                    把常去的地点存成合集，规划路线时可以一键载入
                  </button>
                ) : (
                  <div className="v13-collection-rail">
                    {collections.slice(0, 8).map((collection) => (
                      <button
                        key={`home-collection-${collection.id}`}
                        type="button"
                        className="v13-collection-chip"
                        onClick={() => {
                          onSnapChange('expanded');
                          onOpenLibrary('collections');
                        }}
                      >
                        <FolderOpen size={15} strokeWidth={1.9} aria-hidden="true" />
                        <span className="v13-collection-chip-name">{collection.name}</span>
                        <span className="v13-collection-chip-count ya-mono">
                          {collection.placeIds.length}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* 3. 最近查看 > */}
              <section className="am-section">
                <button
                  type="button"
                  className="am-section-title-btn"
                  onClick={() => {
                    onSnapChange('expanded');
                    navigateSubview('recents');
                  }}
                >
                  <span>最近查看</span>
                  <ChevronRight size={17} strokeWidth={2.2} className="am-muted-chevron" />
                </button>

                {previewRecents.length === 0 ? (
                  renderUnavailableCard({
                    icon: <Clock size={19} strokeWidth={1.85} />,
                    title: '还没有查看过的收藏地点',
                    description: '点选地图上的点位或搜索地点后会自动记在这里。',
                    compact: true,
                  })
                ) : (
                  <div className="am-card am-grouped-list">
                    {previewRecents.map((entry) =>
                      renderPlaceRow({
                        menuKey: `home-${entry.id}`,
                        placeId: entry.placeId,
                        name: entry.name,
                        subtitle: entry.subtitle,
                        category: entry.category,
                        status: entry.status,
                        removableRecentId: entry.id.startsWith('recent-') ? entry.id : undefined,
                      }),
                    )}
                  </div>
                )}
              </section>

              {/* Saved routes + live staging draft */}
              <section className="am-section">
                <button
                  type="button"
                  className="am-section-title-btn"
                  onClick={() => {
                    onSnapChange('expanded');
                    navigateSubview('routes');
                  }}
                >
                  <span>路线</span>
                  <ChevronRight size={17} strokeWidth={2.2} className="am-muted-chevron" />
                </button>

                <div className="am-guide-carousel">
                  {basket.count > 0 && (
                    <div
                      className="am-guide-card is-draft"
                      onClick={() => onOpenRoutePlanner()}
                      role="button"
                      tabIndex={0}
                      aria-label={`待规划，${basket.count} 个地点，点击去规划`}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenRoutePlanner();
                        }
                      }}
                    >
                      <div className="am-guide-cover is-draft-cover">
                        <Route size={34} strokeWidth={1.7} className="am-guide-cover-ico" />
                        <div className="am-guide-cover-fade" aria-hidden="true" />
                      </div>
                      <div className="am-guide-meta">
                        <div className="am-guide-title">待规划</div>
                        <div className="am-guide-sub is-draft-count">{basket.count} 个地点</div>
                      </div>
                    </div>
                  )}
                  {routeCards.map((card) => (
                    <div
                      key={card.id}
                      className="am-guide-card"
                      onClick={() => onOpenSavedRoutes(card.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenSavedRoutes(card.id);
                        }
                      }}
                    >
                      <div
                        className="am-guide-cover"
                        style={card.coverUrl ? undefined : { background: card.palette }}
                      >
                        {card.coverUrl ? (
                          <img src={card.coverUrl} alt={card.title} />
                        ) : (
                          <Route size={32} strokeWidth={1.6} className="am-guide-cover-ico" />
                        )}
                        <div className="am-guide-cover-fade" aria-hidden="true" />
                        <button
                          type="button"
                          className={`am-guide-card-more${routeMenu?.cardId === card.id ? ' is-menu-open' : ''}`}
                          aria-label={`更多操作：${card.title}`}
                          aria-haspopup="menu"
                          aria-expanded={routeMenu?.cardId === card.id}
                          onClick={(e) => openRouteCardMenu(e, card)}
                        >
                          <MoreHorizontal size={15} strokeWidth={2.2} />
                        </button>
                      </div>
                      <div className="am-guide-meta">
                        <div className="am-guide-title">{card.title}</div>
                        <div className="am-guide-sub">{card.subtitle}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* 4. 底部操作胶囊与版本入口（「标记我的位置」已移入「添加地点」） */}
              <section className="am-bottom-actions">
                <div className="am-more-wrap am-share-loc-wrap">
                  <button
                    type="button"
                    className={`am-home-pill-btn ${shareLocCopied ? 'is-copied' : ''}`}
                    disabled={shareLocBusy !== null}
                    aria-haspopup="menu"
                    aria-expanded={shareLocMenuOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenuId(null);
                      setRouteMenu(null);
                      setShareLocMenuOpen((prev) => !prev);
                    }}
                  >
                    {shareLocBusy !== null ? (
                      <span className="ya-breathe" />
                    ) : shareLocCopied ? (
                      <Check size={20} strokeWidth={2.4} />
                    ) : (
                      <Share size={20} strokeWidth={2.1} />
                    )}
                    <span>
                      {shareLocBusy === 'image'
                        ? '正在生成位置卡片…'
                        : shareLocBusy === 'copy'
                          ? '正在获取当前位置…'
                          : shareLocCopied
                            ? '已复制地点名称'
                            : '共享我的位置'}
                    </span>
                  </button>

                  <GlassMenu open={shareLocMenuOpen} className="am-popover-menu am-share-loc-menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="am-popover-item"
                      onClick={() => {
                        setShareLocMenuOpen(false);
                        setShareLocBusy('image');
                        void onShareMyLocationImage().finally(() => setShareLocBusy(null));
                      }}
                    >
                      <ImageIcon size={15} strokeWidth={2} />
                      <span>分享位置图片</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="am-popover-item"
                      onClick={() => {
                        setShareLocMenuOpen(false);
                        setShareLocBusy('copy');
                        void onCopyMyLocationName()
                          .then((copied) => {
                            if (!copied) return;
                            setShareLocCopied(true);
                            if (shareLocCopiedTimerRef.current !== null) {
                              window.clearTimeout(shareLocCopiedTimerRef.current);
                            }
                            shareLocCopiedTimerRef.current = window.setTimeout(
                              () => setShareLocCopied(false),
                              2200,
                            );
                          })
                          .finally(() => setShareLocBusy(null));
                      }}
                    >
                      <Copy size={15} strokeWidth={2} />
                      <span>复制地点名称</span>
                    </button>
                  </GlassMenu>
                </div>

                <div className="am-split-pill-row">
                  <button
                    type="button"
                    className="am-home-pill-btn half"
                    onClick={onOpenFeedback}
                  >
                    <MessageSquareWarning size={18} strokeWidth={2.1} aria-hidden="true" />
                    <span>报告问题</span>
                  </button>
                  <button
                    type="button"
                    className="am-home-pill-btn half"
                    disabled={checkingUpdate}
                    onClick={() => onCheckUpdate?.()}
                  >
                    <RefreshCw
                      size={18}
                      strokeWidth={2.1}
                      className={checkingUpdate ? 'v13-spin' : undefined}
                      aria-hidden="true"
                    />
                    <span>{checkingUpdate ? '检查中…' : '检查更新'}</span>
                    {hasAvailableUpdate && !checkingUpdate && (
                      <span className="settings-update-dot" aria-label="有新版本可用" />
                    )}
                  </button>
                </div>

                <div className="am-version-footer">
                  <button
                    type="button"
                    className="am-version-btn ya-mono"
                    onClick={handleVersionTap}
                  >
                    v{APP_VERSION}
                  </button>
                  <span className="am-version-dot" aria-hidden="true">·</span>
                  <a
                    href={GITHUB_REPO_URL}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="am-github-link"
                    onClick={(e) => {
                      if (!isNativeApp()) return;
                      e.preventDefault();
                      void openExternalUrl(GITHUB_REPO_URL);
                    }}
                  >
                    <span>GitHub</span>
                    <ChevronRight size={13} strokeWidth={2.4} />
                  </a>
                </div>
              </section>
            </div>
          )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* 图1 / 图3：已置顶 & 已存地点 底部悬浮玻璃双钮 / 编辑完成钮 / 多选批量删除栏 */}
      {!isCollapsed && isManagedPlacesSubview && !isEditingPlaces && (
        <div className="am-floating-pill-dock">
          <div className="am-glass-action-pill dual" data-glass-host="">
            <LiquidGlassLayer tier="prism" satelliteVeil={false} />
            <button
              type="button"
              className="am-dock-icon-btn"
              onClick={() => {
                setOpenMenuId(null);
                if (subview === 'places-pinned') {
                  setPinSheetOpen(true);
                } else {
                  onOpenAddSheet();
                }
              }}
              title={subview === 'places-pinned' ? '添加置顶' : '添加地点'}
              aria-label={subview === 'places-pinned' ? '添加置顶' : '添加地点'}
            >
              <SquarePlus size={21} strokeWidth={2} />
            </button>
            <button
              type="button"
              className="am-dock-icon-btn"
              disabled={activeEditablePlaces.length === 0}
              onClick={() => {
                setOpenMenuId(null);
                setMultiSelectMode(false);
                setSelectedEditIds(new Set());
                setEditingSubview(subview);
              }}
              title={subview === 'places-pinned' ? '编辑已置顶地点' : '编辑已存地点'}
              aria-label={subview === 'places-pinned' ? '编辑已置顶地点' : '编辑已存地点'}
            >
              <Pencil size={19} strokeWidth={2} />
            </button>
          </div>
        </div>
      )}

      {!isCollapsed && isEditingPlaces && !multiSelectMode && (
        <button
          type="button"
          className="am-edit-done-fab"
          aria-label="完成编辑"
          title="完成编辑"
          onClick={() => {
            setEditingSubview(null);
            setMultiSelectMode(false);
            setSelectedEditIds(new Set());
          }}
        >
          <Check size={24} strokeWidth={2.7} />
        </button>
      )}

      {!isCollapsed && isEditingPlaces && multiSelectMode && (
        <div className="am-floating-pill-dock">
          <div className="am-glass-action-pill am-multiselect-dock-pill" data-glass-host="">
            <LiquidGlassLayer tier="prism" satelliteVeil={false} />
            {subview === 'places-saved' ? (
              <>
                <button
                  type="button"
                  className="am-multiselect-action-btn am-multiselect-pin-btn"
                  disabled={selectedEditablePlaces.length === 0}
                  onClick={handleBatchTogglePin}
                >
                  {allSelectedArePinned ? (
                    <PinOff size={16} strokeWidth={2.1} />
                  ) : (
                    <Pin size={16} strokeWidth={2.1} />
                  )}
                  <span>
                    {selectedEditablePlaces.length > 0
                      ? allSelectedArePinned
                        ? `取消置顶 (${selectedEditablePlaces.length})`
                        : `置顶 (${selectedEditablePlaces.length})`
                      : '置顶'}
                  </span>
                </button>
                <span className="am-multiselect-divider" aria-hidden="true" />
                <button
                  type="button"
                  className="am-multiselect-action-btn am-multiselect-delete-btn"
                  disabled={selectedEditablePlaces.length === 0}
                  onClick={() => {
                    if (selectedEditablePlaces.length === 0) return;
                    setPendingDelete({
                      scope: 'places-saved',
                      items: selectedEditablePlaces,
                    });
                  }}
                >
                  <Trash2 size={16} strokeWidth={2.1} />
                  <span>
                    {selectedEditablePlaces.length > 0
                      ? `删除 (${selectedEditablePlaces.length})`
                      : '删除'}
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="am-multiselect-action-btn am-multiselect-delete-btn"
                disabled={selectedEditablePlaces.length === 0}
                onClick={() => {
                  if (selectedEditablePlaces.length === 0) return;
                  setPendingDelete({
                    scope: 'places-pinned',
                    items: selectedEditablePlaces,
                  });
                }}
              >
                <PinOff size={17} strokeWidth={2.1} />
                <span>
                  {selectedEditablePlaces.length > 0
                    ? `取消置顶 (${selectedEditablePlaces.length})`
                    : '选择要取消置顶的地点'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 你的路线清单全屏子页底部居中悬浮玻璃按钮 [ + ] */}
      {!isCollapsed && subview === 'routes' && (
        <div className="am-floating-pill-dock">
          <div className="am-glass-action-pill single" data-glass-host="">
            <LiquidGlassLayer tier="prism" satelliteVeil={false} />
            <button
              type="button"
              className="am-dock-icon-btn"
              onClick={onOpenRoutePlanner}
              title="新建与规划路线"
              aria-label="新建与规划路线"
            >
              <Plus size={20} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      )}

      {/* 图2：添加置顶子弹层 */}
      <PinPlacesSheet
        open={pinSheetOpen}
        places={orderedSavedPlaces}
        pinnedIds={pinnedIds}
        onTogglePin={(place) => {
          const pinned = togglePin(place.id);
          if (pinned) glassHaptics.snap();
          else glassHaptics.selection();
        }}
        onOpenAddNewPlace={onOpenAddSheet}
        onClose={() => setPinSheetOpen(false)}
      />

      {/* 路线清单卡片「•••」液态玻璃浮层菜单 */}
      <RouteCardContextMenu
        target={routeMenu}
        onClose={() => setRouteMenu(null)}
        onDelete={(target) => {
          setPendingDelete({ scope: 'route-saved', routeId: target.cardId, title: target.title });
        }}
        onShare={(target) => {
          void onShareSavedRoute(target.cardId, target.title);
        }}
      />

      {/* 删除 / 取消置顶 玻璃样式交互确认框 */}
      <GlassConfirmDialog
        open={pendingDelete !== null && confirmDialogCopy !== null}
        title={confirmDialogCopy?.title ?? ''}
        description={confirmDialogCopy?.description}
        confirmLabel={confirmDialogCopy?.confirmLabel ?? '确认'}
        tone="danger"
        busy={deletingPending}
        onConfirm={handleConfirmPendingDelete}
        onCancel={() => {
          if (!deletingPending) setPendingDelete(null);
        }}
      />
    </section>
  );
}
