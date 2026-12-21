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
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  type AnimationPlaybackControls,
} from 'motion/react';
import {
  Bus,
  Car,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  ExternalLink,
  FileText,
  Footprints,
  ImagePlus,
  IdCard,
  Link2,
  MapPin,
  Pencil,
  Pin,
  Plus,
  Route,
  Share,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCESS_STATUS_DETAIL_LABELS,
  ACCESS_STATUS_LABELS,
  ACCESS_STATUS_ORDER,
  PLACE_STATUS_LABELS,
  PLACE_STATUS_ORDER,
  type AccessStatus,
  type NearbyPlace,
  type PlaceCollection,
  type PlaceDetail,
  type PlaceStatus,
} from '../api/types';
import { isNativeApp } from '../local/amapKeys';
import { sanitizeExternalUrl } from '../local/urlSafety';
import {
  formatAccessDate,
  formatCoordPair,
  formatDistance,
  formatDomainLabel,
  getAccessBadgeTone,
  getStatusBadgeTone,
} from '../utils/format';
import { useAppPreferences } from '../utils/appPreferences';
import { glassHaptics } from '../utils/glassHaptics';
import { applyRubberBand, GLASS_SPRING } from '../utils/glassOptics';
import { openExternalUrl } from '../utils/nativeBridge';
import { buildExternalNavUrl, NAV_APP_LABELS } from '../utils/routes';
import { placeNameCardDataFromPlace, type PlaceNameCardData } from '../utils/locationCardCanvas';
import { copyTextToClipboard, sharePlace } from '../utils/sharing';
import { useUserProfile } from '../utils/userProfile';
import { CategoryBadge } from './CategoryBadge';
import { GlassConfirmDialog } from './glass/GlassConfirmDialog';
import { GlassMenu } from './glass/GlassMenu';
import { TextMorph } from './glass/TextMorph';
import { LiquidGlassLayer } from './glass/LiquidGlassLayer';
import '../styles/v14-apple-home-detail.css';

const LazyLocationShareSheet = lazy(() =>
  import('./LocationShareSheet').then((m) => ({ default: m.LocationShareSheet })),
);

function isValidAccessInfoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = match[3] ? Number(match[3]) : 1;
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return false;
  if (match[3]) {
    if (day < 1 || day > 31) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }
  return true;
}

