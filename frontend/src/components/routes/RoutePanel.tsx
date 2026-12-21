// SPDX-License-Identifier: AGPL-3.0-only
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  type AnimationPlaybackControls,
} from 'motion/react';
import NumberFlow from '@number-flow/react';
import {
  AlertTriangle,
  Car,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flag,
  FolderPlus,
  Footprints,
  MapPin,
  Maximize2,
  MoreHorizontal,
  Navigation,
  Pencil,
  Plus,
  RotateCcw,
  Route,
  Save,
  Share,
  Sparkles,
  TrainFront,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { api, getFriendlyErrorMessage, isLocationSettingsError } from '../../api/client';
import type {
  Basket,
  CoordinateInput,
  PlaceCollection,
  PlaceDetail,
  PlaceSummary,
  RouteDetail,
  RouteDraft,
  RouteLocation,
  RouteMode,
  RoutePlan,
  SavedRoute,
} from '../../api/types';
import { isNativeApp } from '../../local/amapKeys';
import { useAppPreferences } from '../../utils/appPreferences';
import { formatDistance, formatTimestamp } from '../../utils/format';
import { glassHaptics } from '../../utils/glassHaptics';
import { applyRubberBand, GLASS_SPRING } from '../../utils/glassOptics';
import { openAppSettings, openExternalUrl } from '../../utils/nativeBridge';
import {
  buildExternalNavUrl,
  formatRouteDuration,
  getCurrentRouteLocation,
  pinRouteLocation,
  placeRouteLocation,
  ROUTE_MODE_LABELS,
  ROUTE_STOP_LIMIT,
  suggestStopOrder,
} from '../../utils/routes';
import {
  buildRouteExportData,
  canExportRoute,
  routeExportSourceFromDetail,
  type RouteExportData,
} from '../../utils/routeExport';
import type { MapRouteOverlay, MapRoutePoint } from '../MapCanvas/FallbackCanvasMap';
import { GlassConfirmDialog } from '../glass/GlassConfirmDialog';
import { GlassMenu } from '../glass/GlassMenu';
import { LiquidGlassLayer } from '../glass/LiquidGlassLayer';
import { TextMorph } from '../glass/TextMorph';
import { OrderedRouteStops } from './OrderedRouteStops';
import { CitywalkPlannerSheet, type CitywalkAppliedPlan } from './CitywalkPlannerSheet';
import { RouteFinishSheet } from './RouteFinishSheet';
import { RoutePointPicker } from './RoutePointPicker';
import { RouteResults } from './RouteResults';

const LazyRouteExportSheet = lazy(() =>
  import('./RouteExportSheet').then((m) => ({ default: m.RouteExportSheet })),
);
import {
  isRouteFullyCheckedIn,
  mergeEphemeralRoutePath,
  routeCollectionDraft,
  stripEphemeralFieldsDeep,
  stripPlanGeometry,
} from './routeFlow';
import '../../styles/v13-cards-polish.css';

export type MobileRouteSnap = 'collapsed' | 'half' | 'expanded';

export interface MobileRouteVisualState {
  heightPx: number;
  liftPx: number;
  mapControlsOpacity: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

const ROUTE_COLLAPSED_BOTTOM_MARGIN = 24;
const ROUTE_COLLAPSED_HEIGHT = 64;
const ROUTE_OPEN_SHEET_INSET = 8;
const ROUTE_DOCK_TRAVEL = 84 - (ROUTE_COLLAPSED_BOTTOM_MARGIN - ROUTE_OPEN_SHEET_INSET);
const ROUTE_OPAQUE_VIEWPORT_RATIO = 0.8;
const ROUTE_MAP_CONTROLS_FADE_FRACTION = 0.3;

export const initialMobileRouteVisualState: MobileRouteVisualState = {
  heightPx: 438,
  liftPx: 438 + ROUTE_OPEN_SHEET_INSET,
  mapControlsOpacity: 1,
};

function getRouteSnapHeights(viewportH: number) {
  const collapsed = ROUTE_COLLAPSED_HEIGHT;
  const half = Math.max(356, Math.round(viewportH * 0.52));
  const expanded = Math.max(half + 140, Math.round(viewportH * 0.92));
  return { collapsed, half, expanded };
}

function getRoutePanelHeight(lift: number, collapsedLift: number): number {
  const dock = clamp((lift - collapsedLift) / ROUTE_DOCK_TRAVEL, 0, 1);
  return (
    lift -
    (ROUTE_OPEN_SHEET_INSET +
      (1 - dock) * (ROUTE_COLLAPSED_BOTTOM_MARGIN - ROUTE_OPEN_SHEET_INSET))
  );
}

interface Props {
  isMobile: boolean;
  mobileSnap?: MobileRouteSnap;
  onMobileSnapChange?: (snap: MobileRouteSnap) => void;
  onMobileVisualStateChange?: (state: MobileRouteVisualState) => void;
  places?: PlaceSummary[];
  collections: PlaceCollection[];
  basket: Basket;
  allowPoiSearch?: boolean;
  initialView: 'edit' | 'saved';
  initialRouteId?: string;
  initialStops?: RouteLocation[];
  initialName?: string;
  pickingOnMap: boolean;
  onPickOnMap: (onPicked: (coordinate: CoordinateInput) => void) => void;
  onRoutePreviewChange: (overlay: MapRouteOverlay | null) => void;
  onFocusCoordinate: (lng: number, lat: number) => void;
  onFitCoordinates: (coords: Array<{ lng: number; lat: number }>) => void;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  exportOpen: boolean;
  onOpenExport: () => void;
  onCloseExport: () => void;
  onExportSavedRoute: (id: string, name: string) => Promise<void>;
  onSavedRouteUpdated?: (route: RouteDetail) => void;
  onSavedRouteDeleted?: (routeId: string) => void;
  /** LOOP-04: receives the collection created from a saved route. */
  onCollectionSaved?: (collection: PlaceCollection) => void;
  /** v1.3.1: refreshes place library when Citywalk planner saves AMap-discovered stops. */
  onPlacesCreated?: (places: PlaceDetail[]) => Promise<void> | void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
  onClose: () => void;
}

interface Editor {
  id?: string;
  name: string;
  mode: RouteMode;
  origin: RouteLocation | null;
  stops: RouteLocation[];
  endKind: RouteDraft['endKind'];
  destination: RouteLocation | null;
}

type PickTarget =
  | { kind: 'origin' | 'finish' | 'destination' | 'add' | 'navigation' }
  | { kind: 'replace'; index: number };

const PICK_LABELS: Record<PickTarget['kind'], string> = {
  origin: '选择出发起点',
  finish: '更改终点',
  destination: '选择终点',
  add: '添加途经地点',
  replace: '替换途经地点',
  navigation: '选择实际出发点',
};

const MODE_META: Array<{ mode: RouteMode; label: string; shortLabel: string }> = [
  { mode: 'transit', label: '公交 / 地铁', shortLabel: '公交地铁' },
  { mode: 'walking', label: '步行', shortLabel: '步行' },
  { mode: 'driving', label: '驾车 / 打车', shortLabel: '驾车打车' },
];

const FINISH_TYPES = [
  { value: 'last_stop' as const, label: '在最后一站结束', icon: Flag },
  { value: 'return_to_origin' as const, label: '返回起点', icon: Undo2 },
  { value: 'custom' as const, label: '另选地点', icon: MapPin },
];

function ModeIcon({ mode, size = 14 }: { mode: RouteMode; size?: number }) {
  if (mode === 'walking') return <Footprints size={size} strokeWidth={1.9} />;
  if (mode === 'driving') return <Car size={size} strokeWidth={1.9} />;
  return <TrainFront size={size} strokeWidth={1.9} />;
}

function RouteEndpointTitle({
  location,
  kind,
  placeholder,
  returnsToOrigin = false,
}: {
  location: RouteLocation | null;
  kind: 'origin' | 'destination';
  placeholder?: string;
  returnsToOrigin?: boolean;
}) {
  const isOrigin = kind === 'origin';
  return (
    <span className="am-route-endpoint-copy am-route-stop-title">
      <span className={`am-route-row-title${location ? '' : ' placeholder'}`}>
        {location?.name ?? placeholder}
        {location && !location.amapCoordinate && '（已删除）'}
      </span>
      {(location || !isOrigin) && (
        <span className={isOrigin ? 'am-route-start-tag' : 'am-route-end-tag'}>
          {isOrigin ? '起点' : returnsToOrigin ? '终点（返回起点）' : '终点'}
        </span>
      )}
    </span>
  );
}

function draftFromEditor(editor: Editor): RouteDraft | null {
  if (
    !editor.origin?.amapCoordinate ||
    (editor.endKind === 'custom' && !editor.destination?.amapCoordinate) ||
    editor.stops.length === 0 ||
    editor.stops.length > ROUTE_STOP_LIMIT
  ) {
    return null;
  }
  const stopIds = editor.stops.flatMap((stop) =>
    stop.endpoint.kind === 'place' ? [stop.endpoint.placeId] : [],
  );
  return {
    mode: editor.mode,
    origin: editor.origin.endpoint,
    stopIds,
    endKind: editor.endKind,
    destination: editor.endKind === 'custom' ? editor.destination?.endpoint : null,
  };
}

function buildOverlayFromPoints(params: {
  mode: RouteMode;
  origin: RouteLocation | null;
  stops: RouteLocation[];
  endKind: RouteDraft['endKind'];
  destination: RouteLocation | null;
  completedIds?: Set<string>;
  nextIndex?: number;
}): MapRouteOverlay | null {
  const { mode, origin, stops, endKind, destination, completedIds, nextIndex = -1 } = params;
  const points: MapRoutePoint[] = [];

  if (origin?.amapCoordinate) {
    points.push({
      key: 'route-origin',
      kind: 'origin',
      name: origin.name,
      lng: origin.amapCoordinate.lng,
      lat: origin.amapCoordinate.lat,
    });
  }

  stops.forEach((stop, idx) => {
    if (!stop.amapCoordinate) return;
    const placeId = stop.endpoint.kind === 'place' ? stop.endpoint.placeId : undefined;
    points.push({
      key: `route-stop-${placeId ?? idx}`,
      kind: 'stop',
      index: idx + 1,
      name: stop.name,
      lng: stop.amapCoordinate.lng,
      lat: stop.amapCoordinate.lat,
      completed: placeId ? completedIds?.has(placeId) : false,
      isNext: idx === nextIndex,
      placeId,
    });
  });

  if (endKind === 'custom' && destination?.amapCoordinate) {
    points.push({
      key: 'route-destination',
      kind: 'destination',
      name: destination.name,
      lng: destination.amapCoordinate.lng,
      lat: destination.amapCoordinate.lat,
    });
  } else if (endKind === 'return_to_origin' && origin?.amapCoordinate && points.length > 1) {
    points.push({
      key: 'route-return-origin',
      kind: 'origin',
      name: origin.name,
      lng: origin.amapCoordinate.lng,
      lat: origin.amapCoordinate.lat,
    });
  }

  return points.length > 0 ? { points, mode } : null;
}

export function RoutePanel({
  isMobile,
  mobileSnap = 'half',
  onMobileSnapChange,
  onMobileVisualStateChange,
  places = [],
  collections,
  basket,
  allowPoiSearch = true,
  initialView,
  initialRouteId,
  initialStops,
  initialName,
  pickingOnMap,
  onPickOnMap,
  onRoutePreviewChange,
  onFocusCoordinate,
  onFitCoordinates,
  onNotify,
  exportOpen,
  onOpenExport,
  onCloseExport,
  onExportSavedRoute,
  onSavedRouteUpdated,
  onSavedRouteDeleted,
  onCollectionSaved,
  onPlacesCreated,
  registerBackHandler,
  onClose,
}: Props) {
  const { prefs } = useAppPreferences();
  const collectionPlaceIds = useMemo(() => {
    const ids = collections.flatMap((collection) => collection.placeIds);
    return ids.length > 0 ? new Set(ids) : undefined;
  }, [collections]);
  const [view, setView] = useState<'edit' | 'saved' | 'trip'>(() =>
    initialRouteId ? 'trip' : initialView,
  );
  const [editor, setEditor] = useState<Editor>(() => ({
    name: initialName ?? '',
    mode: prefs.defaultRouteMode,
    origin: null,
    stops: initialStops
      ? initialStops.slice(0, ROUTE_STOP_LIMIT)
      : basket.items.map(placeRouteLocation),
    endKind: 'last_stop',
    destination: null,
  }));
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([]);
  const [trip, setTrip] = useState<RouteDetail | null>(null);
  const [loadingTrip, setLoadingTrip] = useState(Boolean(initialRouteId));
  const [pick, setPick] = useState<PickTarget | null>(null);
  const [plan, setPlan] = useState<RoutePlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [retrying, setRetrying] = useState<number | null>(null);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingDeleteRoute, setPendingDeleteRoute] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [savedMenuId, setSavedMenuId] = useState<string | null>(null);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [nameInputFocused, setNameInputFocused] = useState(false);
  const [navigationFallback, setNavigationFallback] = useState<{
    message: string;
    showSettings: boolean;
  } | null>(null);
  const [error, setError] = useState('');
  const [suggestedStops, setSuggestedStops] = useState<RouteLocation[] | null>(null);
  // LOOP-03: gentle "also mark as visited?" sync bar after checking a stop in
  const [visitedPrompt, setVisitedPrompt] = useState<{ placeId: string; name: string } | null>(null);
  const [visitedOverrides, setVisitedOverrides] = useState<ReadonlySet<string>>(() => new Set());
  const [finishOpen, setFinishOpen] = useState(false);
  const [citywalkOpen, setCitywalkOpen] = useState(false);
  const finishCardShownRef = useRef<string | null>(null);
  // Mobile 3-stop continuous liquid-glass sheet state
  const [viewportH, setViewportH] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844,
  );
  const [sheetDragging, setSheetDragging] = useState(false);
  const [sheetSettling, setSheetSettling] = useState(false);
  const [settledSnap, setSettledSnap] = useState<MobileRouteSnap>(mobileSnap);
  const [isPillGlass, setIsPillGlass] = useState(() => mobileSnap === 'collapsed');
  const sheetRef = useRef<HTMLElement | null>(null);
  const [mobileScrolled, setMobileScrolled] = useState(false);

  const planAbort = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const tripRequestSeq = useRef(0);
  const autoFittedKeyRef = useRef<string | null>(null);
  const initialRouteLoadedRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sheetDragRef = useRef<{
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
    mounted.current = true;
    return () => {
      mounted.current = false;
      planAbort.current?.abort();
      onRoutePreviewChange(null);
    };
  }, [onRoutePreviewChange]);

  useEffect(() => {
    if (!savedMenuId && !modeMenuOpen) return;
    const onDocPointer = (e: PointerEvent) => {
      if (e.target instanceof Element && !e.target.closest('.am-more-wrap')) {
        setSavedMenuId(null);
        setModeMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDocPointer);
    return () => document.removeEventListener('pointerdown', onDocPointer);
  }, [savedMenuId, modeMenuOpen]);

  useEffect(() => {
    if (view !== 'edit') {
      setSuggestedStops(null);
      setModeMenuOpen(false);
    }
    setSavedMenuId(null);
    setMobileScrolled(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [view, trip?.id]);

  useEffect(() => {
    if (pick && isMobile && mobileSnap !== 'expanded') {
      onMobileSnapChange?.('expanded');
    }
  }, [pick, isMobile, mobileSnap, onMobileSnapChange]);

  useEffect(() => {
    if (mobileSnap === 'collapsed') {
      setSavedMenuId(null);
      setModeMenuOpen(false);
    }
  }, [mobileSnap]);

  // Mobile continuous sheet physics (mirrors MobileHomeSheet & PlaceDetailPanel)
  const heights = useMemo(() => getRouteSnapHeights(viewportH), [viewportH]);
  const opaqueHeight = clamp(
    viewportH * ROUTE_OPAQUE_VIEWPORT_RATIO,
    heights.collapsed + 1,
    heights.expanded,
  );
  const mapControlsFadeDistance =
    (heights.expanded - heights.half) * ROUTE_MAP_CONTROLS_FADE_FRACTION;
  const collapsedLift = heights.collapsed + ROUTE_COLLAPSED_BOTTOM_MARGIN;
  const targetLift =
    mobileSnap === 'collapsed' ? collapsedLift : heights[mobileSnap] + ROUTE_OPEN_SHEET_INSET;
  const visualLift = useMotionValue(reduceMotion ? targetLift : collapsedLift);
  const isMoving = sheetDragging || sheetSettling;
  const isCollapsed = isMobile && mobileSnap === 'collapsed' && !isMoving;
  const isOpaque = isMobile && mobileSnap === 'expanded' && !isMoving;

  useLayoutEffect(() => {
    if (!isMobile || sheetDragging) return;
    const distance = targetLift - visualLift.get();
    const momentum = releaseVelocity.current ?? visualLift.getVelocity();
    releaseVelocity.current = null;
    if (reduceMotion || (Math.abs(distance) < 0.25 && Math.abs(momentum) < 6)) {
      visualLift.jump(targetLift);
      setSheetSettling(false);
      setSettledSnap(mobileSnap);
      return;
    }

    setSheetSettling(true);
    const maxVelocity =
      momentum * distance < 0 ? 310 : Math.min(1450, 140 + Math.abs(distance) * 12);
    const animation = animate(visualLift, targetLift, {
      ...GLASS_SPRING,
      velocity: clamp(momentum, -maxVelocity, maxVelocity),
      restDelta: 0.25,
      restSpeed: 6,
      onComplete: () => {
        settleAnimation.current = null;
        setSheetSettling(false);
        setSettledSnap(mobileSnap);
      },
    });
    settleAnimation.current = animation;
    return () => animation.stop();
  }, [isMobile, sheetDragging, reduceMotion, mobileSnap, targetLift, visualLift]);

  const reportLift = useCallback(
    (lift: number) => {
      if (!isMobile) return;
      sheetRef.current?.style.setProperty('--am-route-lift', String(lift));
      const heightPx = getRoutePanelHeight(lift, collapsedLift);
      const fade = clamp((heightPx - heights.half) / mapControlsFadeDistance, 0, 1);
      setIsPillGlass((prev) => {
        const next = heightPx < 88;
        return prev === next ? prev : next;
      });
      onMobileVisualStateChange?.({
        heightPx,
        liftPx: lift,
        mapControlsOpacity: 1 - fade * fade * (3 - 2 * fade),
      });
    },
    [isMobile, collapsedLift, heights.half, mapControlsFadeDistance, onMobileVisualStateChange],
  );
  useMotionValueEvent(visualLift, 'change', reportLift);

  useEffect(() => {
    if (!isMobile || pickingOnMap) return;
    reportLift(visualLift.get());
  }, [isMobile, pickingOnMap, reportLift, visualLift]);

  // Lookup place metadata & cover images across library + basket
  const placeMetaById = useMemo(() => {
    const map = new Map<string, PlaceSummary>();
    for (const p of places) map.set(p.id, p);
    for (const item of basket.items) {
      if (!map.has(item.id)) map.set(item.id, item);
    }
    return map;
  }, [places, basket.items]);

  useEffect(() => {
    if (view !== 'saved') return;
    const controller = new AbortController();
    setLoadingSaved(true);
    api
      .listSavedRoutes(controller.signal)
      .then((routes) => {
        if (!controller.signal.aborted) setSavedRoutes(routes);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setError(getFriendlyErrorMessage(failure, '无法加载保存的路线'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSaved(false);
      });
    return () => controller.abort();
  }, [view]);

  const clearPlan = useCallback(() => {
    planAbort.current?.abort();
    setPlan(null);
    setPlanning(false);
    setRetrying(null);
    setError('');
    setSuggestedStops(null);
    setVisitedPrompt(null);
  }, []);

  const calculate = useCallback(
    async (body: RouteDraft, userTriggered = false) => {
      clearPlan();
      const controller = new AbortController();
      planAbort.current = controller;
      setPlanning(true);
      try {
        const result = await api.planRoute(body, controller.signal);
        if (!controller.signal.aborted) {
          setPlan(result);
          if (userTriggered) glassHaptics.confirm();
        }
      } catch (failure) {
        if (!controller.signal.aborted) {
          if (userTriggered) glassHaptics.reject();
          setError(getFriendlyErrorMessage(failure, '路线计算失败'));
        }
      } finally {
        if (!controller.signal.aborted) setPlanning(false);
      }
    },
    [clearPlan],
  );

  const openTrip = useCallback(
    async (id: string) => {
      const reqId = ++tripRequestSeq.current;
      setBusy(true);
      setLoadingTrip(true);
      setError('');
      setSavedMenuId(null);
      setPick(null);
      setTrip(null);
      setView('trip');
      onCloseExport();
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      try {
        const result = await api.getSavedRoute(id);
        if (!mounted.current || tripRequestSeq.current !== reqId) return;
        autoFittedKeyRef.current = null;
        // A route that was already finished keeps its card behind the explicit entry.
        if (isRouteFullyCheckedIn(result)) finishCardShownRef.current = result.id;
        setTrip(result);
        setView('trip');
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
        void calculate(result.draft);
      } catch (failure) {
        if (mounted.current && tripRequestSeq.current === reqId) {
          setError(getFriendlyErrorMessage(failure, '无法打开保存的路线'));
          setView('saved');
        }
      } finally {
        if (mounted.current && tripRequestSeq.current === reqId) {
          setBusy(false);
          setLoadingTrip(false);
        }
      }
    },
    [calculate, onCloseExport],
  );

  // Load direct target saved route when opened from Home/Routes card
  useEffect(() => {
    if (!initialRouteId || initialRouteLoadedRef.current === initialRouteId) return;
    initialRouteLoadedRef.current = initialRouteId;
    void openTrip(initialRouteId);
  }, [initialRouteId, openTrip]);

  const draft = draftFromEditor(editor);
  const endAtLastStop = editor.endKind === 'last_stop';
  const editorEndPoint = editor.endKind === 'return_to_origin' ? editor.origin : editor.destination;
  const currentMode = view === 'trip' && trip ? trip.draft.mode : editor.mode;
  const completed = useMemo(() => new Set(trip?.completedStopIds), [trip?.completedStopIds]);
  const nextIndex =
    trip?.stops.findIndex(
      (stop) =>
        stop.amapCoordinate &&
        stop.endpoint.kind === 'place' &&
        !completed.has(stop.endpoint.placeId),
    ) ?? -1;
  const next =
    nextIndex >= 0
      ? trip?.stops[nextIndex]
      : trip?.draft.endKind === 'last_stop'
        ? null
        : trip?.destination;
  const previous = trip?.stops
    .slice(0, nextIndex < 0 ? undefined : nextIndex)
    .reverse()
    .find((stop) => stop.amapCoordinate);
  const nextPlace = next?.amapCoordinate ? next : null;

  const validTripStops = trip?.stops.filter((stop) => Boolean(stop.amapCoordinate)) ?? [];
  const tripLastStop = trip?.draft.endKind === 'last_stop' ? validTripStops.at(-1) : null;
  const completedCount = validTripStops.filter(
    (stop) => stop.endpoint.kind === 'place' && completed.has(stop.endpoint.placeId),
  ).length;
  const progressPct =
    validTripStops.length > 0 ? Math.round((completedCount / validTripStops.length) * 100) : 0;

  const planMetrics = useMemo(() => {
    if (!plan) return null;
    const estimates = plan.legs.flatMap((leg) => (leg.estimate ? [leg.estimate] : []));
    if (estimates.length === 0) return null;
    const seconds = estimates.reduce((sum, item) => sum + item.durationSeconds, 0);
    const meters = estimates.reduce((sum, item) => sum + item.distanceMeters, 0);
    return {
      durationText: formatRouteDuration(seconds),
      distanceText: formatDistance(meters),
      partial: estimates.length < plan.legs.length,
    };
  }, [plan]);

  const heroCoverUrl = useMemo(() => {
    const stops = view === 'trip' && trip ? trip.stops : editor.stops;
    for (const stop of stops) {
      if (stop.endpoint.kind === 'place') {
        const cover = placeMetaById.get(stop.endpoint.placeId)?.coverImageUrl;
        if (cover) return cover;
      }
    }
    return basket.items.find((item) => item.coverImageUrl)?.coverImageUrl ?? null;
  }, [view, trip, editor.stops, placeMetaById, basket.items]);

  const liveExportData = useMemo<RouteExportData | null>(() => {
    // AMap 3.5 / 7.3: live route geometry never reaches an export payload.
    const exportPlan = stripPlanGeometry(plan);
    if (view === 'trip' && trip) {
      return buildRouteExportData(routeExportSourceFromDetail(trip, exportPlan));
    }
    if (view === 'edit') {
      return buildRouteExportData({
        name: editor.name,
        mode: editor.mode,
        origin: editor.origin,
        stops: editor.stops,
        endKind: editor.endKind,
        destination: editor.destination,
        plan: exportPlan,
      });
    }
    return null;
  }, [view, trip, editor, plan]);

  const canExportLive = liveExportData !== null && canExportRoute(liveExportData);
  const routeExportSheet = exportOpen ? (
    <Suspense fallback={null}>
      <LazyRouteExportSheet
        isMobile={isMobile}
        data={liveExportData}
        onNotify={onNotify}
        onClose={onCloseExport}
      />
    </Suspense>
  ) : null;
  const applyCitywalkPlan = useCallback(
    async (applied: CitywalkAppliedPlan) => {
      if (applied.createdPlaces.length > 0) {
        await onPlacesCreated?.(applied.createdPlaces);
      }
      const hasExistingOrigin = Boolean(editor.origin?.amapCoordinate);
      let nextOrigin = hasExistingOrigin ? editor.origin : null;
      let nextStops = applied.stops.slice(0, ROUTE_STOP_LIMIT);
      if (!hasExistingOrigin && applied.stops.length >= 2) {
        nextOrigin = applied.stops[0];
        nextStops = applied.stops.slice(1, ROUTE_STOP_LIMIT + 1);
      }
      const nextEditor: Editor = {
        ...editor,
        id: undefined,
        name: applied.title,
        mode: applied.mode,
        origin: nextOrigin,
        stops: nextStops,
        endKind: 'last_stop',
        destination: null,
      };
      clearPlan();
      setPick(null);
      setNavigationFallback(null);
      autoFittedKeyRef.current = null;
      setEditor(nextEditor);
      setView('edit');
      const nextDraft = draftFromEditor(nextEditor);
      if (nextDraft) {
        void calculate(nextDraft, true);
      }
    },
    [editor, onPlacesCreated, clearPlan, calculate],
  );

  const citywalkPlannerSheet = (
    <CitywalkPlannerSheet
      open={citywalkOpen}
      isMobile={isMobile}
      places={places}
      initialMode={editor.mode}
      origin={editor.origin}
      onApplyPlan={applyCitywalkPlan}
      onNotify={onNotify}
      onClose={() => setCitywalkOpen(false)}
    />
  );

  const routeFinishSheet = (
    <RouteFinishSheet
      isMobile={isMobile}
      open={finishOpen && view === 'trip'}
      data={liveExportData}
      onNotify={onNotify}
      onClose={() => setFinishOpen(false)}
    />
  );

  // LOOP-03: open the completion memorial card once a saved route is fully checked in.
  const routeFullyCheckedIn = view === 'trip' && isRouteFullyCheckedIn(trip);
  useEffect(() => {
    if (!routeFullyCheckedIn || !trip) return;
    if (finishCardShownRef.current === trip.id) return;
    finishCardShownRef.current = trip.id;
    glassHaptics.confirm();
    setFinishOpen(true);
  }, [routeFullyCheckedIn, trip]);

  // Build active map overlay from current edit/trip state
  const activeOverlay = useMemo<MapRouteOverlay | null>(() => {
    if (view === 'saved') return null;
    const base =
      view === 'trip' && trip
        ? buildOverlayFromPoints({
            mode: trip.draft.mode,
            origin: trip.origin,
            stops: trip.stops,
            endKind: trip.draft.endKind,
            destination: trip.draft.endKind === 'custom' ? trip.destination : null,
            completedIds: completed,
            nextIndex,
          })
        : buildOverlayFromPoints({
            mode: editor.mode,
            origin: editor.origin,
            stops: editor.stops,
            endKind: editor.endKind,
            destination: editor.destination,
          });
    if (!base) return null;
    // OPT-05: feed the live AMap polylines of this session to the map canvas.
    // Session-only render state — stripped before every save/export boundary below.
    const ephemeralPath = mergeEphemeralRoutePath(plan);
    return ephemeralPath ? { ...base, ephemeralPathGcj02: ephemeralPath } : base;
  }, [view, trip, completed, nextIndex, editor, plan]);

  // Sync overlay to map
  useEffect(() => {
    onRoutePreviewChange(activeOverlay);
  }, [activeOverlay, onRoutePreviewChange]);

  // Auto-fit map when opening a trip or first entering edit with stops
  useEffect(() => {
    if (!activeOverlay || activeOverlay.points.length === 0) return;
    const fitKey =
      view === 'trip' && trip
        ? `trip:${trip.id}`
        : view === 'edit'
          ? `edit:${editor.id ?? 'draft'}`
          : null;
    if (fitKey && autoFittedKeyRef.current !== fitKey) {
      autoFittedKeyRef.current = fitKey;
      onFitCoordinates(activeOverlay.points.map((pt) => ({ lng: pt.lng, lat: pt.lat })));
    }
  }, [activeOverlay, view, trip, editor.id, onFitCoordinates]);

  function changeEditor(change: (current: Editor) => Editor) {
    clearPlan();
    setEditor(change);
  }
  async function retryLeg(index: number) {
    const leg = plan?.legs[index];
    if (!leg || retrying !== null) return;
    const controller = new AbortController();
    planAbort.current?.abort();
    planAbort.current = controller;
    setRetrying(index);
    setError('');
    try {
      const result = await api.planRouteLeg(
        {
          mode: currentMode,
          origin: leg.origin.endpoint,
          destination: leg.destination.endpoint,
          waypoints: leg.waypoints.map((point) => point.endpoint),
        },
        controller.signal,
      );
      if (!controller.signal.aborted) {
        glassHaptics.confirm();
        setPlan(
          (current) =>
            current && {
              ...current,
              legs: current.legs.map((item, at) => (at === index ? result : item)),
            },
        );
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        glassHaptics.reject();
        setError(getFriendlyErrorMessage(failure));
      }
    } finally {
      if (!controller.signal.aborted) setRetrying(null);
    }
  }

  function showSaved() {
    clearPlan();
    onCloseExport();
    setPick(null);
    setNavigationFallback(null);
    setView('saved');
  }

  function startNewDraft() {
    clearPlan();
    setPick(null);
    onCloseExport();
    setNavigationFallback(null);
    autoFittedKeyRef.current = null;
    setEditor({
      name: '',
      mode: prefs.defaultRouteMode,
      origin: null,
      stops: basket.items.map(placeRouteLocation),
      endKind: 'last_stop',
      destination: null,
    });
    setView('edit');
  }

  async function save() {
    if (!draft || !editor.name.trim()) return;
    setBusy(true);
    setError('');
    try {
      // AMap 3.5 / 7.3: nothing ephemeral may reach local storage or the backend.
      const result = await api.saveRoute(
        { name: editor.name.trim(), draft: stripEphemeralFieldsDeep(draft) },
        editor.id,
      );
      if (!mounted.current) return;
      setTrip(result);
      setView('trip');
      onSavedRouteUpdated?.(result);
      glassHaptics.confirm();
      onNotify?.(`已保存路线「${result.name}」`, 'ok');
      if (!plan) void calculate(result.draft, false);
    } catch (failure) {
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(failure, '无法保存路线'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemoveSavedRoute() {
    if (!pendingDeleteRoute || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.deleteSavedRoute(pendingDeleteRoute.id);
      setSavedRoutes((current) => current.filter((route) => route.id !== pendingDeleteRoute.id));
      onSavedRouteDeleted?.(pendingDeleteRoute.id);
      glassHaptics.confirm();
      onNotify?.(`已删除路线「${pendingDeleteRoute.name}」`, 'info');
      setPendingDeleteRoute(null);
    } catch (failure) {
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(failure, '无法删除路线'));
    } finally {
      setBusy(false);
    }
  }

  function editTrip() {
    if (!trip) return;
    clearPlan();
    onCloseExport();
    setEditor({
      id: trip.id,
      name: trip.name,
      mode: trip.draft.mode,
      origin: trip.origin,
      stops: trip.stops,
      endKind: trip.draft.endKind,
      destination: trip.draft.endKind === 'custom' ? trip.destination : null,
    });
    setNavigationFallback(null);
    setView('edit');
  }

  const progressQueueRef = useRef(Promise.resolve());

  async function markProgress(id: string, checked: boolean) {
    if (!trip) return;
    const routeId = trip.id;
    const run = async () => {
      setBusy(true);
      setError('');
      try {
        const updated = await api.setRouteProgress(routeId, id, checked);
        if (!mounted.current) return;
        setTrip(updated);
        onSavedRouteUpdated?.(updated);
        setNavigationFallback(null);
        if (checked) {
          const meta = placeMetaById.get(id);
          const alreadyVisited = meta?.status === 'visited' || visitedOverrides.has(id);
          setVisitedPrompt(
            alreadyVisited ? null : { placeId: id, name: meta?.name ?? '这个地点' },
          );
          glassHaptics.confirm();
        } else {
          setVisitedPrompt(null);
          glassHaptics.selection();
        }
      } catch (failure) {
        if (mounted.current) {
          glassHaptics.reject();
          setError(getFriendlyErrorMessage(failure, '无法更新出行进度'));
        }
      } finally {
        if (mounted.current) setBusy(false);
      }
    };
    const nextTask = progressQueueRef.current.then(run, run);
    progressQueueRef.current = nextTask;
    await nextTask;
  }

  /** LOOP-03: one-tap follow-up that also marks the checked-in stop as visited. */
  async function confirmVisited() {
    if (!visitedPrompt) return;
    const target = visitedPrompt;
    setVisitedPrompt(null);
    try {
      await api.updatePlace(target.placeId, { status: 'visited' });
      if (mounted.current) {
        setVisitedOverrides((current) => new Set(current).add(target.placeId));
      }
      glassHaptics.confirm();
      onNotify?.(`已把「${target.name}」标记为去过`, 'ok');
    } catch (failure) {
      glassHaptics.reject();
      onNotify?.(getFriendlyErrorMessage(failure, '无法更新地点状态'), 'error');
    }
  }

  /** LOOP-04: save the planned or saved route as a place collection in one tap. */
  async function saveAsCollection() {
    if (!trip || busy) return;
    const draftCollection = routeCollectionDraft(trip.name, trip);
    if (draftCollection.placeIds.length === 0) {
      onNotify?.('这条路线里没有可存成合集的地点', 'info');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await api.saveCollection(draftCollection);
      onCollectionSaved?.(saved);
      glassHaptics.confirm();
      onNotify?.(`已把「${trip.name}」存成合集`, 'ok');
    } catch (failure) {
      glassHaptics.reject();
      onNotify?.(getFriendlyErrorMessage(failure, '无法保存合集'), 'error');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function openNavigation(origin: RouteLocation) {
    if (!nextPlace || !trip) return;
    const url = buildExternalNavUrl(prefs.navApp, nextPlace, trip.draft.mode, origin);
    if (url) {
      void openExternalUrl(url).catch(() => {
        onNotify?.('无法拉起外部导航应用，请检查浏览器或地图应用权限', 'error');
      });
    }
  }

  async function navigateFromGps() {
    setBusy(true);
    setError('');
    setNavigationFallback(null);
    try {
      const location = await getCurrentRouteLocation();
      if (mounted.current) openNavigation(location);
    } catch (failure) {
      if (mounted.current) {
        setNavigationFallback({
          message: getFriendlyErrorMessage(failure, '定位不可用'),
          showSettings: isNativeApp() && isLocationSettingsError(failure),
        });
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function chooseFinish(endKind: RouteDraft['endKind']) {
    if (endKind === 'custom') {
      setPick({ kind: 'destination' });
      return;
    }
    if (editor.endKind !== endKind) {
      glassHaptics.selection();
      changeEditor((current) => ({ ...current, endKind, destination: null }));
    }
    setPick(null);
  }

  function choose(point: RouteLocation) {
    if (!pick) return;
    setPick(null);
    if (pick.kind === 'navigation') {
      openNavigation(point);
      return;
    }
    switch (pick.kind) {
      case 'origin':
        changeEditor((current) => ({ ...current, origin: point }));
        if (point.amapCoordinate) onFocusCoordinate(point.amapCoordinate.lng, point.amapCoordinate.lat);
        break;
      case 'destination':
        changeEditor((current) => ({ ...current, endKind: 'custom', destination: point }));
        if (point.amapCoordinate) onFocusCoordinate(point.amapCoordinate.lng, point.amapCoordinate.lat);
        break;
      case 'replace':
        changeEditor((current) => ({
          ...current,
          stops: current.stops.map((stop, index) => (index === pick.index ? point : stop)),
        }));
        break;
      case 'add':
        changeEditor((current) => ({ ...current, stops: [...current.stops, point] }));
        break;
    }
  }

  // Mobile sheet drag handlers (1:1 unified with PlaceDetailPanel & MobileHomeSheet)
  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest('button, input, a')) return;
    settleAnimation.current?.stop();
    const startLift = visualLift.get();
    const startHeight = getRoutePanelHeight(startLift, collapsedLift);
    const halfZone: 'below' | 'above' | 'at' =
      startHeight <= heights.half - 12
        ? 'below'
        : startHeight >= heights.half + 12
          ? 'above'
          : 'at';
    sheetDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startLift,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      moved: false,
      halfZone,
    };
    setSheetDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  };

  const handleSheetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rawDy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(rawDy) > 4) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const instantVy = dt < 100 ? (e.clientY - drag.lastY) / dt : 0;
    drag.velocityY = drag.velocityY * 0.5 + instantVy * 0.5;
    drag.lastY = e.clientY;
    drag.lastTime = now;

    const lift = drag.startLift - rawDy;
    const expandedLift = heights.expanded + ROUTE_OPEN_SHEET_INSET;
    const nextLift =
      lift > expandedLift
        ? expandedLift + applyRubberBand(lift - expandedLift, 34)
        : lift < collapsedLift
          ? collapsedLift + applyRubberBand(lift - collapsedLift, 22)
          : lift;
    visualLift.set(nextLift);

    const curHeight = getRoutePanelHeight(nextLift, collapsedLift);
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

  const finishSheetDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    sheetDragRef.current = null;

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    const finalHeight = getRoutePanelHeight(visualLift.get(), collapsedLift);
    const vy =
      !cancelled && drag.moved && performance.now() - drag.lastTime < 90 ? drag.velocityY : 0;
    const moved = drag.moved;
    releaseVelocity.current = -vy * 1000;
    setSheetDragging(false);

    if (cancelled) return;
    const commitUserSnap = (nextSnap: MobileRouteSnap) => {
      if (nextSnap !== mobileSnap) {
        glassHaptics.snap();
      }
      onMobileSnapChange?.(nextSnap);
    };

    if (!moved) {
      commitUserSnap(
        mobileSnap === 'collapsed' ? 'half' : mobileSnap === 'half' ? 'expanded' : 'half',
      );
      return;
    }

    if (vy < -0.4) {
      commitUserSnap(finalHeight > heights.half * 0.85 ? 'expanded' : 'half');
      return;
    }
    if (vy > 0.36) {
      commitUserSnap(finalHeight < heights.half * 1.15 ? 'collapsed' : 'half');
      return;
    }

    const startHeight = getRoutePanelHeight(drag.startLift, collapsedLift);
    if (mobileSnap === 'half' && startHeight - finalHeight > 55) {
      commitUserSnap('collapsed');
      return;
    }
    if (mobileSnap === 'collapsed' && finalHeight - startHeight > 40) {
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

  const handleBackRef = useRef<() => boolean>(() => false);
  handleBackRef.current = () => {
    if (citywalkOpen) {
      setCitywalkOpen(false);
      return true;
    }
    if (pendingDeleteRoute !== null) {
      if (!busy) setPendingDeleteRoute(null);
      return true;
    }
    if (savedMenuId || modeMenuOpen) {
      setSavedMenuId(null);
      setModeMenuOpen(false);
      return true;
    }
    if (pick) {
      setPick(pick.kind === 'destination' ? { kind: 'finish' } : null);
      return true;
    }
    if (view === 'edit' && editor.id && trip) {
      setView('trip');
      if (!plan && !planning) void calculate(trip.draft);
      return true;
    }
    if (view === 'trip' && !initialRouteId) {
      showSaved();
      return true;
    }
    onClose();
    return true;
  };

  useEffect(() => {
    if (!registerBackHandler) return;
    registerBackHandler(() => handleBackRef.current());
    return () => registerBackHandler(null);
  }, [registerBackHandler]);

  if (pickingOnMap) return null;

  const title =
    view === 'trip'
      ? (trip?.name ?? '载入路线中')
      : view === 'saved'
        ? '保存的路线'
        : editor.name.trim() || (editor.id ? '编辑路线' : '规划路线');

  const subtitle =
    view === 'trip' && trip
      ? planMetrics
        ? `${planMetrics.durationText} · ${validTripStops.length} 站`
        : `${ROUTE_MODE_LABELS[trip.draft.mode]} · ${validTripStops.length} 站`
      : view === 'saved'
        ? `${savedRoutes.length} 条路线`
        : planMetrics
          ? `${planMetrics.durationText} · ${planMetrics.distanceText}`
          : null;

  const compactPillSub =
    view === 'trip' && trip
      ? planMetrics
        ? `预计 ${planMetrics.durationText} · ${validTripStops.length} 站`
        : `${validTripStops.length} 个地点 · 已打卡 ${completedCount}`
      : view === 'saved'
        ? `${savedRoutes.length} 条路线`
        : planMetrics
          ? `预计 ${planMetrics.durationText} · ${planMetrics.distanceText}`
          : `${editor.stops.length} 个地点`;

  const canSuggestOrder =
    Boolean(editor.origin?.amapCoordinate) &&
    editor.stops.filter((stop) => stop.amapCoordinate).length >= 2;

  const hasBackStep =
    Boolean(pick) ||
    (view === 'edit' && Boolean(editor.id && trip)) ||
    (view === 'trip' && (!initialRouteId || !isMobile));

  const handleBack = () => {
    if (pick) {
      setPick(pick.kind === 'destination' ? { kind: 'finish' } : null);
      return;
    }
    if (view === 'edit' && editor.id && trip) {
      setView('trip');
      if (!plan && !planning) void calculate(trip.draft);
      return;
    }
    if (view === 'trip' && (!initialRouteId || !isMobile)) {
      showSaved();
      return;
    }
    onClose();
  };

  const fitActiveOverlay = () => {
    if (!activeOverlay || activeOverlay.points.length === 0) return;
    onFitCoordinates(activeOverlay.points.map((pt) => ({ lng: pt.lng, lat: pt.lat })));
  };

  // Shared hero header for edit & trip views (cover + title + subtitle)
  const renderHero = () => {
    if (pick || view === 'saved') return null;
    return (
      <div className="am-route-hero">
        <div
          className={`am-route-hero-cover ${heroCoverUrl ? 'has-photo' : ''}`}
          aria-hidden="true"
        >
          {heroCoverUrl ? (
            <img src={heroCoverUrl} alt="" />
          ) : (
            <Route size={34} strokeWidth={1.7} />
          )}
        </div>
        <h2 className="am-route-hero-title">{title}</h2>
        {subtitle && <p className="am-route-hero-sub">{subtitle}</p>}
      </div>
    );
  };

  // Main scrollable body shared across mobile & desktop with unified typography and logical hierarchy
  const renderBody = () => (
    <div className="am-route-body">
      {error && (
        <p className="form-error-banner" role="alert">
          <AlertTriangle size={14} strokeWidth={2} />
          <span>{error}</span>
        </p>
      )}

      {pick?.kind === 'finish' ? (
        <section className="am-route-card am-dir-list" aria-label="终点选项">
          {FINISH_TYPES.map(({ value, label, icon: Icon }) => {
            const selected = editor.endKind === value;
            return (
              <button
                key={value}
                type="button"
                className="am-dir-row"
                aria-pressed={selected}
                onClick={() => chooseFinish(value)}
              >
                <Icon size={20} strokeWidth={1.9} className="am-dir-icon" />
                <span className="am-dir-label">{label}</span>
                {selected && <Check size={16} strokeWidth={2.4} className="am-dir-icon" />}
                {value === 'custom' && (
                  <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                )}
              </button>
            );
          })}
        </section>
      ) : pick ? (
        <RoutePointPicker
          key={pick.kind}
          label={PICK_LABELS[pick.kind]}
          stopOnly={pick.kind === 'add' || pick.kind === 'replace'}
          collectionPlaceIds={pick.kind === 'origin' ? collectionPlaceIds : undefined}
          excludedIds={
            pick.kind === 'add' || pick.kind === 'replace'
              ? editor.stops.flatMap((stop) =>
                  stop.endpoint.kind === 'place' ? [stop.endpoint.placeId] : [],
                )
              : undefined
          }
          allowLocation={pick.kind !== 'navigation'}
          allowPoiSearch={allowPoiSearch}
          hideHeader
          onChoose={choose}
          onCancel={handleBack}
          onMap={() => onPickOnMap((coordinate) => choose(pinRouteLocation('地图选点', coordinate)))}
        />
      ) : view === 'saved' ? (
        <div className="am-route-section-stack">
          <button
            type="button"
            className="v13-cw-entry-btn"
            onClick={() => {
              glassHaptics.selection();
              setCitywalkOpen(true);
            }}
          >
            <span className="v13-cw-entry-ico" aria-hidden="true">
              <Sparkles size={17} strokeWidth={2} />
            </span>
            <span className="v13-cw-entry-copy">
              <span className="v13-cw-entry-title">Citywalk 灵感排程</span>
              <span className="v13-cw-entry-sub">结合实时天气、日落光线与高德周边自动排顺路行程</span>
            </span>
            <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
          </button>

          {loadingSaved && (
            <div className="route-status-row" role="status">
              <span className="ya-breathe" />
              <span>正在读取保存的路线…</span>
            </div>
          )}

          {!loadingSaved && savedRoutes.length === 0 && !error && (
            <div className="am-route-card am-route-empty-card">
              <Route size={26} strokeWidth={1.6} className="am-route-empty-ico" />
              <div className="am-route-empty-title">暂无保存的路线</div>
            </div>
          )}

          {savedRoutes.length > 0 && (
            <div className="am-route-saved-list">
              {savedRoutes.map((route) => {
                const rawStopIds = route.draft.stopIds ?? [];
                const activeStopIds =
                  placeMetaById.size > 0
                    ? rawStopIds.filter((id) => placeMetaById.has(id))
                    : rawStopIds;
                const activeStopSet = new Set(activeStopIds);
                const firstCover = activeStopIds
                  .map((id) => placeMetaById.get(id)?.coverImageUrl)
                  .find((url): url is string => Boolean(url));
                const doneCount = (route.completedStopIds ?? []).filter((id) =>
                  activeStopSet.has(id),
                ).length;
                const menuOpen = savedMenuId === route.id;
                return (
                  <div className="am-route-card am-route-saved-row" key={route.id}>
                    <button
                      type="button"
                      className="am-route-saved-main"
                      disabled={busy}
                      onClick={() => void openTrip(route.id)}
                    >
                      <span className="am-route-saved-thumb">
                        {firstCover ? (
                          <img src={firstCover} alt="" />
                        ) : (
                          <ModeIcon mode={route.draft.mode} size={20} />
                        )}
                      </span>
                      <span className="am-route-saved-info">
                        <span className="am-route-row-title">{route.name}</span>
                        <span className="am-route-row-sub">
                          {ROUTE_MODE_LABELS[route.draft.mode]} · {activeStopIds.length} 站
                          {doneCount > 0 ? ` · 已打卡 ${doneCount}` : ''} ·{' '}
                          {formatTimestamp(route.updatedAt)}
                        </span>
                      </span>
                    </button>

                    <div className="am-more-wrap">
                      <button
                        type="button"
                        className="am-row-more-btn"
                        aria-label={`更多操作：${route.name}`}
                        aria-expanded={menuOpen}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSavedMenuId(menuOpen ? null : route.id);
                        }}
                      >
                        <MoreHorizontal size={19} strokeWidth={2.2} />
                      </button>
                      <GlassMenu open={menuOpen} className="am-popover-menu">
                        <button
                          type="button"
                          className="am-popover-item"
                          onClick={() => {
                            setSavedMenuId(null);
                            setError('');
                            void onExportSavedRoute(route.id, route.name);
                          }}
                        >
                          <Share size={15} strokeWidth={2} />
                          <span>导出行程</span>
                        </button>
                        <button
                          type="button"
                          className="am-popover-item danger"
                          onClick={() => {
                            setSavedMenuId(null);
                            setPendingDeleteRoute({ id: route.id, name: route.name });
                          }}
                        >
                          <Trash2 size={15} strokeWidth={2} />
                          <span>删除路线</span>
                        </button>
                      </GlassMenu>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : view === 'edit' ? (
        <fieldset className="am-route-section-stack am-route-fieldset" disabled={busy}>
          <button
            type="button"
            className="v13-cw-entry-btn"
            onClick={() => {
              glassHaptics.selection();
              setCitywalkOpen(true);
            }}
          >
            <span className="v13-cw-entry-ico" aria-hidden="true">
              <Sparkles size={17} strokeWidth={2} />
            </span>
            <span className="v13-cw-entry-copy">
              <span className="v13-cw-entry-title">Citywalk 灵感排程</span>
              <span className="v13-cw-entry-sub">结合实时天气、日落光线与高德周边自动排顺路行程</span>
            </span>
            <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
          </button>

          {/* 1. Unified Journey Card: Origin -> Ordered Stops -> Destination */}
          <section className="am-route-group">
            <div className="am-route-group-head">
              <div className="am-route-group-heading">
                <h3>行程路线</h3>
              </div>
              {canSuggestOrder && !suggestedStops && (
                <button
                  type="button"
                  className="am-route-chip-btn"
                  onClick={() => editor.origin && setSuggestedStops(suggestStopOrder(editor.origin, editor.stops))}
                >
                  <Sparkles size={13} strokeWidth={2} />
                  <span>智能排序</span>
                </button>
              )}
            </div>

            <AnimatePresence initial={false}>
              {suggestedStops && (
                <motion.section
                  key="suggest-preview"
                  className="am-route-card am-route-suggest-card"
                  aria-label="路线顺序建议"
                  initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={GLASS_SPRING}
                >
                  <div className="am-route-suggest-head">
                    <strong>推荐顺序</strong>
                    <span>按直线距离就近排序</span>
                  </div>
                  <ol className="route-order-preview">
                    {suggestedStops.map((stop, idx) => (
                      <li
                        key={
                          stop.endpoint.kind === 'place'
                            ? stop.endpoint.placeId
                            : `${stop.name}-${idx}`
                        }
                      >
                        <span className="route-mini-idx ya-mono">{idx + 1}</span>
                        <span>
                          {stop.name}
                          {!stop.amapCoordinate && '（已删除）'}
                        </span>
                      </li>
                    ))}
                  </ol>
                  <div className="am-route-suggest-actions">
                    <button
                      type="button"
                      className="am-route-pill-btn primary"
                      onClick={() => {
                        glassHaptics.snap();
                        changeEditor((current) => ({ ...current, stops: suggestedStops }));
                        setSuggestedStops(null);
                      }}
                    >
                      应用顺序
                    </button>
                    <button
                      type="button"
                      className="am-route-pill-btn subtle"
                      onClick={() => setSuggestedStops(null)}
                    >
                      保留原样
                    </button>
                  </div>
                </motion.section>
              )}
            </AnimatePresence>

            {editor.stops.length > ROUTE_STOP_LIMIT && (
              <p className="form-error-banner">
                <AlertTriangle size={14} strokeWidth={2} />
                <span>一条路线最多 {ROUTE_STOP_LIMIT} 站，请先移除多余地点。</span>
              </p>
            )}

            <div className="am-route-card am-route-journey-card">
              {/* Origin row */}
              <button
                type="button"
                className="am-route-endpoint-row is-labeled"
                onClick={() => setPick({ kind: 'origin' })}
              >
                <RouteEndpointTitle
                  location={editor.origin}
                  kind="origin"
                  placeholder="选择起点"
                />
                <ChevronRight size={17} strokeWidth={2} className="am-muted-chevron" />
              </button>

              {/* Ordered Stops */}
              {editor.stops.length > 0 && (
                <OrderedRouteStops
                  places={editor.stops}
                  placeMetaById={placeMetaById}
                  endAtLastStop={endAtLastStop}
                  disabled={busy}
                  onMove={(from, to) =>
                    changeEditor((current) => {
                      const stops = [...current.stops];
                      const [point] = stops.splice(from, 1);
                      stops.splice(to, 0, point);
                      return { ...current, stops };
                    })
                  }
                  onReplace={(index) => setPick({ kind: 'replace', index })}
                  onRemove={(index) =>
                    changeEditor((current) => ({
                      ...current,
                      stops: current.stops.filter((_, at) => at !== index),
                    }))
                  }
                  onFocusCoordinate={onFocusCoordinate}
                />
              )}
              <button
                type="button"
                className="am-route-add-stop-row"
                disabled={editor.stops.length >= ROUTE_STOP_LIMIT}
                onClick={() => setPick({ kind: 'add' })}
              >
                <span className="am-route-node-dot add">
                  <Plus size={15} strokeWidth={2.4} />
                </span>
                <span className="am-route-add-stop-label">添加途经地点</span>
                <ChevronRight size={17} strokeWidth={2} className="am-muted-chevron" />
              </button>

              <button
                type="button"
                className={`am-route-endpoint-row am-route-finish-row ${endAtLastStop ? 'is-change-link' : 'is-labeled'}`}
                onClick={() => setPick({ kind: 'finish' })}
              >
                {endAtLastStop ? (
                  <>
                    <span className="am-route-node-dot" aria-hidden="true">
                      <Flag size={16} strokeWidth={1.9} />
                    </span>
                    <span className="am-route-endpoint-copy">
                      <span className="am-route-row-title">更改终点</span>
                    </span>
                  </>
                ) : (
                  <RouteEndpointTitle
                    location={editorEndPoint}
                    kind="destination"
                    returnsToOrigin={editor.endKind === 'return_to_origin'}
                    placeholder={editor.endKind === 'return_to_origin' ? '请先选择起点' : '选择终点'}
                  />
                )}
                <ChevronRight size={17} strokeWidth={2} className="am-muted-chevron" />
              </button>
            </div>
          </section>

          {/* 2. Primary CTA + Compact Mode Picker */}
          <div className="am-route-cta-block">
            <div className="am-route-cta-row">
              <div className="am-more-wrap am-route-mode-menu-wrap">
                <button
                  type="button"
                  className="am-route-mode-trigger"
                  aria-label={`交通方式：${ROUTE_MODE_LABELS[editor.mode]}`}
                  aria-haspopup="menu"
                  aria-expanded={modeMenuOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setModeMenuOpen((v) => !v);
                  }}
                >
                  <ModeIcon mode={editor.mode} size={16} />
                  <span>{MODE_META.find((m) => m.mode === editor.mode)?.shortLabel ?? '公交地铁'}</span>
                  <ChevronDown size={14} strokeWidth={2.2} className="am-route-mode-chev" />
                </button>
                <GlassMenu open={modeMenuOpen} className="am-popover-menu am-route-mode-popover">
                  {MODE_META.map(({ mode, label }) => {
                    const active = editor.mode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        className={`am-popover-item ${active ? 'is-selected' : ''}`}
                        onClick={() => {
                          setModeMenuOpen(false);
                          if (mode !== editor.mode) {
                            glassHaptics.selection();
                            changeEditor((current) => ({ ...current, mode }));
                          }
                        }}
                      >
                        <ModeIcon mode={mode} size={15} />
                        <span className="am-route-mode-opt-label">{label}</span>
                        {active && <Check size={14} strokeWidth={2.4} className="am-route-mode-check" />}
                      </button>
                    );
                  })}
                </GlassMenu>
              </div>

              <button
                type="button"
                className="am-detail-primary-cta am-route-primary-cta"
                disabled={!draft || planning || busy}
                onClick={() => {
                  if (draft) void calculate(draft, true);
                }}
              >
                {planning ? <span className="ya-breathe" /> : <Route size={17} strokeWidth={2.2} />}
                <span>{planning ? '计算中…' : plan ? '重新计算' : '计算路线'}</span>
              </button>
            </div>
            {!draft && (
              <p className="am-route-cta-hint">
                {!editor.origin
                  ? '请先选择起点'
                  : editor.stops.length === 0
                    ? '请添加途经地点'
                    : editor.endKind === 'custom' && !editor.destination
                      ? '请选择终点'
                      : `最多 ${ROUTE_STOP_LIMIT} 站`}
              </p>
            )}
          </div>

          {/* 4. Calculation results (right underneath the Calculate button) */}
          {plan && (
            <RouteResults
              plan={plan}
              retrying={retrying}
              onRetry={(i) => void retryLeg(i)}
              onFocusCoordinate={onFocusCoordinate}
            />
          )}

          {/* 5. Compact Save Card: Name input paired directly with Save button */}
          <section className="am-route-group">
            <div className="am-route-group-head">
              <h3>路线名称</h3>
            </div>
            <div className="am-route-card am-route-save-card">
              <div className="am-route-name-wrap">
                {!nameInputFocused && (
                  <span
                    className={`am-route-name-mirror ${editor.name ? '' : 'is-placeholder'}`}
                    aria-hidden="true"
                  >
                    {editor.name || '路线名称，如：周末南岸线'}
                  </span>
                )}
                <input
                  id="route-name-input"
                  type="text"
                  className={`am-route-name-input ${!nameInputFocused ? 'is-mirrored' : ''}`}
                  value={editor.name}
                  maxLength={160}
                  aria-label="路线名称"
                  placeholder={nameInputFocused ? '路线名称，如：周末南岸线' : undefined}
                  onFocus={() => {
                    setNameInputFocused(true);
                    if (isMobile && mobileSnap !== 'expanded') {
                      onMobileSnapChange?.('expanded');
                    }
                  }}
                  onBlur={() => setNameInputFocused(false)}
                  onChange={(event) =>
                    setEditor((current) => ({ ...current, name: event.target.value }))
                  }
                />
              </div>
              <button
                type="button"
                className="am-route-save-btn"
                disabled={!draft || !editor.name.trim() || busy || planning || retrying !== null}
                onClick={() => void save()}
              >
                {busy ? (
                  <span className="ya-breathe" />
                ) : (
                  <Save size={15} strokeWidth={2.1} />
                )}
                <span>{busy ? '保存中…' : editor.id ? '更新' : '保存'}</span>
              </button>
            </div>
          </section>
        </fieldset>
      ) : loadingTrip || !trip ? (
        <div className="route-status-row" role="status">
          <span className="ya-breathe" />
          <span>正在加载路线行程…</span>
        </div>
      ) : (
        /* ==================== Trip Execution View (Saved Route Detail) ==================== */
        <div className="am-route-section-stack">
          {/* 1. Unified Journey Card FIRST (matches edit view layout 1:1) */}
          <section className="am-route-group">
            <div className="am-route-group-head">
              <h3>行程路线</h3>
              <span className="am-route-count-pill ya-mono">
                {completedCount} / {validTripStops.length} 已打卡
              </span>
            </div>

            <div className="am-route-card am-route-journey-card">
              <button
                type="button"
                className="am-route-trip-row endpoint"
                disabled={!trip.origin.amapCoordinate}
                onClick={() =>
                  trip.origin.amapCoordinate &&
                  onFocusCoordinate(trip.origin.amapCoordinate.lng, trip.origin.amapCoordinate.lat)
                }
              >
                <RouteEndpointTitle location={trip.origin} kind="origin" />
              </button>

              {trip.stops.map((stop, index) => {
                if (stop.endpoint.kind !== 'place') return null;
                const id = stop.endpoint.placeId;
                const done = completed.has(id);
                const isNext = index === nextIndex;
                const deleted = !stop.amapCoordinate;
                const meta = placeMetaById.get(id);
                const stopSub = deleted
                  ? '已删除'
                  : [
                      !done && isNext ? '下一站' : null,
                      meta?.category,
                      meta?.address,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '待到访';

                return (
                  <div
                    key={id}
                    className={`am-route-trip-row stop ${done ? 'done' : ''} ${isNext ? 'next' : ''} ${deleted ? 'deleted' : ''}`}
                    aria-current={isNext ? 'step' : undefined}
                  >
                    <span
                      className={`am-route-node-dot step ya-mono ${done ? 'done' : isNext ? 'next' : ''}`}
                    >
                      {done ? <Check size={13} strokeWidth={2.6} /> : index + 1}
                    </span>

                    <button
                      type="button"
                      className="am-route-stop-main"
                      disabled={deleted}
                      onClick={() =>
                        stop.amapCoordinate &&
                        onFocusCoordinate(stop.amapCoordinate.lng, stop.amapCoordinate.lat)
                      }
                    >
                      <span className="am-route-stop-title">
                        <span className="am-route-row-title">{stop.name}</span>
                        {stop === tripLastStop && <span className="am-route-end-tag">终点</span>}
                      </span>
                      <span className={`am-route-row-sub ${isNext ? 'accent' : ''}`}>{stopSub}</span>
                    </button>

                    {!deleted && (
                      <button
                        type="button"
                        className={`am-route-check-pill ${done ? 'checked' : ''}`}
                        aria-pressed={done}
                        aria-label={`${done ? '取消完成' : '标记完成'}「${stop.name}」`}
                        onClick={() => void markProgress(id, !done)}
                        disabled={busy}
                      >
                        <Check size={14} strokeWidth={2.4} />
                        <TextMorph>{done ? '已去' : '打卡'}</TextMorph>
                      </button>
                    )}
                  </div>
                );
              })}

              {trip.draft.endKind !== 'last_stop' && trip.destination && (
                <button
                  type="button"
                  className="am-route-trip-row endpoint"
                  disabled={!trip.destination.amapCoordinate}
                  onClick={() =>
                    trip.destination?.amapCoordinate &&
                    onFocusCoordinate(
                      trip.destination.amapCoordinate.lng,
                      trip.destination.amapCoordinate.lat,
                    )
                  }
                >
                  <RouteEndpointTitle
                    location={trip.destination}
                    kind="destination"
                    returnsToOrigin={trip.draft.endKind === 'return_to_origin'}
                  />
                </button>
              )}
            </div>
          </section>

          {/* LOOP-03: gentle one-tap follow-up after checking a stop in */}
          {visitedPrompt && (
            <div className="v13-visited-sync" role="status">
              <span className="v13-visited-sync-copy">
                顺便把「{visitedPrompt.name}」标记为已去过？
              </span>
              <span className="v13-visited-sync-actions">
                <button
                  type="button"
                  className="v13-visited-sync-primary"
                  onClick={() => void confirmVisited()}
                >
                  标记已去过
                </button>
                <button
                  type="button"
                  className="v13-visited-sync-dismiss"
                  onClick={() => setVisitedPrompt(null)}
                >
                  先不用
                </button>
              </span>
            </div>
          )}

          {/* 2. Primary 48px Action CTA directly below Journey Card (matches edit view) */}
          {nextPlace ? (
            <button
              type="button"
              className="am-detail-primary-cta am-route-primary-cta"
              disabled={busy}
              onClick={() => void navigateFromGps()}
            >
              {busy ? <span className="ya-breathe" /> : <Navigation size={16} strokeWidth={2.2} />}
              <span>导航到下一站 · {nextPlace.name}</span>
            </button>
          ) : (
            <div className="am-route-card am-route-done-banner">
              <Check size={17} strokeWidth={2.4} />
              <span>
                {trip.stops.some((stop) => stop.amapCoordinate)
                  ? '这条路线的所有站点都已打卡完成'
                  : '路线里的地点均已删除，可编辑替换站点'}
              </span>
              {routeFullyCheckedIn && (
                <button
                  type="button"
                  className="v13-finish-entry"
                  onClick={() => {
                    glassHaptics.selection();
                    setFinishOpen(true);
                  }}
                >
                  完赛纪念卡
                </button>
              )}
            </div>
          )}

          {navigationFallback && (
            <div className="am-route-card am-route-fallback-card" role="status">
              <div className="route-fallback-title">
                <AlertTriangle size={14} strokeWidth={2} />
                <span>无法获取当前位置，请选择出发点</span>
              </div>
              <p className="am-route-fallback-msg">{navigationFallback.message}</p>
              <div className="am-route-inline-actions">
                {navigationFallback.showSettings && (
                  <button
                    type="button"
                    className="am-route-pill-btn primary"
                    onClick={() => {
                      glassHaptics.selection();
                      void openAppSettings();
                    }}
                  >
                    去设置
                  </button>
                )}
                <button
                  type="button"
                  className="am-route-pill-btn subtle"
                  onClick={() =>
                    onPickOnMap((coord) => openNavigation(pinRouteLocation('地图选点', coord)))
                  }
                >
                  地图选点
                </button>
                <button
                  type="button"
                  className="am-route-pill-btn subtle"
                  onClick={() => setPick({ kind: 'navigation' })}
                >
                  搜索出发点
                </button>
                {previous && (
                  <button
                    type="button"
                    className="am-route-pill-btn subtle"
                    onClick={() => openNavigation(previous)}
                  >
                    使用上一站
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Route Time Estimate */}
          <section className="am-route-group">
            <div className="am-route-group-head">
              <h3>交通估算</h3>
              <button
                type="button"
                className="am-link-blue-btn am-route-recalc-btn"
                disabled={planning || retrying !== null}
                onClick={() => void calculate(trip.draft, true)}
              >
                {planning ? (
                  <span className="ya-breathe" />
                ) : (
                  <RotateCcw size={13} strokeWidth={2.1} />
                )}
                <span>{planning ? '计算中…' : '重新估算'}</span>
              </button>
            </div>
            {plan ? (
              <RouteResults
                plan={plan}
                retrying={retrying}
                onRetry={(i) => void retryLeg(i)}
                onFocusCoordinate={onFocusCoordinate}
              />
            ) : planning ? (
              <div className="am-route-card route-status-row" role="status">
                <span className="ya-breathe" />
                <span>正在计算各段交通时间…</span>
              </div>
            ) : null}
          </section>
        </div>
      )}
    </div>
  );

  const deleteConfirmModal = (
    <GlassConfirmDialog
      open={pendingDeleteRoute !== null}
      title={pendingDeleteRoute ? `删除路线「${pendingDeleteRoute.name}」？` : ''}
      description="删除后无法恢复，路线内的地点仍会保留在你的收藏中。"
      confirmLabel="删除"
      tone="danger"
      busy={busy}
      onConfirm={confirmRemoveSavedRoute}
      onCancel={() => {
        if (!busy) setPendingDeleteRoute(null);
      }}
    />
  );

  // ---------------- MOBILE 3-STOP LIQUID-GLASS SHEET (图1 / 图2 / 图3) ----------------
  if (isMobile) {
    return (
      <>
        <aside
          ref={sheetRef}
          className={`am-route-sheet ${isCollapsed ? 'is-collapsed' : ''} ${isMoving ? 'is-moving' : ''} ${isOpaque ? 'is-opaque' : ''} ${isPillGlass ? 'is-pill-glass' : ''}`}
          style={
            {
              '--am-route-lift': visualLift.get(),
              '--am-route-collapsed-lift': collapsedLift,
              '--am-route-collapsed-height': heights.collapsed,
              '--am-route-half-height': heights.half,
              '--am-route-opaque-height': opaqueHeight,
              '--am-route-max-height': heights.expanded,
              '--am-route-scroll-tail': settledSnap === 'half' ? heights.expanded - heights.half : 0,
              '--am-route-dock-travel': ROUTE_DOCK_TRAVEL,
              '--am-route-floating-inset': ROUTE_COLLAPSED_BOTTOM_MARGIN,
              '--am-route-open-inset': ROUTE_OPEN_SHEET_INSET,
            } as CSSProperties
          }
          aria-label={title}
        >
          <div className="am-sheet-surface" aria-hidden="true">
            <div className="am-sheet-frost" />
            <div className="am-sheet-fill" />
          </div>
          {/* Floating draggable top bar / collapsed glass pill */}
          <div
            className={`am-route-top ${mobileScrolled && !isPillGlass ? 'is-scrolled' : ''}`}
            data-glass-host={isPillGlass ? '' : undefined}
            onPointerDown={handleSheetPointerDown}
            onPointerMove={handleSheetPointerMove}
            onPointerUp={(e) => finishSheetDrag(e, false)}
            onPointerCancel={(e) => finishSheetDrag(e, true)}
            onLostPointerCapture={(e) => finishSheetDrag(e, true)}
          >
            {isPillGlass && <LiquidGlassLayer tier="prism" sharedScene />}
            <div className="am-grabber-bar" aria-hidden="true" />
            <div className="am-route-top-row">
              {hasBackStep && !isPillGlass ? (
                <button
                  type="button"
                  className="am-detail-nav-btn"
                  onClick={handleBack}
                  aria-label="返回"
                >
                  <span className="am-detail-nav-surface" data-glass-tier="dew" aria-hidden="true" />
                  <ChevronLeft size={20} strokeWidth={2.2} />
                </button>
              ) : (
                <button
                  type="button"
                  className="am-detail-nav-btn"
                  disabled={!canExportLive || busy}
                  onClick={onOpenExport}
                  aria-label="分享与导出路线"
                  title="分享与导出路线"
                >
                  <span className="am-detail-nav-surface" data-glass-tier="dew" aria-hidden="true" />
                  <Share size={18} strokeWidth={2.1} />
                </button>
              )}

              <div
                className={`am-route-title-center ${isPillGlass || mobileScrolled || view === 'saved' || Boolean(pick) ? 'is-visible' : ''}`}
              >
                <h2>{pick ? PICK_LABELS[pick.kind] : title}</h2>
                {!pick && (isPillGlass || subtitle) && (
                  <p>{isPillGlass ? compactPillSub : subtitle}</p>
                )}
              </div>

              <button
                type="button"
                className="am-detail-nav-btn"
                onClick={onClose}
                aria-label="关闭路线面板"
              >
                <span className="am-detail-nav-surface" data-glass-tier="dew" aria-hidden="true" />
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>
          </div>

          {!isCollapsed && (
            <div
              className={`am-route-scroll ${pick || view === 'saved' ? 'has-header-title' : ''} ${view === 'edit' ? 'is-editor' : ''}`}
              ref={scrollRef}
              onScroll={(e) => {
                const scrolled = e.currentTarget.scrollTop > 108;
                if (scrolled !== mobileScrolled) setMobileScrolled(scrolled);
              }}
            >
              {renderHero()}
              {renderBody()}
            </div>
          )}

          {!isCollapsed && !pick && view !== 'edit' && (
            <div className="am-floating-pill-dock">
              {view === 'trip' && trip ? (
                <div className="am-glass-action-pill" data-glass-host="">
                  <LiquidGlassLayer tier="prism" satelliteVeil={false} />
                  <button
                    type="button"
                    className="am-dock-icon-btn"
                    disabled={busy}
                    onClick={editTrip}
                    title="编辑路线"
                    aria-label="编辑路线"
                  >
                    <Pencil size={18} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    className="am-dock-icon-btn"
                    disabled={!activeOverlay || activeOverlay.points.length === 0}
                    onClick={fitActiveOverlay}
                    title="在地图查看全线"
                    aria-label="在地图查看全线"
                  >
                    <Maximize2 size={18} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    className="am-dock-icon-btn"
                    disabled={busy || trip.stops.length === 0}
                    onClick={() => void saveAsCollection()}
                    title="存成合集"
                    aria-label="把这条路线存成合集"
                  >
                    <FolderPlus size={18} strokeWidth={2} />
                  </button>
                </div>
              ) : (
                <div className="am-glass-action-pill single" data-glass-host="">
                  <LiquidGlassLayer tier="prism" satelliteVeil={false} />
                  <button
                    type="button"
                    className="am-dock-icon-btn"
                    onClick={startNewDraft}
                    title="新建路线"
                    aria-label="新建路线"
                  >
                    <Plus size={21} strokeWidth={2.2} />
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>

        {deleteConfirmModal}

        {routeExportSheet}

        {routeFinishSheet}

        {citywalkPlannerSheet}
      </>
    );
  }

  // ---------------- DESKTOP RIGHT SIDE PANEL ----------------
  return (
    <>
      <aside className="basket-panel route-panel desktop-side-panel am-route-desktop" aria-label={title}>
        <div className="am-route-desktop-head">
          <div className="am-route-desktop-head-left">
            {hasBackStep && (
              <button
                type="button"
                className="ya-icon-btn"
                onClick={handleBack}
                aria-label={view === 'trip' && !pick ? '返回保存的路线' : '返回上一页'}
                title={view === 'trip' && !pick ? '返回保存的路线' : '返回'}
              >
                <ChevronLeft size={18} strokeWidth={2} />
              </button>
            )}
            <div className="am-route-desktop-titles">
              <h2>{pick ? PICK_LABELS[pick.kind] : title}</h2>
              {!pick && subtitle && <p>{subtitle}</p>}
            </div>
          </div>

          <div className="detail-head-actions">
            {canExportLive && !pick && (
              <button
                type="button"
                className="ya-icon-btn"
                disabled={busy}
                onClick={onOpenExport}
                title="分享与导出路线"
                aria-label="分享与导出路线"
              >
                <Share size={16} strokeWidth={1.9} />
              </button>
            )}
            {view === 'trip' && activeOverlay && activeOverlay.points.length > 0 && !pick && (
              <button
                type="button"
                className="ya-icon-btn"
                onClick={fitActiveOverlay}
                title="在地图框选整条路线"
                aria-label="在地图框选整条路线"
              >
                <Maximize2 size={16} strokeWidth={1.9} />
              </button>
            )}
            <button type="button" className="ya-icon-btn" onClick={onClose} aria-label="关闭路线面板">
              <X size={18} strokeWidth={1.9} />
            </button>
          </div>
        </div>

        <div className="basket-scroll am-route-desktop-scroll" ref={scrollRef}>
          {view === 'trip' && trip && validTripStops.length > 0 && !pick && (
            <div className="am-route-desktop-progress" aria-label={`打卡进度 ${progressPct}%`}>
              <div className="am-route-progress-track">
                <div className="am-route-progress-fill" style={{ width: `${progressPct}%` }} />
              </div>
              <span className="am-route-progress-num ya-mono">
                <NumberFlow value={completedCount} />/{validTripStops.length}
              </span>
            </div>
          )}
          {renderBody()}
        </div>

        {!pick && view === 'trip' && trip && (
          <div className="am-route-desktop-footer">
            <button
              type="button"
              className="am-route-desktop-footer-btn"
              onClick={editTrip}
              disabled={busy}
            >
              <Pencil size={15} strokeWidth={2} />
              <span>编辑路线</span>
            </button>
            <button
              type="button"
              className="am-route-desktop-footer-btn"
              onClick={() => void saveAsCollection()}
              disabled={busy || trip.stops.length === 0}
            >
              <FolderPlus size={15} strokeWidth={2} />
              <span>存成合集</span>
            </button>
          </div>
        )}

        {!pick && view === 'saved' && (
          <div className="am-route-desktop-footer">
            <button
              type="button"
              className="am-route-desktop-footer-btn primary"
              onClick={startNewDraft}
            >
              <Plus size={15} strokeWidth={2.2} />
              <span>{basket.count > 0 ? `新建路线（含 ${basket.count} 站）` : '新建路线'}</span>
            </button>
          </div>
        )}
      </aside>

      {deleteConfirmModal}

      {routeExportSheet}

      {routeFinishSheet}

      {citywalkPlannerSheet}
    </>
  );
}