function getTodayDateString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getCurrentMonthString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function haversineMeters(
  a: { lng: number; lat: number },
  b: { lng: number; lat: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * sinLng * sinLng;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export type MobileSheetSnap = 'collapsed' | 'half' | 'expanded';

export interface MobileDetailVisualState {
  heightPx: number;
  liftPx: number;
  mapControlsOpacity: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

const DETAIL_COLLAPSED_BOTTOM_MARGIN = 24;
const DETAIL_COLLAPSED_HEIGHT = 64;
const DETAIL_OPEN_SHEET_INSET = 8;
const DETAIL_DOCK_TRAVEL = 84 - (DETAIL_COLLAPSED_BOTTOM_MARGIN - DETAIL_OPEN_SHEET_INSET);
const DETAIL_OPAQUE_VIEWPORT_RATIO = 0.8;
const DETAIL_MAP_CONTROLS_FADE_FRACTION = 0.3;

export const initialMobileDetailVisualState: MobileDetailVisualState = {
  heightPx: 438,
  liftPx: 438 + DETAIL_OPEN_SHEET_INSET,
  mapControlsOpacity: 1,
};

function getDetailSnapHeights(viewportH: number) {
  const collapsed = DETAIL_COLLAPSED_HEIGHT;
  const half = Math.max(356, Math.round(viewportH * 0.52));
  const expanded = Math.max(half + 140, Math.round(viewportH * 0.92));
  return { collapsed, half, expanded };
}

function getDetailPanelHeight(lift: number, collapsedLift: number): number {
  const dock = clamp((lift - collapsedLift) / DETAIL_DOCK_TRAVEL, 0, 1);
  return (
    lift -
    (DETAIL_OPEN_SHEET_INSET +
      (1 - dock) * (DETAIL_COLLAPSED_BOTTOM_MARGIN - DETAIL_OPEN_SHEET_INSET))
  );
}

interface PlaceDetailPanelProps {
  place: PlaceDetail | null;
  loading: boolean;
  nearby: NearbyPlace[];
  loadingNearby: boolean;
  inBasket: boolean;
  basketIds: Set<string>;
  isMobile: boolean;
  mobileSnap: MobileSheetSnap;
  onMobileSnapChange: (snap: MobileSheetSnap) => void;
  onMobileVisualStateChange?: (state: MobileDetailVisualState) => void;
  onClose: () => void;
  onEdit: (place: PlaceDetail) => void;
  onRelocate: (place: PlaceDetail) => void;
  onToggleBasket: (placeId: string) => void;
  onSelectNearby: (placeId: string) => void;
  onQuickPatch: (
    placeId: string,
    patch: {
      status?: PlaceStatus;
      accessStatus?: AccessStatus;
      accessInfoDate?: string | null;
      tags?: string[];
    },
  ) => Promise<void>;
  onUploadImages: (placeId: string, files: File[]) => Promise<void>;
  onDeleteImage: (placeId: string, imageId: string) => Promise<void>;
  onDeletePlace: (place: PlaceDetail) => Promise<void>;
  onOpenLightbox: (index: number) => void;
  uploadingImages: boolean;
  uploadFeedback: string | null;
  onCopySuccess: (msg: string) => void;
  userWgsCoord?: { lng: number; lat: number } | null;
  collections?: PlaceCollection[];
  onSelectCollection?: (collectionId: string) => void;
  onOpenRoutes: () => void;
}

export function PlaceDetailPanel({
  place,
  loading,
  nearby,
  loadingNearby,
  inBasket,
  basketIds,
  isMobile,
  mobileSnap,
  onMobileSnapChange,
  onMobileVisualStateChange,
  onClose,
  onEdit,
  onRelocate,
  onToggleBasket,
  onSelectNearby,
  onQuickPatch,
  onUploadImages,
  onDeleteImage,
  onDeletePlace,
  onOpenLightbox,
  uploadingImages,
  uploadFeedback,
  onCopySuccess,
  userWgsCoord,
  collections = [],
  onSelectCollection,
  onOpenRoutes,
}: PlaceDetailPanelProps) {
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [accessMenuOpen, setAccessMenuOpen] = useState(false);
  const [accessDateDraft, setAccessDateDraft] = useState('');
  const [accessDateError, setAccessDateError] = useState<string | null>(null);
  const [visitedPrompt, setVisitedPrompt] = useState(false);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pendingDeleteImageId, setPendingDeleteImageId] = useState<string | null>(null);
  const [deletingImage, setDeletingImage] = useState(false);
  const [viewportH, setViewportH] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844,
  );
  const [sheetDragging, setSheetDragging] = useState(false);
  const [sheetSettling, setSheetSettling] = useState(false);
  const [settledSnap, setSettledSnap] = useState<MobileSheetSnap>(mobileSnap);
  const [isPillGlass, setIsPillGlass] = useState(() => mobileSnap === 'collapsed');
  const [mobileScrolled, setMobileScrolled] = useState(false);
  // DIST-02: vertical name card preview target and its share menu trigger
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [basketMenuOpen, setBasketMenuOpen] = useState(false);
  const [nameCard, setNameCard] = useState<PlaceNameCardData | null>(null);
  const { pinnedIds, togglePin } = useUserProfile();
  const { prefs } = useAppPreferences();
  const coordDatumLabel = prefs.coordFormat === 'wgs84' ? 'WGS-84' : 'GCJ-02';
  const getPreferredCoord = (target: PlaceDetail) =>
    prefs.coordFormat === 'wgs84' ? target.coordinate : target.amapCoordinate;
  const copyPreferredCoord = async (target: PlaceDetail) => {
    const coord = getPreferredCoord(target);
    const coordStr = `${coord.lat.toFixed(6)}, ${coord.lng.toFixed(6)}`;
    const ok = await copyTextToClipboard(coordStr);
    if (ok) {
      glassHaptics.confirm();
      onCopySuccess(`已复制 ${coordDatumLabel} 坐标`);
    } else {
      glassHaptics.reject();
      onCopySuccess('复制坐标失败，请重试');
    }
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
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
    setStatusMenuOpen(false);
    setAccessMenuOpen(false);
    setShareMenuOpen(false);
    setBasketMenuOpen(false);
    setVisitedPrompt(false);
    setConfirmDelete(false);
    setPendingDeleteImageId(null);
    setAccessDateError(null);
    setMobileScrolled(false);
    setAccessDateDraft(place?.accessInfoDate || '');
  }, [place?.id, place?.accessInfoDate]);

  useEffect(() => {
    setNearbyOpen(false);
  }, [place?.id]);

  useEffect(() => {
    if (!inBasket) {
      setBasketMenuOpen(false);
    }
  }, [inBasket]);

  useEffect(() => {
    if (mobileSnap === 'collapsed') {
      setStatusMenuOpen(false);
      setAccessMenuOpen(false);
      setShareMenuOpen(false);
      setBasketMenuOpen(false);
      setMobileScrolled(false);
    }
  }, [mobileSnap]);

  useEffect(() => {
    if (!shareMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.share-trigger-wrap')) return;
      setShareMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShareMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [shareMenuOpen]);

  useEffect(() => {
    if (!basketMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.v14-basket-menu-wrap')) return;
      setBasketMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBasketMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [basketMenuOpen]);

  const heights = useMemo(() => getDetailSnapHeights(viewportH), [viewportH]);
  const opaqueHeight = clamp(
    viewportH * DETAIL_OPAQUE_VIEWPORT_RATIO,
    heights.collapsed + 1,
    heights.expanded,
  );
  const mapControlsFadeDistance =
    (heights.expanded - heights.half) * DETAIL_MAP_CONTROLS_FADE_FRACTION;
  const collapsedLift = heights.collapsed + DETAIL_COLLAPSED_BOTTOM_MARGIN;
  const targetLift =
    mobileSnap === 'collapsed' ? collapsedLift : heights[mobileSnap] + DETAIL_OPEN_SHEET_INSET;
  const visualLift = useMotionValue(reduceMotion ? targetLift : collapsedLift);
  const isMoving = sheetDragging || sheetSettling;
  const isCollapsed = mobileSnap === 'collapsed' && !isMoving;
  const isOpaque = mobileSnap === 'expanded' && !isMoving;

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
      sheetRef.current?.style.setProperty('--am-detail-lift', String(lift));
      const heightPx = getDetailPanelHeight(lift, collapsedLift);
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
    if (!isMobile || (!place && !loading)) return;
    reportLift(visualLift.get());
  }, [isMobile, place, loading, reportLift, visualLift]);

  if (!place && !loading) return null;

  const images = place?.images ?? [];
  const safeLinks = place
    ? place.links.flatMap((link) => {
        const safeUrl = sanitizeExternalUrl(link.url);
        return safeUrl ? [{ ...link, url: safeUrl }] : [];
      })
    : [];
  const remainingImageSlots = Math.max(0, 5 - images.length);

  const handleStatusPick = async (nextStatus: PlaceStatus) => {
    if (!place) return;
    setStatusMenuOpen(false);
    if (nextStatus === place.status) return;
    const shouldNudge =
      place.status !== 'visited' &&
      nextStatus === 'visited' &&
      place.accessStatus === 'unknown';
    await onQuickPatch(place.id, { status: nextStatus });
    if (shouldNudge) {
      setVisitedPrompt(true);
    }
  };

  const handleAccessPick = async (nextAccess: AccessStatus) => {
    if (!place) return;
    if (nextAccess === 'unknown') {
      setAccessDateError(null);
      setAccessMenuOpen(false);
      await onQuickPatch(place.id, { accessStatus: 'unknown', accessInfoDate: null });
      return;
    }
    const cleanDate = accessDateDraft.trim();
    if (cleanDate && !isValidAccessInfoDate(cleanDate)) {
      glassHaptics.reject();
      setAccessDateError('请输入有效的公历日期，如 2026-12 或 2026-12-12');
      return;
    }
    setAccessDateError(null);
    await onQuickPatch(place.id, {
      accessStatus: nextAccess,
      accessInfoDate: cleanDate || null,
    });
    setAccessMenuOpen(false);
  };

  const handleAccessDone = async () => {
    if (!place) {
      setAccessMenuOpen(false);
      return;
    }
    const cleanDate = accessDateDraft.trim();
    const prevDate = (place.accessInfoDate || '').trim();
    if (place.accessStatus !== 'unknown' && cleanDate !== prevDate) {
      if (cleanDate && !isValidAccessInfoDate(cleanDate)) {
        glassHaptics.reject();
        setAccessDateError('请输入有效的公历日期，如 2026-12 或 2026-12-12');
        return;
      }
      setAccessDateError(null);
      await onQuickPatch(place.id, {
        accessStatus: place.accessStatus,
        accessInfoDate: cleanDate || null,
      });
    }
    setAccessDateError(null);
    setAccessMenuOpen(false);
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!place) return;
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await onUploadImages(place.id, files);
  };

  const handleConfirmDelete = async () => {
    if (!place || deleting) return;
    setDeleting(true);
    try {
      await onDeletePlace(place);
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleConfirmDeleteImage = async () => {
    if (!place || !pendingDeleteImageId || deletingImage) return;
    setDeletingImage(true);
    try {
      await onDeleteImage(place.id, pendingDeleteImageId);
    } finally {
      setDeletingImage(false);
      setPendingDeleteImageId(null);
    }
  };

  const handleOpenExternalLink = (event: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (!isNativeApp()) return;
    event.preventDefault();
    void openExternalUrl(url);
  };

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest('button, input, a')) return;
    settleAnimation.current?.stop();
    const startLift = visualLift.get();
    const startHeight = getDetailPanelHeight(startLift, collapsedLift);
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
    const expandedLift = heights.expanded + DETAIL_OPEN_SHEET_INSET;
    const nextLift =
      lift > expandedLift
        ? expandedLift + applyRubberBand(lift - expandedLift, 34)
        : lift < collapsedLift
          ? collapsedLift + applyRubberBand(lift - collapsedLift, 22)
          : lift;
    visualLift.set(nextLift);

    const curHeight = getDetailPanelHeight(nextLift, collapsedLift);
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

    const finalHeight = getDetailPanelHeight(visualLift.get(), collapsedLift);
    const vy = !cancelled && drag.moved && performance.now() - drag.lastTime < 90 ? drag.velocityY : 0;
    const moved = drag.moved;
    releaseVelocity.current = -vy * 1000;
    setSheetDragging(false);

    if (cancelled) return;
    const commitUserSnap = (nextSnap: MobileSheetSnap) => {
      if (nextSnap !== mobileSnap) {
        glassHaptics.snap();
      }
      onMobileSnapChange(nextSnap);
    };

    if (!moved) {
      commitUserSnap(
        mobileSnap === 'collapsed' ? 'half' : mobileSnap === 'half' ? 'expanded' : 'half',
      );
      return;
    }

    // Velocity-aware 3-stop snap (collapsed floating pill / half / expanded)
    if (vy < -0.4) {
      commitUserSnap(finalHeight > heights.half * 0.85 ? 'expanded' : 'half');
      return;
    }
    if (vy > 0.36) {
      commitUserSnap(finalHeight < heights.half * 1.15 ? 'collapsed' : 'half');
      return;
    }

    const startHeight = getDetailPanelHeight(drag.startLift, collapsedLift);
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

  const renderAccessIcon = (acc: AccessStatus) => {
    if (acc === 'allowed') return <ShieldCheck size={13} strokeWidth={2} />;
    if (acc === 'blocked') return <ShieldAlert size={13} strokeWidth={2} />;
    return <ShieldQuestion size={13} strokeWidth={2} />;
  };

  const renderTravelModeIcon = () => {
    if (prefs.defaultRouteMode === 'driving') {
      return <Car size={16} strokeWidth={2.1} aria-hidden="true" />;
    }
    if (prefs.defaultRouteMode === 'walking') {
      return <Footprints size={16} strokeWidth={2.1} aria-hidden="true" />;
    }
    return <Bus size={16} strokeWidth={2.1} aria-hidden="true" />;
  };

  const renderDetailSkeleton = (variant: 'mobile' | 'desktop') => (
    <div
      className={`v14-detail-skeleton${variant === 'desktop' ? ' is-desktop' : ''}`}
      role="status"
      aria-busy="true"
      aria-label="正在载入地点详情"
    >
      <span className="v14-sr-only">正在载入地点详情…</span>
      {variant === 'mobile' && (
        <>
          <div className="v14-skel-hero" aria-hidden="true">
            <div className="v14-skel-block v14-skel-title" />
            <div className="v14-skel-block v14-skel-subtitle" />
            <div className="v14-skel-pills">
              <div className="v14-skel-block v14-skel-pill w-lg" />
              <div className="v14-skel-block v14-skel-pill w-sm" />
            </div>
          </div>

          <div className="v14-skel-actions" aria-hidden="true">
            <div className="v14-skel-block v14-skel-cta-primary" />
            <div className="v14-skel-block v14-skel-cta-secondary" />
            <div className="v14-skel-block v14-skel-cta-circle" />
          </div>
        </>
      )}

      <div className="v14-skel-photos" aria-hidden="true">
        <div className="v14-skel-block v14-skel-photo-tile" />
        <div className="v14-skel-block v14-skel-photo-tile is-peek" />
      </div>

      <div className="v14-skel-section" aria-hidden="true">
        <div className="v14-skel-block v14-skel-sec-title" />
        <div className="am-card v14-skel-card">
          <div className="v14-skel-row">
            <div className="v14-skel-block v14-skel-label" />
            <div className="v14-skel-block v14-skel-line" />
          </div>
          <div className="v14-skel-row">
            <div className="v14-skel-block v14-skel-label" />
            <div className="v14-skel-block v14-skel-line is-short" />
          </div>
          <div className="v14-skel-row">
            <div className="v14-skel-block v14-skel-label" />
            <div className="v14-skel-block v14-skel-line" />
          </div>
        </div>
      </div>
    </div>
  );

  const fullBody = place ? (
    <>
      {/* Visited nudge prompt (PRD §11) */}
      {visitedPrompt && (
        <div className="detail-nudge ya-sunken">
          <div className="detail-nudge-text">
            已标记为「去过」。要不要顺便更新「能不能进」或现场备注？
          </div>
          <div className="detail-nudge-actions">
            <button
              type="button"
              className="ya-btn ya-btn-primary ya-btn-sm"
              onClick={() => {
                setVisitedPrompt(false);
                onEdit(place);
              }}
            >
              去更新
            </button>
            <button
              type="button"
              className="ya-btn ya-btn-ghost ya-btn-sm"
              onClick={() => setVisitedPrompt(false)}
            >
              跳过
            </button>
          </div>
        </div>
      )}

      {/* Photo Collage (Desktop & Mobile Expanded) */}
      <div className="detail-gallery-section">
        {images.length > 0 ? (
          <div className={`detail-collage count-${Math.min(images.length, 5)}`}>
            <button
              type="button"
              className="collage-main"
              onClick={() => onOpenLightbox(0)}
              aria-label="查看封面大图"
            >
              <img src={images[0].url} alt={place.name} />
              <span className="collage-count-pill ya-mono">1 / {images.length}</span>
            </button>
            {images.length > 1 && (
              <div className={`collage-side items-${Math.min(images.length - 1, 4)}`}>
                {images.slice(1, 5).map((img, idx) => (
                  <div key={img.id} className="collage-thumb-wrap">
                    <button
                      type="button"
                      className="collage-thumb"
                      onClick={() => onOpenLightbox(idx + 1)}
                      aria-label={`查看第 ${idx + 2} 张参考图`}
                    >
                      <img src={img.url} alt={`${place.name} 参考图 ${idx + 2}`} />
                    </button>
                    <button
                      type="button"
                      className="collage-thumb-del"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingDeleteImageId(img.id);
                      }}
                      title="删除图片"
                      aria-label="删除图片"
                    >
                      <X size={12} strokeWidth={2.2} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="detail-photo-empty ya-sunken"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingImages}
          >
            <ImagePlus size={18} strokeWidth={1.75} />
            <span>添加参考图（最多 5 张，首张自动作为封面）</span>
          </button>
        )}

        {/* Inline photo upload toolbar */}
        <div className="detail-photo-bar">
          <span className="detail-photo-meta">
            参考图 {images.length} / 5
            {uploadFeedback ? ` · ${uploadFeedback}` : ''}
          </span>
          {remainingImageSlots > 0 && (
            <button
              type="button"
              className="ya-btn ya-btn-ghost ya-btn-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingImages}
            >
              {uploadingImages ? (
                <span className="ya-breathe" />
              ) : (
                <ImagePlus size={14} strokeWidth={1.75} />
              )}
              <span>{uploadingImages ? '上传中…' : '上传图片'}</span>
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
            multiple
            hidden
            onChange={handleFilePicked}
          />
        </div>
      </div>

      {/* Recessed Information Well (inset-before-raised per design system) */}
      <div className="detail-info-well ya-sunken">
        {/* Address & Coordinates */}
        <div className="detail-info-row">
          <div className="detail-info-key">
            <MapPin size={15} strokeWidth={1.75} />
            <span>位置</span>
          </div>
          <div className="detail-info-val">
            <div className="detail-addr-line">
              {place.address ||
                [place.city, place.district].filter(Boolean).join(' ') ||
                '暂无地址信息'}
            </div>
            <div className="detail-coord-row">
              <span className="ya-mono detail-coord-text">
                {formatCoordPair(getPreferredCoord(place).lng, getPreferredCoord(place).lat)} ({coordDatumLabel})
              </span>
              <button
                type="button"
                className="detail-inline-act"
                onClick={() => copyPreferredCoord(place)}
                title={`复制 ${coordDatumLabel} 坐标`}
              >
                <Copy size={12} strokeWidth={1.85} />
              </button>
              <button
                type="button"
                className="detail-inline-act"
                onClick={() => onRelocate(place)}
                title="在地图上微调坐标"
              >
                <Crosshair size={12} strokeWidth={1.85} />
                <span>改坐标</span>
              </button>
            </div>
          </div>
        </div>

        {/* Place Note */}
        <div className="detail-info-row" id="detail-sec-note">
          <div className="detail-info-key">
            <FileText size={15} strokeWidth={1.75} />
            <span>地点备注</span>
          </div>
          <div className="detail-info-val">
            {place.note ? (
              <p className="detail-note-text">{place.note}</p>
            ) : (
              <span className="detail-placeholder">暂无备注，点底部「编辑」补充现场记录</span>
            )}
          </div>
        </div>

        {/* Transport Note */}
        <div className="detail-info-row" id="detail-sec-transport">
          <div className="detail-info-key">
            <Bus size={15} strokeWidth={1.75} />
            <span>交通说明</span>
          </div>
          <div className="detail-info-val">
            {place.transportNote ? (
              <p className="detail-note-text">{place.transportNote}</p>
            ) : (
              <span className="detail-placeholder">暂未填写交通说明</span>
            )}
          </div>
        </div>

        {/* External Links */}
        <div className="detail-info-row" id="detail-sec-links">
          <div className="detail-info-key">
            <Link2 size={15} strokeWidth={1.75} />
            <span>链接</span>
          </div>
          <div className="detail-info-val">
            {safeLinks.length > 0 ? (
              <div className="detail-links-list">
                {safeLinks.map((link, idx) => (
                  <a
                    key={`${link.url}-${idx}`}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="detail-link-row"
                    onClick={(e) => handleOpenExternalLink(e, link.url)}
                  >
                    <ChevronRight size={13} strokeWidth={2} className="detail-link-chev" />
                    <span className="detail-link-title">
                      {link.title
                        ? `${formatDomainLabel(link.url)} · ${link.title}`
                        : `${formatDomainLabel(link.url)} · ${link.url}`}
                    </span>
                    <ExternalLink size={13} strokeWidth={1.75} className="detail-link-ext" />
                  </a>
                ))}
              </div>
            ) : (
              <span className="detail-placeholder">暂无外部链接</span>
            )}
          </div>
        </div>
      </div>

      {/* Nearby Saved Places */}
      <div className="detail-nearby-section" id="detail-sec-nearby">
        <div className="detail-section-head">
          <div className="detail-section-title">
            <MapPin size={15} strokeWidth={1.85} />
            <span>附近收藏（{nearby.length}）</span>
          </div>
          <span className="detail-section-meta">直线距离 5 km 内</span>
        </div>

        {loadingNearby ? (
          <div className="detail-nearby-empty ya-sunken">
            <span className="ya-breathe" />
            <span>正在查找附近收藏…</span>
          </div>
        ) : nearby.length === 0 ? (
          <div className="detail-nearby-empty ya-sunken">5 km 内还没有其他收藏地点</div>
        ) : (
          <div className="detail-nearby-list ya-sunken">
            {nearby.map((item) => {
              const itemInBasket = basketIds.has(item.id);
              return (
                <div key={item.id} className="nearby-row">
                  <button
                    type="button"
                    className="nearby-main"
                    onClick={() => onSelectNearby(item.id)}
                  >
                    <div className="nearby-thumb">
                      {item.coverImageUrl ? (
                        <img src={item.coverImageUrl} alt={item.name} />
                      ) : (
                        <MapPin size={15} strokeWidth={1.75} />
                      )}
                    </div>
                    <div className="nearby-info">
                      <div className="nearby-name">{item.name}</div>
                      <div className="nearby-sub">
                        <span className="ya-mono">{formatDistance(item.distanceMeters)}</span>
                        <span>·</span>
                        <span>{item.category || '未分类'}</span>
                        <span>·</span>
                        <span>{PLACE_STATUS_LABELS[item.status]}</span>
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className={`nearby-basket-btn ${itemInBasket ? 'active' : ''}`}
                    onClick={() => onToggleBasket(item.id)}
                    title={itemInBasket ? '移出待规划' : '加入待规划'}
                    aria-label={itemInBasket ? '移出待规划' : '加入待规划'}
                  >
                    {itemInBasket ? (
                      <Check size={14} strokeWidth={2.2} />
                    ) : (
                      <Plus size={14} strokeWidth={2.2} />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  ) : (
    renderDetailSkeleton('desktop')
  );

  // Quick status + access pills shared between desktop and mobile
  const statusPills = place ? (
    <div className="detail-pills-row">
      {/* Category + Status quick selector */}
      <div className="pill-dropdown-wrap">
        <button
          type="button"
          className={`ya-badge ${getStatusBadgeTone(place.status)} interactive-pill`}
          onClick={() => {
            setStatusMenuOpen((v) => !v);
            setAccessMenuOpen(false);
          }}
        >
          <span>
            {place.category || '未分类'} · {PLACE_STATUS_LABELS[place.status]}
          </span>
          <ChevronDown size={13} strokeWidth={2} />
        </button>

        <GlassMenu open={statusMenuOpen} className="inline-menu">
          <div className="inline-menu-head">切换个人状态</div>
          {PLACE_STATUS_ORDER.map((st) => (
            <button
              key={st}
              type="button"
              className={`inline-menu-item ${place.status === st ? 'selected' : ''}`}
              onClick={() => handleStatusPick(st)}
            >
              <span>{PLACE_STATUS_LABELS[st]}</span>
              {place.status === st && <Check size={14} strokeWidth={2.2} />}
            </button>
          ))}
        </GlassMenu>
      </div>

      {/* Access status + info date quick selector */}
      <div className="pill-dropdown-wrap">
        <button
          type="button"
          className={`ya-badge ${getAccessBadgeTone(place.accessStatus)} interactive-pill`}
          onClick={() => {
            setAccessMenuOpen((v) => !v);
            setStatusMenuOpen(false);
          }}
        >
          {renderAccessIcon(place.accessStatus)}
          <span>
            {ACCESS_STATUS_DETAIL_LABELS[place.accessStatus]}
            {place.accessStatus !== 'unknown' && place.accessInfoDate
              ? ` · 情报 ${formatAccessDate(place.accessInfoDate)}`
              : ''}
          </span>
          <ChevronDown size={13} strokeWidth={2} />
        </button>

        <GlassMenu open={accessMenuOpen} className="inline-menu wide">
          <div className="inline-menu-head">能不能进与情报时间</div>
          <div className="inline-menu-date">
            <div className="access-date-head">
              <label htmlFor="quick-access-date">情报时间（可选）</label>
              <div className="access-date-quick-pills">
                <button
                  type="button"
                  className="access-date-pill"
                  onClick={() => {
                    setAccessDateDraft(getTodayDateString());
                    setAccessDateError(null);
                  }}
                >
                  今天
                </button>
                <button
                  type="button"
                  className="access-date-pill"
                  onClick={() => {
                    setAccessDateDraft(getCurrentMonthString());
                    setAccessDateError(null);
                  }}
                >
                  本月
                </button>
              </div>
            </div>
            <input
              id="quick-access-date"
              type="text"
              className="ya-input"
              placeholder="YYYY-MM 或 YYYY-MM-DD"
              value={accessDateDraft}
              onChange={(e) => {
                setAccessDateDraft(e.target.value);
                if (accessDateError) setAccessDateError(null);
              }}
            />
            {accessDateError && <div className="field-feedback error">{accessDateError}</div>}
          </div>
          {ACCESS_STATUS_ORDER.map((acc) => (
            <button
              key={acc}
              type="button"
              className={`inline-menu-item ${place.accessStatus === acc ? 'selected' : ''}`}
              onClick={() => handleAccessPick(acc)}
            >
              <span>{ACCESS_STATUS_LABELS[acc]}（{ACCESS_STATUS_DETAIL_LABELS[acc]}）</span>
              {place.accessStatus === acc && <Check size={14} strokeWidth={2.2} />}
            </button>
          ))}
        </GlassMenu>
      </div>
    </div>
  ) : null;

  // Delete confirmation modals
  const deleteModal = (
    <>
      <GlassConfirmDialog
        open={Boolean(confirmDelete && place)}
        title={place ? `删除「${place.name}」？` : '删除地点？'}
        description="删除后地点会先移出地图和待规划，几秒内仍可以通过提示栏撤销恢复。"
        confirmLabel="确认删除"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setConfirmDelete(false);
        }}
      />
      <GlassConfirmDialog
        open={pendingDeleteImageId !== null}
        title="删除这张参考图？"
        description="删除后无法恢复，若删除封面图将自动由下一张参考图接替封面。"
        confirmLabel="确认删除"
        tone="danger"
        busy={deletingImage}
        onConfirm={handleConfirmDeleteImage}
        onCancel={() => {
          if (!deletingImage) setPendingDeleteImageId(null);
        }}
      />
    </>
  );

  // DIST-02: one share trigger, two outputs — place link or portrait name card.
  const shareTrigger = (options: {
    className: string;
    icon: 'share' | 'share2';
    size: number;
    strokeWidth: number;
    surface: boolean;
    alignRight?: boolean;
  }) => {
    const Icon = options.icon === 'share' ? Share : Share2;
    return (
      <div className={`pill-dropdown-wrap share-trigger-wrap${options.alignRight ? ' is-right' : ''}`}>
        <button
          type="button"
          className={options.className}
          disabled={!place}
          aria-label="分享地点"
          aria-haspopup="menu"
          aria-expanded={shareMenuOpen}
          title="分享地点"
          onClick={(event) => {
            event.stopPropagation();
            setBasketMenuOpen(false);
            setShareMenuOpen((open) => !open);
          }}
        >
          {options.surface && (
            <span className="am-detail-nav-surface" data-glass-tier="dew" aria-hidden="true" />
          )}
          <Icon size={options.size} strokeWidth={options.strokeWidth} />
        </button>
        <GlassMenu
          open={shareMenuOpen && Boolean(place)}
          className={`inline-menu share-trigger-menu${options.alignRight ? ' align-right' : ''}`}
        >
          <button
            type="button"
            className="inline-menu-item"
            onClick={() => {
              setShareMenuOpen(false);
              if (!place) return;
              void sharePlace(place).then((result) => {
                if (!result) return;
                glassHaptics.confirm();
                onCopySuccess(result);
              });
            }}
          >
            <Link2 size={14} strokeWidth={2} />
            <span>分享地点链接</span>
          </button>
          <button
            type="button"
            className="inline-menu-item"
            onClick={() => {
              setShareMenuOpen(false);
              if (!place) return;
              glassHaptics.selection();
              setNameCard(placeNameCardDataFromPlace(place));
            }}
          >
            <IdCard size={14} strokeWidth={2} />
            <span>生成竖版名片卡</span>
          </button>
        </GlassMenu>
      </div>
    );
  };

  const nameCardSheet = nameCard ? (
    <Suspense fallback={null}>
      <LazyLocationShareSheet
        isMobile={isMobile}
        data={null}
        place={nameCard}
        onNotify={(message) => onCopySuccess(message)}
        onClose={() => setNameCard(null)}
      />
    </Suspense>
  ) : null;

  // ---------------- MOBILE PLACE DETAIL BOTTOM SHEET ----------------
  if (isMobile) {
    const distanceFromUser =
      place && userWgsCoord ? haversineMeters(userWgsCoord, place.coordinate) : null;
    const matchedCollections = place
      ? collections.filter((col) => col.placeIds?.includes(place.id))
      : [];
    const isPinned = place ? pinnedIds.includes(place.id) : false;

    const regionText = place
      ? [place.city, place.district].filter(Boolean).join('')
      : '';
    const cleanAddress = place?.address?.trim() || '';
    let dedupedAddress = '';
    if (cleanAddress) {
      if (
        regionText &&
        (cleanAddress.includes(regionText) ||
          (place?.city && cleanAddress.startsWith(place.city)) ||
          (place?.district && cleanAddress.includes(place.district)))
      ) {
        dedupedAddress = cleanAddress;
      } else if (regionText) {
        dedupedAddress = `${regionText}${cleanAddress}`;
      } else {
        dedupedAddress = cleanAddress;
      }
    } else {
      dedupedAddress = regionText;
    }

    const heroSubtitle = place
      ? [place.category || '未分类', dedupedAddress].filter(Boolean).join(' · ')
      : '';

    const defaultSubtitle = place
      ? `${place.category || '未分类'}${regionText ? ` · ${regionText}` : ''}`
      : '';
    const pillSubtitleText =
      isPillGlass && distanceFromUser !== null
        ? `距离：${formatDistance(distanceFromUser)}`
        : defaultSubtitle;

    return (
      <>
        <aside
          ref={sheetRef}
          className={`am-detail-sheet ${mobileSnap} ${isCollapsed ? 'is-collapsed' : ''} ${isPillGlass ? 'is-pill-glass' : ''} ${isMoving ? 'is-moving' : ''} ${isOpaque ? 'is-opaque' : ''}`}
          style={
            {
              '--am-detail-lift': visualLift.get(),
              '--am-detail-collapsed-lift': collapsedLift,
              '--am-detail-collapsed-height': heights.collapsed,
              '--am-detail-half-height': heights.half,
              '--am-detail-opaque-height': opaqueHeight,
              '--am-detail-max-height': heights.expanded,
              '--am-detail-scroll-tail': settledSnap === 'half' ? heights.expanded - heights.half : 0,
              '--am-detail-dock-travel': DETAIL_DOCK_TRAVEL,
              '--am-detail-floating-inset': DETAIL_COLLAPSED_BOTTOM_MARGIN,
              '--am-detail-open-inset': DETAIL_OPEN_SHEET_INSET,
            } as CSSProperties
          }
          aria-label="地点详情"
        >
          <div className="am-sheet-surface" aria-hidden="true">
            <div className="am-sheet-frost" />
            <div className="am-sheet-fill" />
          </div>
          {/* 1:1 physical drag zone + sticky scrolled header / collapsed floating pill */}
          <div
            className={`am-detail-top ${mobileScrolled && !isPillGlass ? 'scrolled' : ''}`}
            data-glass-host={isPillGlass ? '' : undefined}
            onPointerDown={handleSheetPointerDown}
            onPointerMove={handleSheetPointerMove}
            onPointerUp={(e) => finishSheetDrag(e, false)}
            onPointerCancel={(e) => finishSheetDrag(e, true)}
            onLostPointerCapture={(e) => finishSheetDrag(e, true)}
          >
            {isPillGlass && <LiquidGlassLayer tier="prism" sharedScene />}
            <div className="am-grabber-bar" aria-hidden="true" />
            <div className="am-detail-nav-bar">
              {shareTrigger({
                className: 'am-detail-nav-btn',
                icon: 'share',
                size: 17,
                strokeWidth: 2,
                surface: true,
              })}

              <div className="am-detail-title-center">
                <h2>{place?.name || '载入中…'}</h2>
                {place && isPillGlass && pillSubtitleText && <p>{pillSubtitleText}</p>}
              </div>

              <button
                type="button"
                className="am-detail-nav-btn"
                onClick={onClose}
                aria-label="关闭详情"
              >
                <span className="am-detail-nav-surface" data-glass-tier="dew" aria-hidden="true" />
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>
          </div>

          {!isCollapsed && (
            <div
              className="am-detail-scroll"
              ref={scrollRef}
              onScroll={(e) => {
                const scrolled = e.currentTarget.scrollTop > 36;
                if (scrolled !== mobileScrolled) setMobileScrolled(scrolled);
              }}
            >
            {place ? (
              <div className="am-detail-body">
                {/* 1. Centered Place Detail Hero Header: Title -> Category + Address -> Status Pills */}
                <header className="am-place-hero">
                  <h2 className="am-place-title">{place.name}</h2>
                  {heroSubtitle && <p className="am-place-subtitle">{heroSubtitle}</p>}

                  <div className="am-place-pills">
                    <button
                      type="button"
                      className={`am-status-pill tone-${getAccessBadgeTone(place.accessStatus)}`}
                      aria-label={`通行状态，${ACCESS_STATUS_DETAIL_LABELS[place.accessStatus]}`}
                      aria-expanded={accessMenuOpen}
                      onClick={() => {
                        setAccessMenuOpen((v) => !v);
                        setStatusMenuOpen(false);
                        setBasketMenuOpen(false);
                      }}
                    >
                      <span className="am-status-dot" aria-hidden="true" />
                      <span>{ACCESS_STATUS_DETAIL_LABELS[place.accessStatus]}</span>
                      {place.accessStatus !== 'unknown' && place.accessInfoDate && (
                        <span className="am-status-pill-date">
                          · {formatAccessDate(place.accessInfoDate)}
                        </span>
                      )}
                      <ChevronDown size={13} strokeWidth={2} className="am-status-chevron" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      className={`am-status-pill is-personal ${place.status === 'visited' ? 'is-visited' : ''}`}
                      aria-label={`个人状态，${PLACE_STATUS_LABELS[place.status]}`}
                      aria-expanded={statusMenuOpen}
                      onClick={() => {
                        setStatusMenuOpen((v) => !v);
                        setAccessMenuOpen(false);
                        setBasketMenuOpen(false);
                      }}
                    >
                      {place.status === 'visited' && (
                        <Check size={13} strokeWidth={2.3} aria-hidden="true" />
                      )}
                      <span>{PLACE_STATUS_LABELS[place.status]}</span>
                      <ChevronDown size={13} strokeWidth={2} className="am-status-chevron" aria-hidden="true" />
                    </button>
                  </div>
                </header>

                <AnimatePresence initial={false}>
                  {statusMenuOpen && (
                    <motion.div
                      key="status-picker"
                      className="am-card am-quick-picker"
                      initial={reduceMotion ? false : { opacity: 0, y: -6, scale: 0.985 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.985 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <div className="am-quick-picker-head">
                        <span>个人状态</span>
                        <button
                          type="button"
                          className="am-quick-picker-done"
                          onClick={() => setStatusMenuOpen(false)}
                        >
                          完成
                        </button>
                      </div>
                      <div className="am-picker-options is-grid-3">
                        {PLACE_STATUS_ORDER.map((st) => {
                          const selected = place.status === st;
                          return (
                            <button
                              key={st}
                              type="button"
                              className={`am-picker-option ${selected ? 'is-selected' : ''}`}
                              aria-pressed={selected}
                              onClick={() => void handleStatusPick(st)}
                            >
                              {selected && <Check size={13} strokeWidth={2.4} aria-hidden="true" />}
                              <span>{PLACE_STATUS_LABELS[st]}</span>
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}

                  {accessMenuOpen && (
                    <motion.div
                      key="access-picker"
                      className="am-card am-quick-picker"
                      initial={reduceMotion ? false : { opacity: 0, y: -6, scale: 0.985 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.985 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <div className="am-quick-picker-head">
                        <span>通行状态</span>
                        <button
                          type="button"
                          className="am-quick-picker-done"
                          onClick={() => void handleAccessDone()}
                        >
                          完成
                        </button>
                      </div>
                      <div className="am-picker-options is-grid-3">
                        {ACCESS_STATUS_ORDER.map((acc) => {
                          const selected = place.accessStatus === acc;
                          const tone = getAccessBadgeTone(acc);
                          const shortLabel =
                            acc === 'unknown' ? '不确定' : ACCESS_STATUS_DETAIL_LABELS[acc];
                          return (
                            <button
                              key={acc}
                              type="button"
                              className={`am-picker-option tone-${tone} ${selected ? 'is-selected' : ''}`}
                              aria-label={ACCESS_STATUS_DETAIL_LABELS[acc]}
                              aria-pressed={selected}
                              onClick={() => void handleAccessPick(acc)}
                            >
                              <span className="am-status-dot" aria-hidden="true" />
                              <span>{shortLabel}</span>
                              {selected && <Check size={13} strokeWidth={2.4} aria-hidden="true" />}
                            </button>
                          );
                        })}
                      </div>
                      <label className="am-picker-field">
                        <span className="am-picker-field-label">情报时间</span>
                        <input
                          type="text"
                          className="am-picker-input ya-mono"
                          aria-label="情报时间"
                          placeholder="可选，如 2026-12"
                          value={accessDateDraft}
                          onChange={(e) => {
                            setAccessDateDraft(e.target.value);
                            if (accessDateError) setAccessDateError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleAccessDone();
                          }}
                        />
                        {accessDateDraft && (
                          <button
                            type="button"
                            className="am-picker-clear"
                            aria-label="清空情报时间"
                            onClick={() => {
                              setAccessDateDraft('');
                              setAccessDateError(null);
                            }}
                          >
                            <X size={13} strokeWidth={2.2} />
                          </button>
                        )}
                      </label>
                      <div className="access-date-quick-pills mobile">
                        <button
                          type="button"
                          className="access-date-pill"
                          onClick={() => {
                            setAccessDateDraft(getTodayDateString());
                            setAccessDateError(null);
                          }}
                        >
                          今天
                        </button>
                        <button
                          type="button"
                          className="access-date-pill"
                          onClick={() => {
                            setAccessDateDraft(getCurrentMonthString());
                            setAccessDateError(null);
                          }}
                        >
                          本月
                        </button>
                      </div>
                      {accessDateError && <div className="field-feedback error">{accessDateError}</div>}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Unified Fixed 3-Button Action Bar: Primary Nav + Secondary Basket/Menu + Pin */}
                <div className="am-place-actions">
                  <button
                    type="button"
                    className="am-detail-primary-cta"
                    aria-label={`${NAV_APP_LABELS[prefs.navApp]}导航`}
                    onClick={() => {
                      setBasketMenuOpen(false);
                      const navUrl = buildExternalNavUrl(prefs.navApp, place, prefs.defaultRouteMode);
                      if (navUrl) {
                        void openExternalUrl(navUrl).catch(() => {
                          onCopySuccess('无法拉起外部导航应用，请检查浏览器或地图应用权限');
                        });
                      }
                    }}
                  >
                    {renderTravelModeIcon()}
                    <span>导航</span>
                    {distanceFromUser !== null && (
                      <span className="am-detail-cta-dist ya-mono">
                        · {formatDistance(distanceFromUser)}
                      </span>
                    )}
                  </button>

                  <div className="v14-basket-menu-wrap">
                    <button
                      type="button"
                      className={`am-place-secondary-cta v14-basket-cta ${inBasket ? 'is-active' : ''}`}
                      aria-label={inBasket ? '已在待规划，展开路线操作' : '加入待规划'}
                      aria-haspopup={inBasket ? 'menu' : undefined}
                      aria-expanded={inBasket ? basketMenuOpen : undefined}
                      onClick={(event) => {
                        event.stopPropagation();
                        setStatusMenuOpen(false);
                        setAccessMenuOpen(false);
                        setShareMenuOpen(false);
                        if (inBasket) {
                          glassHaptics.selection();
                          setBasketMenuOpen((open) => !open);
                        } else {
                          glassHaptics.confirm();
                          onToggleBasket(place.id);
                        }
                      }}
                    >
                      {inBasket ? (
                        <>
                          <Check size={15} strokeWidth={2.3} aria-hidden="true" />
                          <span>已在待规划</span>
                          <ChevronDown
                            size={13}
                            strokeWidth={2.2}
                            className={`v14-basket-cta-chevron${basketMenuOpen ? ' is-open' : ''}`}
                            aria-hidden="true"
                          />
                        </>
                      ) : (
                        <>
                          <Route size={16} strokeWidth={1.9} aria-hidden="true" />
                          <span>加入待规划</span>
                        </>
                      )}
                    </button>

                    <GlassMenu
                      open={basketMenuOpen && inBasket}
                      className="am-popover-menu v14-basket-popover"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="am-popover-item"
                        onClick={() => {
                          setBasketMenuOpen(false);
                          glassHaptics.selection();
                          onOpenRoutes();
                        }}
                      >
                        <Route size={15} strokeWidth={2} />
                        <span>去规划路线</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="am-popover-item danger"
                        onClick={() => {
                          setBasketMenuOpen(false);
                          glassHaptics.selection();
                          onToggleBasket(place.id);
                        }}
                      >
                        <Trash2 size={15} strokeWidth={2} />
                        <span>移出待规划</span>
                      </button>
                    </GlassMenu>
                  </div>

                  <button
                    type="button"
                    className={`am-place-pin-btn ${isPinned ? 'is-pinned' : ''}`}
                    aria-label={isPinned ? '取消置顶' : '置顶到主页'}
                    aria-pressed={isPinned}
                    title={isPinned ? '取消置顶' : '置顶'}
                    onClick={() => {
                      setBasketMenuOpen(false);
                      const pinned = togglePin(place.id);
                      if (pinned) glassHaptics.snap();
                      else glassHaptics.selection();
                      onCopySuccess(
                        pinned ? `已置顶「${place.name}」到主页` : `已取消置顶「${place.name}」`,
                      );
                    }}
                  >
                    <Pin
                      size={17}
                      strokeWidth={2}
                      fill={isPinned ? 'currentColor' : 'none'}
                      aria-hidden="true"
                    />
                  </button>
                </div>

                {visitedPrompt && (
                  <div className="am-card am-nudge-card">
                    <div className="detail-nudge-text">
                      已标记为「去过」。要不要顺便更新「能不能进」或现场备注？
                    </div>
                    <div className="detail-nudge-actions">
                      <button
                        type="button"
                        className="am-nudge-primary"
                        onClick={() => {
                          setVisitedPrompt(false);
                          onEdit(place);
                        }}
                      >
                        去更新
                      </button>
                      <button
                        type="button"
                        className="am-nudge-ghost"
                        onClick={() => setVisitedPrompt(false)}
                      >
                        跳过
                      </button>
                    </div>
                  </div>
                )}

                {/* 2. Standalone Photo Gallery Section */}
                <section className="am-photo-section" aria-label="现场参考图">
                  {images.length > 0 ? (
                    <div className={`am-photo-gallery ${images.length === 1 ? 'is-single' : ''}`}>
                      {images.map((img, idx) => (
                        <button
                          key={img.id}
                          type="button"
                          className="am-photo-card"
                          onClick={() => onOpenLightbox(idx)}
                          aria-label={`查看第 ${idx + 1} 张参考图`}
                        >
                          <img src={img.url} alt={`${place.name} 参考图 ${idx + 1}`} />
                        </button>
                      ))}
                      {remainingImageSlots > 0 && (
                        <button
                          type="button"
                          className="am-photo-add-tile"
                          aria-label={uploadingImages ? '上传中' : '添加参考图'}
                          disabled={uploadingImages}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <ImagePlus size={20} strokeWidth={1.75} aria-hidden="true" />
                          <span>{uploadingImages ? '上传中…' : '添加照片'}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    remainingImageSlots > 0 && (
                      <button
                        type="button"
                        className="am-photo-empty-btn"
                        aria-label={uploadingImages ? '上传中' : '上传参考图'}
                        disabled={uploadingImages}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <ImagePlus size={17} strokeWidth={1.85} aria-hidden="true" />
                        <span>{uploadingImages ? '正在上传照片…' : '添加现场参考图'}</span>
                        <span className="am-photo-empty-hint">最多 5 张</span>
                      </button>
                    )
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
                    multiple
                    hidden
                    onChange={handleFilePicked}
                  />
                  {uploadFeedback && (
                    <div className="am-upload-hint" role="status">{uploadFeedback}</div>
                  )}
                </section>

                {/* 3. Clean Text & Coordinates Card */}
                <section className="am-detail-section">
                  <div className="am-detail-sec-head">
                    <h3>现场资料</h3>
                    <button
                      type="button"
                      className="am-link-blue-btn am-detail-edit-action"
                      aria-label="编辑地点"
                      onClick={() => onEdit(place)}
                    >
                      <Pencil size={13} strokeWidth={2} aria-hidden="true" />
                      <span>编辑</span>
                    </button>
                  </div>

                  <div className="am-card am-info-card">
                    {place.transportNote && (
                      <div className="am-info-item">
                        <span className="am-info-label">交通说明</span>
                        <span className="am-info-val">{place.transportNote}</span>
                      </div>
                    )}

                    {place.note && (
                      <div className="am-info-item">
                        <span className="am-info-label">地点备注</span>
                        <span className="am-info-val">{place.note}</span>
                      </div>
                    )}

                    {safeLinks.length > 0 && (
                      <div className="am-info-item">
                        <span className="am-info-label">外部链接</span>
                        <div className="detail-links-list">
                          {safeLinks.map((link, idx) => (
                            <a
                              key={`m-link-${link.url}-${idx}`}
                              href={link.url}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="detail-link-row"
                              onClick={(e) => handleOpenExternalLink(e, link.url)}
                            >
                              <span className="detail-link-title">
                                {link.title
                                  ? `${formatDomainLabel(link.url)} · ${link.title}`
                                  : formatDomainLabel(link.url)}
                              </span>
                              <ExternalLink size={13} strokeWidth={1.75} className="detail-link-ext" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="am-info-item">
                      <span className="am-info-label">坐标 ({coordDatumLabel})</span>
                      <div className="am-info-val-row">
                        <span className="am-info-val ya-mono">
                          {formatCoordPair(
                            getPreferredCoord(place).lng,
                            getPreferredCoord(place).lat,
                          )}
                        </span>
                        <div className="am-coord-actions">
                          <button
                            type="button"
                            className="am-coord-copy-btn"
                            aria-label="复制坐标"
                            onClick={() => copyPreferredCoord(place)}
                          >
                            复制
                          </button>
                          <button
                            type="button"
                            className="am-coord-copy-btn"
                            aria-label="在地图上改坐标"
                            onClick={() => onRelocate(place)}
                          >
                            改坐标
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                {matchedCollections.length > 0 && (
                  <section className="am-detail-section">
                    <div className="am-detail-sec-head">
                      <h3>所在合集</h3>
                    </div>
                    <div className="am-card am-grouped-list">
                      {matchedCollections.map((col) => (
                        <div key={col.id} className="am-list-row-wrap">
                          {onSelectCollection ? (
                            <button
                              type="button"
                              className="am-list-row"
                              onClick={() => {
                                glassHaptics.selection();
                                onSelectCollection(col.id);
                              }}
                            >
                              <CategoryBadge category={place.category} size={38} />
                              <span className="am-list-main">
                                <span className="am-list-title">{col.name}</span>
                                <span className="am-list-sub">地点合集 · {col.placeIds.length} 个地点</span>
                              </span>
                              <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" aria-hidden="true" />
                            </button>
                          ) : (
                            <div className="am-list-row static">
                              <CategoryBadge category={place.category} size={38} />
                              <span className="am-list-main">
                                <span className="am-list-title">{col.name}</span>
                                <span className="am-list-sub">地点合集 · {col.placeIds.length} 个地点</span>
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <div className="am-detail-section">
                  <button
                    type="button"
                    className={`am-card am-nearby-toggle ${!loadingNearby && nearby.length === 0 ? 'is-empty' : ''}`}
                    aria-expanded={nearbyOpen}
                    onClick={() => setNearbyOpen((open) => !open)}
                  >
                    <span>附近收藏</span>
                    <span className="am-detail-sec-meta">
                      {loadingNearby ? '查找中…' : `5 km 内 · ${nearby.length} 个`}
                    </span>
                    <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
                  </button>
                  {nearbyOpen && (loadingNearby ? (
                    <div className="am-card am-empty-card is-loading" role="status">
                      <span className="ya-breathe" />
                      <span>正在查找附近收藏…</span>
                    </div>
                  ) : nearby.length === 0 ? (
                    <div className="am-card am-empty-card">5 km 内还没有其他收藏地点</div>
                  ) : (
                    <div className="am-nearby-carousel">
                      {nearby.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className="am-nearby-card"
                          onClick={() => onSelectNearby(item.id)}
                        >
                          <div className="am-nearby-cover">
                            {item.coverImageUrl ? (
                              <img src={item.coverImageUrl} alt={item.name} />
                            ) : (
                              <CategoryBadge category={item.category} status={item.status} size={40} />
                            )}
                          </div>
                          <div className="am-nearby-meta">
                            <div className="am-nearby-name">{item.name}</div>
                            <div className="am-nearby-sub">
                              <span className="ya-mono">{formatDistance(item.distanceMeters)}</span>
                              <span>·</span>
                              <span>{item.category || '未分类'}</span>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              renderDetailSkeleton('mobile')
            )}
            </div>
          )}

        </aside>
        {deleteModal}
        {nameCardSheet}
      </>
    );
  }

  // ---------------- DESKTOP RIGHT SIDE PANEL (ref-1) ----------------
  return (
    <>
      <aside className="desktop-detail-panel" aria-label="地点详情">
        <div className="detail-head">
          <div className="detail-head-top">
            <h2 className="detail-name">{place?.name || '载入中…'}</h2>
            <div className="detail-head-actions">
              {place &&
                shareTrigger({
                  className: 'ya-icon-btn',
                  icon: 'share2',
                  size: 16,
                  strokeWidth: 1.75,
                  surface: false,
                  alignRight: true,
                })}
              <button
                type="button"
                className="ya-icon-btn"
                onClick={onClose}
                aria-label="关闭详情"
              >
                <X size={18} strokeWidth={1.75} />
              </button>
            </div>
          </div>
          {statusPills}
        </div>

        <div className="detail-scroll" ref={scrollRef}>
          {fullBody}
        </div>

        {place && (
          <div className="detail-footer">
            <button
              type="button"
              className={`ya-btn ${inBasket ? 'ya-btn-sunken' : 'ya-btn-primary'} detail-cta-main`}
              onClick={() => onToggleBasket(place.id)}
            >
              {inBasket ? (
                <Check size={16} strokeWidth={2} />
              ) : (
                <Plus size={16} strokeWidth={2} />
              )}
              <TextMorph>{inBasket ? '已在待规划' : '加入待规划'}</TextMorph>
            </button>
            <button
              type="button"
              className="ya-btn ya-btn-secondary"
              onClick={() => onEdit(place)}
            >
              <Pencil size={15} strokeWidth={1.75} />
              <span>编辑</span>
            </button>
            <button
              type="button"
              className="ya-icon-btn raised"
              onClick={() => setConfirmDelete(true)}
              title="删除地点"
              aria-label="删除地点"
            >
              <Trash2 size={16} strokeWidth={1.75} />
            </button>
          </div>
        )}
      </aside>
      {deleteModal}
      {nameCardSheet}
    </>
  );
}
