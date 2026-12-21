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
} from 'react';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style as StatusBarStyle } from '@capacitor/status-bar';
import { AnimatePresence, useMotionValue, useTransform } from 'motion/react';
import {
  api,
  getFriendlyErrorMessage,
  isLocalFirstMode,
  isLocationSettingsError,
  setUnauthorizedListener,
} from './api/client';
import { isNativeApp } from './local/amapKeys';
import { syncDrafts } from './local/draftDelivery';
import { DraftRelayError } from './local/draftRelay';
import { getCoordinateQuarantineReport, markCoordinateQuarantineNotified } from './local/localStore';
import type {
  AccessStatus,
  Basket,
  CoordinateInput,
  MapConfig,
  NearbyPlace,
  PlaceCollection,
  PlaceDetail,
  PlaceFilters,
  PlaceStatus,
  PlaceSummary,
  RouteDetail,
  RouteLocation,
  SavedRoute,
} from './api/types';
import { AuthGate } from './components/AuthGate';
import { AppUpdateDialog } from './components/AppUpdateDialog';
import { BasketPanel } from './components/BasketPanel';
import { FilterPopover, countActiveFilters, type ActiveFilters } from './components/FilterPopover';
import { FloatingControls } from './components/FloatingControls';
import type { BuiltInLegalDocumentFile } from './components/LegalMarkdown';
import type { LibrarySection } from './components/LibraryPanel';
import { setGlassEnginePaused } from './components/liquid-glass/engine';
import type {
  MapCameraHandle,
  MapDistanceOverlay,
  MapRouteOverlay,
  MapUserLocation,
} from './components/MapCanvas/FallbackCanvasMap';
import { MapStage } from './components/MapCanvas/MapStage';
import { MobileAddPlaceSheet, type MobileAddDraftPrefill } from './components/mobile/MobileAddPlaceSheet';
import {
  initialMobileHomeVisualState,
  MobileHomeSheet,
  type MobileHomeSnap,
  type MobileHomeVisualState,
} from './components/mobile/MobileHomeSheet';
import {
  initialMobileDetailVisualState,
  PlaceDetailPanel,
  type MobileDetailVisualState,
  type MobileSheetSnap,
} from './components/PlaceDetailPanel';
import { OnboardingTour } from './components/OnboardingTour';
import { PlaceFormSheet, type PlaceFormInitialCoord } from './components/PlaceFormSheet';
import {
  initialMobileRouteVisualState,
  RoutePanel,
  type MobileRouteSnap,
  type MobileRouteVisualState,
} from './components/routes/RoutePanel';
import type { SettingsPage } from './components/SettingsModal';
import { ToastStack, type ToastMessage } from './components/ToastStack';

const LazySettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const LazyGuideBatchImportSheet = lazy(() =>
  import('./components/GuideBatchImportSheet').then((m) => ({ default: m.GuideBatchImportSheet })),
);
const LazyRouteExportSheet = lazy(() =>
  import('./components/routes/RouteExportSheet').then((m) => ({ default: m.RouteExportSheet })),
);
const LazyLocationShareSheet = lazy(() =>
  import('./components/LocationShareSheet').then((m) => ({ default: m.LocationShareSheet })),
);
const LazyFeedbackSheet = lazy(() =>
  import('./components/FeedbackSheet').then((m) => ({ default: m.FeedbackSheet })),
);
const LazyAmapKeyGuideModal = lazy(() =>
  import('./components/AmapKeyGuideModal').then((m) => ({ default: m.AmapKeyGuideModal })),
);
const LazyImageLightbox = lazy(() =>
  import('./components/ImageLightbox').then((m) => ({ default: m.ImageLightbox })),
);
const LazyLibraryPanel = lazy(() =>
  import('./components/LibraryPanel').then((m) => ({ default: m.LibraryPanel })),
);
import { useKeyboardViewportSync } from './hooks/useKeyboardInset';
import {
  buildDraftPrefillFromIncomingShare,
  useIncomingShare,
  type NormalizedIncomingShare,
} from './hooks/useIncomingShare';
import { useMediaQuery } from './hooks/useMediaQuery';
import { useAppPreferences } from './utils/appPreferences';
import {
  AUTO_UPDATE_DELAY_MS,
  checkForAppUpdate,
  shouldShowAutoUpdatePrompt,
  type UpdateReleaseInfo,
} from './utils/appUpdater';
import { formatNowHHMM, wgs84ToGcj02Display } from './utils/format';
import { glassHaptics } from './utils/glassHaptics';
import { getPreciseLocation, getQuickLocationSilent } from './utils/location';
import { describeLocationCardPlace, type LocationCardData } from './utils/locationCardCanvas';
import { openAppSettings } from './utils/nativeBridge';
import {
  canAutoStartOnboarding,
  ONBOARDING_DELAY_MS,
  readOnboardingStatus,
  writeOnboardingStatus,
  type OnboardingStatus,
} from './utils/onboarding';
import {
  clearRecentByScope,
  loadRecentPlaces,
  recordRecentPlace,
  removeRecentPlace,
  resetDemoRecentSeedFlag,
  seedDemoRecentPlacesIfNeeded,
  type RecentPlaceEntry,
} from './utils/recentSearches';
import {
  amapMarkerUrl,
  buildRouteExportData,
  canExportRoute,
  routeExportSourceFromDetail,
  type RouteExportData,
} from './utils/routeExport';
import { placeRouteLocation, ROUTE_STOP_LIMIT } from './utils/routes';
import { copyTextToClipboard, sharePlace } from './utils/sharing';
import {
  loadPinnedPlaceIds,
  removePinnedPlaceIds,
  savePinnedPlaceIds,
  useUserProfile,
} from './utils/userProfile';

const EMPTY_FILTERS: ActiveFilters = {
  status: [],
  category: [],
  tag: [],
  accessStatus: [],
  city: [],
  district: [],
  collectionId: null,
  updatedWithinDays: null,
  radiusMeters: null,
  distanceCenter: null,
};

type RightSurface =
  | { kind: 'none' }
  | { kind: 'detail'; placeId: string }
  | { kind: 'create' }
  | { kind: 'edit'; place: PlaceDetail }
  | { kind: 'basket' }
  | { kind: 'library'; section: LibrarySection }
  | {
      kind: 'routes';
      initialView: 'edit' | 'saved';
      initialRouteId?: string;
      initialStops?: RouteLocation[];
      initialName?: string;
    };

export function App() {
  const isMobile = useMediaQuery('(max-width: 859px)');
  useKeyboardViewportSync(isMobile);
  const { prefs, resolvedTheme: theme } = useAppPreferences();
  const { pinnedIds } = useUserProfile();
  const pinnedPlaceIds = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const autoLocatedOnStartRef = useRef(false);
  const autoUpdateCheckedRef = useRef(false);
  const manualUpdateAbortRef = useRef<AbortController | null>(null);

  // Auth state — local-first & Android APK boot straight to the map with zero password wall
  const [authState, setAuthState] = useState<'checking' | 'unauthenticated' | 'authenticated'>(() =>
    isLocalFirstMode() ? 'authenticated' : 'checking',
  );

  // Core data (separate full library vs active search/filter results for OPT-09)
  const [mapConfig, setMapConfig] = useState<MapConfig | null>(null);
  const [allPlaces, setAllPlaces] = useState<PlaceSummary[]>([]);
  const [allPlacesLoaded, setAllPlacesLoaded] = useState(false);
  const [filteredPlaces, setFilteredPlaces] = useState<PlaceSummary[]>([]);
  const [loadingPlaces, setLoadingPlaces] = useState(false);
  const [filterOptions, setFilterOptions] = useState<PlaceFilters>({ categories: [], tags: [], areas: [] });
  const [basket, setBasket] = useState<Basket>({ items: [], count: 0 });
  const [collections, setCollections] = useState<PlaceCollection[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([]);
  const [recentPlaces, setRecentPlaces] = useState<RecentPlaceEntry[]>(() => loadRecentPlaces());
  const [userWgsCoord, setUserWgsCoord] = useState<{ lng: number; lat: number } | null>(null);
  const [userLocation, setUserLocation] = useState<MapUserLocation | null>(null);
  const [autoLocatePhase, setAutoLocatePhase] = useState<'pending' | 'resolved' | 'skipped'>(() =>
    prefs.autoLocateOnStart ? 'pending' : 'skipped',
  );
  const userLocationSeqRef = useRef(0);
  const userInteractedWithMapRef = useRef(false);
  const updateDialogBackHandlerRef = useRef<(() => boolean) | null>(null);

  // Search & filter state
  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<ActiveFilters>(EMPTY_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);

  // Panels & selection
  const [surface, setSurface] = useState<RightSurface>({ kind: 'none' });
  const [mobileSnap, setMobileSnap] = useState<MobileSheetSnap>('half');
  const [mobileDetailHeightPx, setMobileDetailHeightPx] = useState(
    initialMobileDetailVisualState.heightPx,
  );
  const [mobileDetailControlsHidden, setMobileDetailControlsHidden] = useState(false);
  const mobileDetailVisual = useMotionValue(initialMobileDetailVisualState);
  const mobileDetailControlsBottom = useTransform(
    mobileDetailVisual,
    ({ liftPx }) => `calc(${liftPx + 14}px + env(safe-area-inset-bottom))`,
  );
  const mobileDetailControlsOpacity = useTransform(
    mobileDetailVisual,
    ({ mapControlsOpacity }) => mapControlsOpacity,
  );
  const updateMobileDetailVisual = useCallback(
    (visual: MobileDetailVisualState) => {
      mobileDetailVisual.set(visual);
      setMobileDetailHeightPx(visual.heightPx);
      setMobileDetailControlsHidden(visual.mapControlsOpacity === 0);
    },
    [mobileDetailVisual],
  );
  const [mobileRouteSnap, setMobileRouteSnap] = useState<MobileRouteSnap>('half');
  const [mobileRouteHeightPx, setMobileRouteHeightPx] = useState(
    initialMobileRouteVisualState.heightPx,
  );
  const [mobileRouteControlsHidden, setMobileRouteControlsHidden] = useState(false);
  const mobileRouteVisual = useMotionValue(initialMobileRouteVisualState);
  const mobileRouteControlsBottom = useTransform(
    mobileRouteVisual,
    ({ liftPx }) => `calc(${liftPx + 14}px + env(safe-area-inset-bottom))`,
  );
  const mobileRouteControlsOpacity = useTransform(
    mobileRouteVisual,
    ({ mapControlsOpacity }) => mapControlsOpacity,
  );
  const updateMobileRouteVisual = useCallback(
    (visual: MobileRouteVisualState) => {
      mobileRouteVisual.set(visual);
      setMobileRouteHeightPx(visual.heightPx);
      setMobileRouteControlsHidden(visual.mapControlsOpacity === 0);
    },
    [mobileRouteVisual],
  );
  const [sunSheetOpen, setSunSheetOpen] = useState(false);
  const [mobileMapModeOpen, setMobileMapModeOpen] = useState(false);
  const [mobileHomeSnap, setMobileHomeSnap] = useState<MobileHomeSnap>('collapsed');
  const [mobileHomeHeightPx, setMobileHomeHeightPx] = useState(initialMobileHomeVisualState.heightPx);
  const [mobileHomeControlsHidden, setMobileHomeControlsHidden] = useState(false);
  const mobileHomeControlsHiddenRef = useRef(false);
  const mobileHomeVisual = useMotionValue(initialMobileHomeVisualState);
  const mobileHomeControlsTransform = useTransform(
    mobileHomeVisual,
    ({ liftPx }) => `translate3d(0, ${-liftPx}px, 0)`,
  );
  const mobileHomeControlsOpacity = useTransform(mobileHomeVisual, ({ mapControlsOpacity }) => mapControlsOpacity);
  const updateMobileHomeVisual = useCallback((visual: MobileHomeVisualState) => {
    mobileHomeVisual.set(visual);
    const hidden = visual.mapControlsOpacity === 0;
    if (mobileHomeControlsHiddenRef.current !== hidden) {
      mobileHomeControlsHiddenRef.current = hidden;
      setMobileHomeControlsHidden(hidden);
    }
  }, [mobileHomeVisual]);
  const [mobileAddOpen, setMobileAddOpen] = useState(false);
  const [incomingShare, setIncomingShare] = useState<NormalizedIncomingShare | null>(null);
  const [createPrefill, setCreatePrefill] = useState<MobileAddDraftPrefill | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialPage, setSettingsInitialPage] = useState<SettingsPage>('root');
  const [settingsInitialLegalDoc, setSettingsInitialLegalDoc] =
    useState<BuiltInLegalDocumentFile | null>(null);
  const [batchImportOpen, setBatchImportOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingHandled, setOnboardingHandled] = useState(() => readOnboardingStatus() !== null);
  const onboardingOriginalSnap = useRef<MobileHomeSnap | null>(null);
  const [settingsGlassOverlayActive, setSettingsGlassOverlayActive] = useState(false);
  const mobileSettingsOpen = isMobile && settingsOpen;
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackContext, setFeedbackContext] = useState<string | undefined>(undefined);
  const [keyGuideOpen, setKeyGuideOpen] = useState(false);
  const [locationShareCard, setLocationShareCard] = useState<LocationCardData | null>(null);
  const [routeExport, setRouteExport] = useState<
    { kind: 'live' } | { kind: 'saved'; data: RouteExportData | null } | null
  >(null);
  const routeExportRequest = useRef<AbortController | null>(null);
  const [droneHudActive, setDroneHudActive] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateRelease, setUpdateRelease] = useState<UpdateReleaseInfo | null>(null);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [updateDialogIsAuto, setUpdateDialogIsAuto] = useState(false);
  const [availableUpdateVersion, setAvailableUpdateVersion] = useState<string | null>(null);

  // Selected place detail & nearby
  const [placeDetail, setPlaceDetail] = useState<PlaceDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyPlace[]>([]);
  const [loadingNearby, setLoadingNearby] = useState(false);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // Pin picking, relocation & map overlays
  const [pickMode, setPickMode] = useState(false);
  const [relocatingPlace, setRelocatingPlace] = useState<PlaceDetail | null>(null);
  const [draftPin, setDraftPin] = useState<{ lng: number; lat: number } | null>(null);
  const [routeOverlay, setRouteOverlay] = useState<MapRouteOverlay | null>(null);
  const [pickedFormCoord, setPickedFormCoord] = useState<PlaceFormInitialCoord | null>(null);
  const [mapPickLabel, setMapPickLabel] = useState<string | null>(null);
  const mapPicker = useRef<{
    accept: (coordinate: CoordinateInput) => void;
    cancel?: () => void;
    haptic?: 'drop' | 'snap' | 'selection';
  } | null>(null);

  // Toasts & child back-stack handlers (CD-17)
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const mapRef = useRef<MapCameraHandle | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const lightboxBackHandlerRef = useRef<(() => boolean) | null>(null);
  const mapOverlayBackHandlerRef = useRef<(() => boolean) | null>(null);
  const routeBackHandlerRef = useRef<(() => boolean) | null>(null);
  const homeBackHandlerRef = useRef<(() => boolean) | null>(null);
  const mobileAddBackHandlerRef = useRef<(() => boolean) | null>(null);
  const batchImportBackHandlerRef = useRef<(() => boolean) | null>(null);

  useEffect(() => {
    if (!settingsOpen) {
      setSettingsGlassOverlayActive(false);
    }
  }, [settingsOpen]);

  // Full-screen sheets that cover the map and carry no glass of their own: the engine sleeps
  // while any of them is open, and wakes on close. When Settings hosts an active glass overlay
  // (nav-app dropdown or update confirm dialog), briefly wake the engine until it closes.
  const glassSleeping =
    !updateDialogOpen &&
    ((mobileSettingsOpen && !settingsGlassOverlayActive) ||
      mobileAddOpen ||
      (batchImportOpen && mapPickLabel === null) ||
      feedbackOpen ||
      keyGuideOpen ||
      locationShareCard !== null ||
      routeExport !== null);
  useLayoutEffect(() => {
    if (!glassSleeping) return;
    setGlassEnginePaused(true);
    return () => setGlassEnginePaused(false);
  }, [glassSleeping]);

  // The theme and the liquid-glass flag, on the document only: flipping the switch must not pay
  // for two native calls through the bridge (it is already animating a spring on the main thread).
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute(
      'data-glass-enabled',
      prefs.glassEnabled ? 'true' : 'false',
    );
  }, [theme, prefs.glassEnabled]);

  // Android native StatusBar icon tone: force light icons over dark theme and FPV dark backdrop (CD-23).
  useEffect(() => {
    if (!isNativeApp()) return;
    void StatusBar.setStyle({
      style: theme === 'yoru' || droneHudActive ? StatusBarStyle.Dark : StatusBarStyle.Light,
    }).catch(() => {});
    void StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
  }, [theme, droneHudActive]);

  const applyResolvedUserLocation = useCallback(
    (
      wgsLng: number,
      wgsLat: number,
      accuracy: number,
      options: { suppressPlacesFit?: boolean; skipCamera?: boolean } = {},
    ) => {
      const safeAccuracy = Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 25;
      const [gcjLng, gcjLat] = wgs84ToGcj02Display(wgsLng, wgsLat);
      userLocationSeqRef.current += 1;
      setUserWgsCoord({ lng: wgsLng, lat: wgsLat });
      setUserLocation({
        lng: gcjLng,
        lat: gcjLat,
        accuracy: safeAccuracy,
        seq: userLocationSeqRef.current,
        skipCamera: options.skipCamera,
      });
      if (options.suppressPlacesFit) {
        setAutoLocatePhase('resolved');
      }
    },
    [],
  );

  // Release initial places-fit suppression if the user disables autoLocateOnStart while pending.
  useEffect(() => {
    if (!prefs.autoLocateOnStart && autoLocatePhase === 'pending') {
      setAutoLocatePhase('skipped');
    }
  }, [prefs.autoLocateOnStart, autoLocatePhase]);

  // Silent geolocation on startup: holds initial fitPlaces BEFORE GPS resolves (up to 4s fallback),
  // and never hijacks the camera if the user already panned/zoomed the map or selected a place.
  useEffect(() => {
    if (
      authState !== 'authenticated' ||
      !prefs.autoLocateOnStart ||
      !onboardingHandled ||
      onboardingOpen ||
      autoLocatedOnStartRef.current
    ) {
      return;
    }
    autoLocatedOnStartRef.current = true;
    let cancelled = false;
    let timedOut = false;
    const fallbackTimer = window.setTimeout(() => {
      timedOut = true;
      setAutoLocatePhase((prev) => (prev === 'pending' ? 'skipped' : prev));
    }, 4000);

    getPreciseLocation()
      .then(({ coordinate, accuracy }) => {
        window.clearTimeout(fallbackTimer);
        if (cancelled) return;
        const userMovedAway =
          timedOut || userInteractedWithMapRef.current || backStateRef.current.surface.kind !== 'none';
        applyResolvedUserLocation(coordinate.lng, coordinate.lat, accuracy, {
          suppressPlacesFit: !userMovedAway,
          skipCamera: userMovedAway,
        });
        if (userMovedAway) {
          setAutoLocatePhase((prev) => (prev === 'pending' ? 'skipped' : prev));
        }
      })
      .catch(() => {
        window.clearTimeout(fallbackTimer);
        if (cancelled) return;
        // Silent fallback: allow initial places overview fit when GPS is unavailable or denied.
        setAutoLocatePhase((prev) => (prev === 'pending' ? 'skipped' : prev));
      });
    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
    };
  }, [authState, prefs.autoLocateOnStart, onboardingHandled, onboardingOpen, applyResolvedUserLocation]);

  // Toast helper
  const pushToast = useCallback(
    (
      text: string,
      options: {
        tone?: 'ok' | 'info' | 'error';
        durationMs?: number;
        actionLabel?: string;
        onAction?: () => void;
      } = {},
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const msg: ToastMessage = {
        id,
        text,
        tone: options.tone ?? 'ok',
        actionLabel: options.actionLabel,
        onAction: options.onAction,
      };
      setToasts((prev) => [...prev.slice(-2), msg]);
      const duration = options.durationMs ?? (options.actionLabel ? 8500 : 2800);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, duration);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => () => manualUpdateAbortRef.current?.abort(), []);

  useEffect(() => {
    if (authState !== 'authenticated' || !onboardingHandled || onboardingOpen) return;
    let active = true;
    let checking = false;
    const check = async () => {
      if (checking || document.visibilityState === 'hidden' || navigator.onLine === false) return;
      checking = true;
      let count = 0;
      try {
        count = await syncDrafts();
      } catch (error) {
        if (error instanceof DraftRelayError) {
          count = error.receivedCount;
          if (active && error.status === 401) pushToast('私人中转配对已失效，请在导入清单中重新连接');
        }
      } finally {
        checking = false;
      }
      if (active && count) {
        pushToast(`已收到 ${count} 个待确认地点`, {
          tone: 'ok', actionLabel: '查看', onAction: () => setBatchImportOpen(true),
        });
      }
    };
    void check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [authState, onboardingHandled, onboardingOpen, pushToast]);

  // Silent startup update check (1.8s after entering main map, never colliding with onboarding)
  useEffect(() => {
    if (
      authState !== 'authenticated' ||
      !prefs.autoCheckUpdates ||
      !onboardingHandled ||
      onboardingOpen ||
      autoUpdateCheckedRef.current
    ) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      autoUpdateCheckedRef.current = true;
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (cancelled || autoUpdateCheckedRef.current) return;
      autoUpdateCheckedRef.current = true;
      void checkForAppUpdate({ mode: 'auto', signal: controller.signal })
        .then((result) => {
          if (cancelled || result.status !== 'update-available' || !result.release) return;
          setAvailableUpdateVersion(result.release.version);
          if (shouldShowAutoUpdatePrompt(result.release)) {
            setUpdateRelease(result.release);
            setUpdateDialogIsAuto(true);
            setUpdateDialogOpen(true);
          }
        })
        .catch(() => {
          // Silent failure during startup check so offline/slow network never shows red errors.
        });
    }, AUTO_UPDATE_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [authState, prefs.autoCheckUpdates, onboardingHandled, onboardingOpen]);

  const handleManualCheckUpdate = useCallback(() => {
    if (checkingUpdate) return;
    autoUpdateCheckedRef.current = true;
    manualUpdateAbortRef.current?.abort();
    const controller = new AbortController();
    manualUpdateAbortRef.current = controller;
    setCheckingUpdate(true);
    void checkForAppUpdate({ mode: 'manual', signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.status === 'update-available' && result.release) {
          setAvailableUpdateVersion(result.release.version);
          setUpdateRelease(result.release);
          setUpdateDialogIsAuto(false);
          setUpdateDialogOpen(true);
        } else if (result.status === 'up-to-date') {
          setAvailableUpdateVersion(null);
          pushToast(result.message ?? '当前已是最新版本', { tone: 'ok' });
        } else {
          pushToast(result.message ?? '检查更新失败，请稍后重试', { tone: 'error' });
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        pushToast('检查更新失败，请检查网络后重试', { tone: 'error' });
      })
      .finally(() => {
        if (manualUpdateAbortRef.current === controller) {
          manualUpdateAbortRef.current = null;
          setCheckingUpdate(false);
        }
      });
  }, [checkingUpdate, pushToast]);

  useIncomingShare({
    enabled: authState === 'authenticated',
    onShare: (share) => {
      setSettingsOpen(false);
      setSunSheetOpen(false);
      setFilterOpen(false);
      if (isMobile) {
        setIncomingShare(share);
        setMobileAddOpen(true);
        return;
      }
      const prefill = buildDraftPrefillFromIncomingShare(share);
      setRelocatingPlace(null);
      setPickedFormCoord(null);
      if (prefill.amapDisplay) {
        setDraftPin(prefill.amapDisplay);
        mapRef.current?.flyTo(prefill.amapDisplay.lng, prefill.amapDisplay.lat, 15.5);
      } else {
        setDraftPin(null);
      }
      setCreatePrefill(prefill);
      setSurface({ kind: 'create' });
    },
    onError: (err) => pushToast(err.message, { tone: 'error' }),
  });

  const pushLocationFeedbackToast = useCallback(
    (msg: string, tone: 'info' | 'error' = 'info', openSettings = false) => {
      if (tone === 'error' && openSettings && isNativeApp()) {
        pushToast(msg, {
          tone: 'error',
          durationMs: 6500,
          actionLabel: '去设置',
          onAction: () => {
            void openAppSettings();
          },
        });
        return;
      }
      pushToast(msg, { tone: tone === 'error' ? 'error' : 'info' });
    },
    [pushToast],
  );

  const closeRouteExport = useCallback(() => {
    routeExportRequest.current?.abort();
    routeExportRequest.current = null;
    setRouteExport(null);
  }, []);

  const openLiveRouteExport = useCallback(() => {
    routeExportRequest.current?.abort();
    routeExportRequest.current = null;
    setRouteExport({ kind: 'live' });
  }, []);

  useEffect(() => () => routeExportRequest.current?.abort(), []);

  // Unauthorized listener
  useEffect(() => {
    setUnauthorizedListener(() => {
      setAuthState('unauthenticated');
      setSurface({ kind: 'none' });
      setPlaceDetail(null);
      setRouteOverlay(null);
      setSettingsOpen(false);
      setFilterOpen(false);
      setMobileAddOpen(false);
      setBatchImportOpen(false);
      setFeedbackOpen(false);
      setKeyGuideOpen(false);
      setLocationShareCard(null);
      closeRouteExport();
      mapPicker.current = null;
      setMapPickLabel(null);
    });
    return () => setUnauthorizedListener(null);
  }, [closeRouteExport]);

  // Boot session check (in local-first web demo, silently probes server map-config for Amap proxy)
  useEffect(() => {
    api
      .getSession()
      .then((res) => {
        setAuthState(res.authenticated ? 'authenticated' : 'unauthenticated');
        if (isLocalFirstMode()) {
          void api.getMapConfig().then(setMapConfig).catch(() => {});
        }
      })
      .catch(() => {
        setAuthState(isLocalFirstMode() ? 'authenticated' : 'unauthenticated');
      });
  }, []);

  // Debounce private collection search
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchText), 220);
    return () => window.clearTimeout(t);
  }, [searchText]);

  const fetchAllPlaces = useCallback(async (): Promise<PlaceSummary[] | null> => {
    try {
      const res = await api.listPlaces({});
      setAllPlaces(res.items);
      setAllPlacesLoaded(true);
      return res.items;
    } catch {
      return null;
    }
  }, []);

  const fetchPlaces = useCallback(
    async (
      qVal = debouncedSearch,
      filtersVal = activeFilters,
      options: { syncAll?: boolean } = {},
    ): Promise<PlaceSummary[] | null> => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;
      setLoadingPlaces(true);
      const isUnfiltered = qVal.trim().length === 0 && countActiveFilters(filtersVal) === 0;
      try {
        const res = await api.listPlaces({ ...filtersVal, q: qVal }, controller.signal);
        if (controller.signal.aborted) return null;
        setFilteredPlaces(res.items);
        if (isUnfiltered) {
          setAllPlaces(res.items);
          setAllPlacesLoaded(true);
        } else if (options.syncAll) {
          void fetchAllPlaces();
        }
        return res.items;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return null;
        pushToast(getFriendlyErrorMessage(err, '加载地点列表失败'), { tone: 'error' });
        return null;
      } finally {
        if (!controller.signal.aborted) setLoadingPlaces(false);
      }
    },
    [debouncedSearch, activeFilters, fetchAllPlaces, pushToast],
  );

  const refreshMetadata = useCallback(async () => {
    try {
      const [cfg, flt, bsk, library, routes, allRes] = await Promise.all([
        api.getMapConfig(),
        api.getPlaceFilters(),
        api.getBasket(),
        api.listCollections(),
        api.listSavedRoutes().catch(() => [] as SavedRoute[]),
        api.listPlaces({}).catch(() => null),
      ]);
      setMapConfig(cfg);
      setFilterOptions(flt);
      setBasket(bsk);
      setCollections(library);
      setSavedRoutes(routes);
      if (allRes) {
        setAllPlaces(allRes.items);
        setAllPlacesLoaded(true);
      }
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err, '初始化地图配置失败'), { tone: 'error' });
    }
  }, [pushToast]);

  // Load initial data after authentication
  useEffect(() => {
    if (authState !== 'authenticated') return;
    void refreshMetadata();
  }, [authState, refreshMetadata]);

  // Tell the user once when an upgraded library still held positions outside the WGS-84 range.
  // Those rows stay in the database untouched but are kept off the map, so nothing crashes.
  useEffect(() => {
    if (authState !== 'authenticated') return;
    let cancelled = false;
    void getCoordinateQuarantineReport()
      .then(({ count, notified }) => {
        if (cancelled || count <= 0 || notified) return;
        pushToast(`已隔离 ${count} 个坐标异常的旧地点，未显示在地图上；原始数据仍保留在本机`, {
          tone: 'info',
        });
        void markCoordinateQuarantineNotified();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authState, pushToast]);

  // Refetch places whenever search or filters change
  useEffect(() => {
    if (authState !== 'authenticated') return;
    void fetchPlaces(debouncedSearch, activeFilters);
  }, [authState, debouncedSearch, activeFilters, fetchPlaces]);

  // Seed realistic multi-timeframe recent views (today / this week / earlier) in local demo mode
  useEffect(() => {
    if (authState !== 'authenticated' || !isLocalFirstMode() || allPlaces.length === 0) return;
    setRecentPlaces(seedDemoRecentPlacesIfNeeded(allPlaces));
  }, [authState, allPlaces]);

  // Load detail & nearby for selected place
  const loadPlaceDetail = useCallback(
    async (placeId: string) => {
      detailAbortRef.current?.abort();
      const controller = new AbortController();
      detailAbortRef.current = controller;
      setLoadingDetail(true);
      setLoadingNearby(true);
      setUploadFeedback(null);

      try {
        const detail = await api.getPlace(placeId, controller.signal);
        if (controller.signal.aborted) return;
        setPlaceDetail(detail);
        setLoadingDetail(false);
        setRecentPlaces(
          recordRecentPlace({
            id: detail.id,
            name: detail.name,
            category: detail.category,
            status: detail.status,
            address: detail.address,
            city: detail.city,
            district: detail.district,
          }),
        );

        const nb = await api.getNearbyPlaces(
          placeId,
          { radiusMeters: 5000, limit: 10 },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setNearbyPlaces(nb.items);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        pushToast(getFriendlyErrorMessage(err, '载入地点详情失败'), { tone: 'error' });
      } finally {
        if (!controller.signal.aborted) {
          setLoadingDetail(false);
          setLoadingNearby(false);
        }
      }
    },
    [pushToast],
  );

  const openPlaceDetail = useCallback(
    (placeId: string, options: { fly?: boolean } = { fly: true }) => {
      setPickMode(false);
      setRelocatingPlace(null);
      setDraftPin(null);
      setFilterOpen(false);
      setSurface({ kind: 'detail', placeId });
      setMobileSnap('half');
      void loadPlaceDetail(placeId);

      if (options.fly !== false) {
        const target =
          allPlaces.find((p) => p.id === placeId) ??
          filteredPlaces.find((p) => p.id === placeId) ??
          basket.items.find((p) => p.id === placeId) ??
          nearbyPlaces.find((p) => p.id === placeId);
        if (target) {
          setRecentPlaces(
            recordRecentPlace({
              id: target.id,
              name: target.name,
              category: target.category,
              status: target.status,
              address: target.address,
            }),
          );
          mapRef.current?.flyTo(target.amapCoordinate.lng, target.amapCoordinate.lat);
        }
      }
    },
    [loadPlaceDetail, allPlaces, filteredPlaces, basket.items, nearbyPlaces],
  );

  const resolveMyLocationSnapshot = useCallback(async (): Promise<LocationCardData> => {
    let wgsLng: number;
    let wgsLat: number;
    let accuracyMeters: number | null = null;

    try {
      const loc = await getPreciseLocation();
      wgsLng = loc.coordinate.lng;
      wgsLat = loc.coordinate.lat;
      accuracyMeters = Number.isFinite(loc.accuracy) ? loc.accuracy : null;
      applyResolvedUserLocation(wgsLng, wgsLat, loc.accuracy);
    } catch (err) {
      if (userWgsCoord) {
        wgsLng = userWgsCoord.lng;
        wgsLat = userWgsCoord.lat;
      } else {
        throw err;
      }
    }

    const [gcjLng, gcjLat] = wgs84ToGcj02Display(wgsLng, wgsLat);
    mapRef.current?.flyTo(gcjLng, gcjLat, 16);

    const capturedAt = new Date();
    let place = describeLocationCardPlace();
    const revController = new AbortController();
    const revTimer = window.setTimeout(() => revController.abort(), 5000);
    try {
      const geo = await api.reverseGeocode(
        { lng: wgsLng, lat: wgsLat, coordinateSystem: 'WGS84' },
        revController.signal,
      );
      place = describeLocationCardPlace(geo);
    } catch {
      // Keep a time-stamped location card available when address lookup fails.
    } finally {
      window.clearTimeout(revTimer);
    }

    const amapUrl = amapMarkerUrl(place.title, {
      lng: gcjLng,
      lat: gcjLat,
      coordinateSystem: 'GCJ02',
    });

    return {
      ...place,
      gcj02: { lng: gcjLng, lat: gcjLat },
      wgs84: { lng: wgsLng, lat: wgsLat },
      accuracyMeters,
      capturedAt,
      amapUrl,
    };
  }, [userWgsCoord, applyResolvedUserLocation]);

  const handleShareMyLocationImage = useCallback(async () => {
    try {
      const snapshot = await resolveMyLocationSnapshot();
      setLocationShareCard(snapshot);
    } catch (err) {
      pushLocationFeedbackToast(
        getFriendlyErrorMessage(err, '获取当前位置失败'),
        'error',
        isLocationSettingsError(err),
      );
    }
  }, [resolveMyLocationSnapshot, pushLocationFeedbackToast]);

  const handleCopyMyLocationName = useCallback(async (): Promise<boolean> => {
    try {
      const snapshot = await resolveMyLocationSnapshot();
      const copyLabel =
        snapshot.address ||
        snapshot.region ||
        `当前位置 (${snapshot.gcj02.lat.toFixed(6)}, ${snapshot.gcj02.lng.toFixed(6)})`;
      const copied = await copyTextToClipboard(copyLabel);
      if (copied) {
        glassHaptics.confirm();
        pushToast(`已复制地点名称「${copyLabel}」`, { tone: 'ok' });
        return true;
      }
      glassHaptics.reject();
      pushToast('复制失败，当前环境限制写入剪贴板', { tone: 'error' });
      return false;
    } catch (err) {
      glassHaptics.reject();
      pushLocationFeedbackToast(
        getFriendlyErrorMessage(err, '获取当前位置失败'),
        'error',
        isLocationSettingsError(err),
      );
      return false;
    }
  }, [resolveMyLocationSnapshot, pushToast, pushLocationFeedbackToast]);

  const handleMarkMyLocation = useCallback(async () => {
    try {
      const { coordinate, accuracy } = await getPreciseLocation();
      applyResolvedUserLocation(coordinate.lng, coordinate.lat, accuracy);
      const [gcjLng, gcjLat] = wgs84ToGcj02Display(coordinate.lng, coordinate.lat);
      setDraftPin({ lng: gcjLng, lat: gcjLat });
      setPickedFormCoord({
        coordinate,
        amapDisplay: { lng: gcjLng, lat: gcjLat },
        triggerReverseGeocode: true,
      });
      setCreatePrefill(null);
      setMobileAddOpen(false);
      setFilterOpen(false);
      setSurface({ kind: 'create' });
      mapRef.current?.flyTo(gcjLng, gcjLat, 16);
      glassHaptics.snap();
      pushToast('已标记当前位置，可补充地点信息后保存', { tone: 'ok' });
    } catch (err) {
      glassHaptics.reject();
      pushLocationFeedbackToast(
        getFriendlyErrorMessage(err, '定位失败，可直接点「地图选点」落针'),
        'error',
        isLocationSettingsError(err),
      );
    }
  }, [pushToast, pushLocationFeedbackToast, applyResolvedUserLocation]);

  const handleSharePlaceSummary = useCallback(
    async (placeId: string, fallbackName: string) => {
      try {
        const target =
          allPlaces.find((p) => p.id === placeId) ??
          filteredPlaces.find((p) => p.id === placeId) ??
          basket.items.find((p) => p.id === placeId) ??
          (await api.getPlace(placeId));
        const res = await sharePlace(target);
        if (res) {
          glassHaptics.confirm();
          pushToast(res, { tone: 'ok' });
        }
      } catch (err) {
        glassHaptics.reject();
        pushToast(getFriendlyErrorMessage(err, `分享「${fallbackName}」失败`), { tone: 'error' });
      }
    },
    [allPlaces, filteredPlaces, basket.items, pushToast],
  );

  const handleDeleteSavedRoute = useCallback(
    async (routeId: string, title: string) => {
      try {
        await api.deleteSavedRoute(routeId);
        setSavedRoutes((current) => current.filter((route) => route.id !== routeId));
        glassHaptics.confirm();
        pushToast(`已删除路线「${title}」`, { tone: 'info' });
      } catch (err) {
        glassHaptics.reject();
        pushToast(getFriendlyErrorMessage(err, `删除路线「${title}」失败`), { tone: 'error' });
      }
    },
    [pushToast],
  );

  const handleShareSavedRoute = useCallback(
    async (routeId: string, title: string) => {
      routeExportRequest.current?.abort();
      const request = new AbortController();
      routeExportRequest.current = request;
      setRouteExport({ kind: 'saved', data: null });
      try {
        const detail = await api.getSavedRoute(routeId, request.signal);
        if (request.signal.aborted) return;
        const data = buildRouteExportData(routeExportSourceFromDetail(detail));
        if (!canExportRoute(data)) {
          setRouteExport(null);
          pushToast('这条路线里还没有可分享的有效地点', { tone: 'info' });
          return;
        }
        setRouteExport({ kind: 'saved', data });

        const plan = await api.planRoute(detail.draft, request.signal).catch(() => null);
        if (plan && !request.signal.aborted) {
          const estimated = buildRouteExportData(routeExportSourceFromDetail(detail, plan));
          if (estimated.summary) setRouteExport({ kind: 'saved', data: estimated });
        }
      } catch (err) {
        if (request.signal.aborted) return;
        setRouteExport(null);
        pushToast(getFriendlyErrorMessage(err, `分享路线「${title}」失败`), { tone: 'error' });
      } finally {
        if (routeExportRequest.current === request) routeExportRequest.current = null;
      }
    },
    [pushToast],
  );

  const selectedPlaceId =
    surface.kind === 'detail'
      ? surface.placeId
      : surface.kind === 'edit'
        ? surface.place.id
        : null;

  const basketIds = useMemo(() => new Set(basket.items.map((i) => i.id)), [basket.items]);

  const focusCoordinate = useCallback((lng: number, lat: number) => {
    mapRef.current?.flyTo(lng, lat);
  }, []);

  const fitCoordinates = useCallback((coords: Array<{ lng: number; lat: number }>) => {
    mapRef.current?.fitCoordinates(coords);
  }, []);

  const distanceOverlay = useMemo<MapDistanceOverlay | null>(() => {
    if (!activeFilters.radiusMeters || !activeFilters.distanceCenter) return null;
    const { lng, lat, coordinateSystem } = activeFilters.distanceCenter;
    const [displayLng, displayLat] =
      coordinateSystem === 'WGS84' ? wgs84ToGcj02Display(lng, lat) : [lng, lat];
    return {
      lng: displayLng,
      lat: displayLat,
      radiusMeters: activeFilters.radiusMeters,
    };
  }, [activeFilters.radiusMeters, activeFilters.distanceCenter]);

  const activeFilterCount = countActiveFilters(activeFilters);

  // Toggle basket item
  const handleToggleBasket = async (placeId: string) => {
    const exists = basketIds.has(placeId);
    try {
      const next = exists
        ? await api.removeFromBasket(placeId)
        : await api.addToBasket(placeId);
      setBasket(next);
      if (exists) glassHaptics.selection();
      else glassHaptics.snap();
      pushToast(exists ? '已移出待规划' : '已加入待规划', { tone: 'ok' });
    } catch (err) {
      glassHaptics.reject();
      pushToast(getFriendlyErrorMessage(err, '更新待规划失败'), { tone: 'error' });
    }
  };

  const handlePlanFromCollection = async (collection: PlaceCollection) => {
    try {
      const { items } = await api.listPlaces({});
      const byId = new Map(items.map((item) => [item.id, item]));
      const matched = (collection.placeIds ?? [])
        .map((id) => byId.get(id))
        .filter((item): item is PlaceSummary => Boolean(item));
      if (matched.length === 0) {
        glassHaptics.reject();
        pushToast('该合集里还没有可规划的地点', { tone: 'info' });
        return;
      }
      const stops = matched.slice(0, ROUTE_STOP_LIMIT).map(placeRouteLocation);
      glassHaptics.snap();
      setFilterOpen(false);
      setMobileRouteSnap('half');
      setSurface({
        kind: 'routes',
        initialView: 'edit',
        initialStops: stops,
        initialName: collection.name,
      });
      if (matched.length > ROUTE_STOP_LIMIT) {
        pushToast(`已载入合集前 ${ROUTE_STOP_LIMIT} 个地点开始规划`, { tone: 'info' });
      }
    } catch (failure) {
      glassHaptics.reject();
      pushToast(getFriendlyErrorMessage(failure, '无法读取合集地点'), { tone: 'error' });
    }
  };

  // Quick patch from detail panel (status / access / tags)
  const handleQuickPatch = async (
    placeId: string,
    patch: {
      status?: PlaceStatus;
      accessStatus?: AccessStatus;
      accessInfoDate?: string | null;
      tags?: string[];
    },
  ) => {
    try {
      const updated = await api.updatePlace(placeId, patch);
      setPlaceDetail(updated);
      await Promise.all([
        fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
        api.getPlaceFilters().then(setFilterOptions),
        api.getBasket().then(setBasket),
      ]);
      glassHaptics.confirm();
      pushToast(`已保存 · ${formatNowHHMM()}`, { tone: 'ok' });
    } catch (err) {
      glassHaptics.reject();
      pushToast(getFriendlyErrorMessage(err, '更新失败'), { tone: 'error' });
    }
  };

  // Upload images directly from detail panel
  const handleDetailUploadImages = async (placeId: string, files: File[]) => {
    if (uploadingImages) return;
    setUploadingImages(true);
    setUploadFeedback('正在压缩上传…');
    let okCount = 0;
    let lastError: string | null = null;

    for (const file of files) {
      try {
        await api.uploadPlaceImage(placeId, file);
        okCount += 1;
      } catch (err) {
        lastError = getFriendlyErrorMessage(err, '图片上传失败');
      }
    }

    try {
      const refreshed = await api.getPlace(placeId);
      setPlaceDetail(refreshed);
      await Promise.all([
        fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
        api.getBasket().then(setBasket),
      ]);
    } catch {
      // ignore refresh error
    }

    setUploadingImages(false);
    if (lastError && okCount === 0) {
      setUploadFeedback(lastError);
      pushToast(lastError, { tone: 'error' });
    } else if (lastError) {
      setUploadFeedback(`成功 ${okCount} 张，部分失败：${lastError}`);
      pushToast(`已上传 ${okCount} 张，部分失败：${lastError}`, { tone: 'error' });
    } else {
      setUploadFeedback(`已上传 ${okCount} 张`);
      pushToast(`已上传 ${okCount} 张参考图`, { tone: 'ok' });
    }
  };

  // Delete image from detail or lightbox
  const handleDeleteImage = async (placeId: string, imageId: string) => {
    try {
      await api.deletePlaceImage(placeId, imageId);
      const refreshed = await api.getPlace(placeId);
      setPlaceDetail(refreshed);
      if (refreshed.images.length === 0) {
        setLightboxIndex(null);
      } else if (lightboxIndex !== null && lightboxIndex >= refreshed.images.length) {
        setLightboxIndex(refreshed.images.length - 1);
      }
      await Promise.all([
        fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
        api.getBasket().then(setBasket),
      ]);
      glassHaptics.confirm();
      pushToast('已删除参考图，封面已同步更新', { tone: 'ok' });
    } catch (err) {
      glassHaptics.reject();
      pushToast(getFriendlyErrorMessage(err, '删除图片失败'), { tone: 'error' });
    }
  };

  // Soft delete place + short-lived Undo toast
  const handleDeletePlace = async (place: PlaceDetail) => {
    try {
      await api.deletePlace(place.id);
      setSurface({ kind: 'none' });
      setPlaceDetail(null);
      setPickMode(false);
      setDraftPin(null);
      setPickedFormCoord(null);
      await Promise.all([
        fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
        api.getPlaceFilters().then(setFilterOptions),
        api.getBasket().then(setBasket),
      ]);
      glassHaptics.confirm();
      pushToast(`已删除「${place.name}」`, {
        tone: 'info',
        durationMs: 9000,
        actionLabel: '撤销',
        onAction: () => {
          void (async () => {
            try {
              const restored = await api.restorePlace(place.id);
              await Promise.all([
                fetchPlaces(),
                api.getPlaceFilters().then(setFilterOptions),
                api.getBasket().then(setBasket),
              ]);
              setPlaceDetail(restored);
              setSurface({ kind: 'detail', placeId: restored.id });
              mapRef.current?.flyTo(restored.amapCoordinate.lng, restored.amapCoordinate.lat);
              glassHaptics.confirm();
              pushToast(`已撤销删除「${restored.name}」`, { tone: 'ok' });
            } catch (restoreErr) {
              glassHaptics.reject();
              pushToast(getFriendlyErrorMessage(restoreErr, '撤销删除失败'), { tone: 'error' });
            }
          })();
        },
      });
    } catch (err) {
      glassHaptics.reject();
      pushToast(getFriendlyErrorMessage(err, '删除地点失败'), { tone: 'error' });
    }
  };

  // Soft delete one or multiple places (sequential to avoid IndexedDB singleton state race) + Undo toast
  const handleDeletePlaces = useCallback(
    async (targets: Array<{ id: string; name: string }>) => {
      if (targets.length === 0) return;
      const prevPinnedIds = loadPinnedPlaceIds();
      const deleted: Array<{ id: string; name: string }> = [];
      let firstError: unknown = null;

      for (const target of targets) {
        try {
          await api.deletePlace(target.id);
          deleted.push(target);
        } catch (err) {
          if (!firstError) firstError = err;
        }
      }

      if (deleted.length === 0) {
        glassHaptics.reject();
        pushToast(getFriendlyErrorMessage(firstError, '删除地点失败'), { tone: 'error' });
        return;
      }

      const deletedIdSet = new Set(deleted.map((item) => item.id));
      const removedPinnedIds = prevPinnedIds.filter((id) => deletedIdSet.has(id));
      if (removedPinnedIds.length > 0) {
        removePinnedPlaceIds(removedPinnedIds);
      }

      if (placeDetail && deletedIdSet.has(placeDetail.id)) {
        setPlaceDetail(null);
        setSurface((prev) =>
          prev.kind === 'detail' && deletedIdSet.has(prev.placeId) ? { kind: 'none' } : prev,
        );
      }

      await Promise.all([
        fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
        api.getPlaceFilters().then(setFilterOptions),
        api.getBasket().then(setBasket),
      ]);
      glassHaptics.confirm();

      const label =
        deleted.length === 1
          ? `已删除「${deleted[0].name}」`
          : firstError
            ? `已删除 ${deleted.length} 个地点（部分失败）`
            : `已删除 ${deleted.length} 个地点`;

      pushToast(label, {
        tone: firstError ? 'error' : 'info',
        durationMs: 9000,
        actionLabel: '撤销',
        onAction: () => {
          void (async () => {
            try {
              for (const item of deleted) {
                await api.restorePlace(item.id);
              }
              if (removedPinnedIds.length > 0) {
                const currentPinned = loadPinnedPlaceIds();
                const merged = prevPinnedIds.filter(
                  (id) => deletedIdSet.has(id) || currentPinned.includes(id),
                );
                for (const id of currentPinned) {
                  if (!merged.includes(id)) merged.push(id);
                }
                savePinnedPlaceIds(merged);
              }
              await Promise.all([
                fetchPlaces(),
                api.getPlaceFilters().then(setFilterOptions),
                api.getBasket().then(setBasket),
              ]);
              glassHaptics.confirm();
              pushToast(
                deleted.length === 1
                  ? `已撤销删除「${deleted[0].name}」`
                  : `已恢复 ${deleted.length} 个地点`,
                { tone: 'ok' },
              );
            } catch (restoreErr) {
              glassHaptics.reject();
              pushToast(getFriendlyErrorMessage(restoreErr, '撤销删除失败'), { tone: 'error' });
            }
          })();
        },
      });
    },
    [fetchPlaces, placeDetail, pushToast],
  );

  // Handle clicking / long-pressing map to pick a coordinate
  const handleMapPick = useCallback(
    async (coord: CoordinateInput) => {
      const displayPair =
        coord.coordinateSystem === 'WGS84'
          ? wgs84ToGcj02Display(coord.lng, coord.lat)
          : ([coord.lng, coord.lat] as [number, number]);

      // Case 1: Quick relocating an existing place from detail panel
      if (relocatingPlace) {
        setPickMode(false);
        setDraftPin(null);
        glassHaptics.drop();
        try {
          const updated = await api.updatePlace(relocatingPlace.id, { coordinate: coord });
          setPlaceDetail(updated);
          setSurface({ kind: 'detail', placeId: updated.id });
          await Promise.all([
        fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
        api.getBasket().then(setBasket),
      ]);
          mapRef.current?.flyTo(updated.amapCoordinate.lng, updated.amapCoordinate.lat);
          glassHaptics.confirm();
          pushToast(`已更新「${updated.name}」的位置`, { tone: 'ok' });
        } catch (err) {
          glassHaptics.reject();
          pushToast(getFriendlyErrorMessage(err, '更新坐标失败'), { tone: 'error' });
        } finally {
          setRelocatingPlace(null);
        }
        return;
      }

      // Case 2: Picking coordinate for Create / Edit form (or long-press anywhere)
      glassHaptics.drop();
      setDraftPin({ lng: displayPair[0], lat: displayPair[1] });
      setPickedFormCoord({
        coordinate: coord,
        amapDisplay: { lng: displayPair[0], lat: displayPair[1] },
        triggerReverseGeocode: true,
      });
      setPickMode(false);

      if (surface.kind !== 'create' && surface.kind !== 'edit') {
        setFilterOpen(false);
        setSurface({ kind: 'create' });
      }
    },
    [relocatingPlace, surface.kind, fetchPlaces, pushToast],
  );

  // Saved callback from create/edit form
  const handleFormSaved = async (
    saved: PlaceDetail,
    options: { imageSummary?: string; isNew: boolean },
  ) => {
    setDraftPin(null);
    setPickedFormCoord(null);
    setCreatePrefill(null);
    setPickMode(false);
    setPlaceDetail(saved);
    await Promise.all([
      fetchPlaces(),
      api.getPlaceFilters().then(setFilterOptions),
      api.getBasket().then(setBasket),
    ]);
    mapRef.current?.flyTo(saved.amapCoordinate.lng, saved.amapCoordinate.lat, 15);
    if (!options.imageSummary || !options.imageSummary.includes('失败')) {
      setSurface({ kind: 'detail', placeId: saved.id });
      setMobileSnap('half');
      void loadPlaceDetail(saved.id);
    }
    pushToast(
      options.imageSummary ||
        (options.isNew ? `已保存「${saved.name}」` : `已更新「${saved.name}」`),
      { tone: options.imageSummary?.includes('失败') ? 'error' : 'ok' },
    );
  };

  const syncSavedRouteFromDetail = useCallback((detail: RouteDetail) => {
    const summary: SavedRoute = {
      id: detail.id,
      name: detail.name,
      draft: detail.draft,
      completedStopIds: detail.completedStopIds,
      createdAt: detail.createdAt,
      updatedAt: detail.updatedAt,
    };
    setSavedRoutes((current) => {
      const exists = current.some((item) => item.id === summary.id);
      if (exists) {
        return current.map((item) => (item.id === summary.id ? summary : item));
      }
      return [summary, ...current];
    });
  }, []);

  const browseCollection = useCallback(
    (collectionId: string) => {
      const target = collections.find((c) => c.id === collectionId);
      setSearchText('');
      setDebouncedSearch('');
      const nextFilters: ActiveFilters = { ...EMPTY_FILTERS, collectionId };
      setActiveFilters(nextFilters);
      setSurface({ kind: 'none' });
      setPlaceDetail(null);
      if (target) pushToast(`已筛选合集「${target.name}」`, { tone: 'info' });
      void fetchPlaces('', nextFilters).then((list) => {
        if (list && list.length > 0) mapRef.current?.fitPlaces(list);
      });
    },
    [collections, fetchPlaces, pushToast],
  );

  // Unified Android hardware back-stack manager (CD-17)
  const cancelActiveMapPick = useCallback(() => {
    const onCancel = mapPicker.current?.cancel;
    mapPicker.current = null;
    setMapPickLabel(null);
    onCancel?.();
    setPickMode(false);
    setRelocatingPlace(null);
  }, []);

  const closeRoutePanel = useCallback(() => {
    mapPicker.current = null;
    setMapPickLabel(null);
    closeRouteExport();
    setRouteOverlay(null);
    void api.listSavedRoutes().then(setSavedRoutes).catch(() => {});
    setSurface(isMobile ? { kind: 'none' } : { kind: 'basket' });
  }, [closeRouteExport, isMobile]);

  const finishOnboarding = useCallback((status: OnboardingStatus) => {
    writeOnboardingStatus(status);
    setOnboardingHandled(true);
    setOnboardingOpen(false);
    if (onboardingOriginalSnap.current !== null) {
      setMobileHomeSnap(onboardingOriginalSnap.current);
      onboardingOriginalSnap.current = null;
    }
  }, []);

  const backStateRef = useRef({
    updateDialogOpen,
    onboardingOpen,
    lightboxIndex,
    keyGuideOpen,
    locationShareOpen: locationShareCard !== null,
    routeExportOpen: routeExport !== null,
    feedbackOpen,
    settingsOpen,
    batchImportOpen,
    mobileAddOpen,
    filterOpen,
    droneHudActive,
    pickingActive: mapPickLabel !== null || pickMode,
    surface,
    mobileHomeSnap,
    closeRoutePanel,
    cancelActiveMapPick,
  });
  backStateRef.current = {
    updateDialogOpen,
    onboardingOpen,
    lightboxIndex,
    keyGuideOpen,
    locationShareOpen: locationShareCard !== null,
    routeExportOpen: routeExport !== null,
    feedbackOpen,
    settingsOpen,
    batchImportOpen,
    mobileAddOpen,
    filterOpen,
    droneHudActive,
    pickingActive: mapPickLabel !== null || pickMode,
    surface,
    mobileHomeSnap,
    closeRoutePanel,
    cancelActiveMapPick,
  };

  const requestOnboardingSnap = useCallback((snap: MobileHomeSnap) => {
    const currentSnap = backStateRef.current.mobileHomeSnap;
    if (currentSnap === snap) return;
    onboardingOriginalSnap.current ??= currentSnap;
    setMobileHomeSnap(snap);
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return;
    const handlePromise = CapApp.addListener('backButton', () => {
      const s = backStateRef.current;
      if (s.updateDialogOpen) {
        if (!updateDialogBackHandlerRef.current?.()) {
          setUpdateDialogOpen(false);
        }
        return;
      }
      if (s.onboardingOpen) {
        finishOnboarding('skipped');
        return;
      }
      if (s.lightboxIndex !== null) {
        if (!lightboxBackHandlerRef.current?.()) {
          setLightboxIndex(null);
        }
        return;
      }
      if (s.keyGuideOpen) {
        setKeyGuideOpen(false);
        return;
      }
      if (s.routeExportOpen) {
        closeRouteExport();
        return;
      }
      if (s.locationShareOpen) {
        setLocationShareCard(null);
        return;
      }
      if (s.feedbackOpen) {
        setFeedbackOpen(false);
        return;
      }
      if (s.settingsOpen) {
        const settingsSubBack = document.querySelector<HTMLButtonElement>(
          '.settings-modal .settings-back-btn',
        );
        if (settingsSubBack) {
          settingsSubBack.click();
        } else {
          setSettingsOpen(false);
        }
        return;
      }
      if (s.batchImportOpen) {
        if (s.pickingActive) {
          s.cancelActiveMapPick();
          return;
        }
        if (!batchImportBackHandlerRef.current?.()) {
          setBatchImportOpen(false);
        }
        return;
      }
      if (s.mobileAddOpen) {
        if (!mobileAddBackHandlerRef.current?.()) {
          setMobileAddOpen(false);
        }
        return;
      }
      if (s.filterOpen) {
        setFilterOpen(false);
        return;
      }
      if (mapOverlayBackHandlerRef.current?.()) {
        return;
      }
      if (s.droneHudActive) {
        setDroneHudActive(false);
        return;
      }
      if (s.pickingActive) {
        s.cancelActiveMapPick();
        return;
      }
      if (s.surface.kind === 'routes') {
        if (!routeBackHandlerRef.current?.()) {
          s.closeRoutePanel();
        }
        return;
      }
      if (s.surface.kind === 'edit') {
        setPickMode(false);
        setDraftPin(null);
        setPickedFormCoord(null);
        setSurface({ kind: 'detail', placeId: s.surface.place.id });
        return;
      }
      if (s.surface.kind === 'create') {
        setPickMode(false);
        setDraftPin(null);
        setPickedFormCoord(null);
        setCreatePrefill(null);
        setSurface({ kind: 'none' });
        return;
      }
      if (s.surface.kind === 'library') {
        mapPicker.current = null;
        setMapPickLabel(null);
        setSurface({ kind: 'none' });
        return;
      }
      if (s.surface.kind !== 'none') {
        setSurface({ kind: 'none' });
        setPlaceDetail(null);
        return;
      }
      if (homeBackHandlerRef.current?.()) {
        return;
      }
      if (s.mobileHomeSnap !== 'collapsed') {
        setMobileHomeSnap('collapsed');
        return;
      }
      void CapApp.exitApp();
    });
    return () => {
      void handlePromise.then((listener) => listener.remove());
    };
  }, [closeRouteExport, finishOnboarding]);

  // Full refresh after backup restore
  const handleRestored = async () => {
    setSearchText('');
    setDebouncedSearch('');
    setActiveFilters(EMPTY_FILTERS);
    setSurface({ kind: 'none' });
    setPlaceDetail(null);
    await refreshMetadata();
    const list = await fetchPlaces('', EMPTY_FILTERS);
    if (list && list.length > 0) {
      mapRef.current?.fitPlaces(list);
    }
    pushToast('备份恢复完成，地图数据已刷新', { tone: 'ok' });
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch (error) {
      pushToast(`退出失败，${getFriendlyErrorMessage(error, '请重试')}`, { tone: 'error' });
      return;
    }
    setSettingsOpen(false);
    setSurface({ kind: 'none' });
    setPlaceDetail(null);
    setRouteOverlay(null);
    setFilterOpen(false);
    stopMapPick();
    setAuthState('unauthenticated');
  };

  function startMapPick(
    label: string,
    accept: (coordinate: CoordinateInput) => void,
    cancel?: () => void,
    haptic: 'drop' | 'snap' | 'selection' = 'drop',
  ) {
    setFilterOpen(false);
    setDraftPin(null);
    mapPicker.current = { accept, cancel, haptic };
    setMapPickLabel(label);
  }

  function stopMapPick() {
    mapPicker.current = null;
    setMapPickLabel(null);
  }

  function mapPick(coordinate: CoordinateInput) {
    const picker = mapPicker.current;
    if (picker) {
      stopMapPick();
      const semantic = picker.haptic ?? 'drop';
      if (semantic === 'selection') glassHaptics.selection();
      else if (semantic === 'snap') glassHaptics.snap();
      else glassHaptics.drop();
      picker.accept(coordinate);
      return;
    }
    void handleMapPick(coordinate);
  }

  function pickFilterCenter() {
    const openFilters = () => setFilterOpen(true);
    startMapPick(
      '点击地图选择距离筛选中心',
      (coordinate) => {
        setActiveFilters((current) => ({
          ...current,
          radiusMeters: current.radiusMeters ?? 5000,
          distanceCenter: coordinate,
        }));
        const [displayLng, displayLat] =
          coordinate.coordinateSystem === 'WGS84'
            ? wgs84ToGcj02Display(coordinate.lng, coordinate.lat)
            : [coordinate.lng, coordinate.lat];
        mapRef.current?.flyTo(displayLng, displayLat, 13.5);
        openFilters();
      },
      openFilters,
      'selection',
    );
  }

  // Keep the active map point clear of the side panel and bottom sheet.
  // OPT-04: preserve layer/locate capsule while actively picking a pin on mobile.
  const pickingOnMap = mapPickLabel !== null;
  const isActivelyPicking = pickingOnMap || pickMode;
  const isHomeSurface = surface.kind === 'none';
  const desktopRightInset = !isMobile && !pickingOnMap && surface.kind !== 'none' ? 404 : 0;
  const mobileBottomInset =
    isActivelyPicking
      ? 0
      : isMobile && surface.kind === 'detail'
        ? mobileDetailHeightPx
        : isMobile && surface.kind === 'routes'
          ? mobileRouteHeightPx
          : isMobile && isHomeSurface
            ? mobileHomeHeightPx
            : 0;
  const foregroundModalOpen =
    updateDialogOpen || filterOpen || mobileAddOpen || (batchImportOpen && !pickingOnMap) || settingsOpen || feedbackOpen || keyGuideOpen ||
    routeExport !== null || locationShareCard !== null || lightboxIndex !== null;
  const showSunSheet = sunSheetOpen && !foregroundModalOpen && !isActivelyPicking && !droneHudActive;
  const mobileSunActive = isMobile && showSunSheet;
  useEffect(() => {
    if (sunSheetOpen && !showSunSheet) setSunSheetOpen(false);
  }, [sunSheetOpen, showSunSheet]);

  const hideMobileMapControls = foregroundModalOpen || (!isActivelyPicking && !mobileSunActive && (
    (isHomeSurface && mobileHomeControlsHidden) ||
    (surface.kind === 'detail' && mobileDetailControlsHidden) ||
    (surface.kind === 'routes' && mobileRouteControlsHidden) ||
    (!isHomeSurface && surface.kind !== 'detail' && surface.kind !== 'routes')
  ));

  const shouldStartOnboarding = canAutoStartOnboarding({
    authState,
    earthDiveActive: droneHudActive,
    overlayOpen:
      !isHomeSurface ||
      showSunSheet ||
      isActivelyPicking ||
      filterOpen ||
      mobileAddOpen ||
      incomingShare !== null ||
      batchImportOpen ||
      settingsOpen ||
      feedbackOpen ||
      keyGuideOpen ||
      lightboxIndex !== null ||
      routeExport !== null ||
      locationShareCard !== null,
    alreadyShown: onboardingHandled || onboardingOpen,
  });

  useEffect(() => {
    if (!shouldStartOnboarding) return;

    // Map and sheet overlays can be owned by descendants or portaled to the body.
    const blockingLayer = '[aria-modal="true"], .map-layer-popover, .earth-dive-stage';
    let timer: number | undefined;
    const schedule = () => {
      if (document.querySelector(blockingLayer)) {
        window.clearTimeout(timer);
        timer = undefined;
        return;
      }
      timer ??= window.setTimeout(() => {
        timer = undefined;
        if (document.querySelector(blockingLayer)) return;
        if (readOnboardingStatus() !== null) setOnboardingHandled(true);
        else setOnboardingOpen(true);
      }, ONBOARDING_DELAY_MS);
    };

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    schedule();
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [shouldStartOnboarding]);

  const handleActivateDroneHud = useCallback(() => {
    setFilterOpen(false);
    setSurface({ kind: 'none' });
    setMobileHomeSnap('collapsed');
    setDroneHudActive(true);
    if (!userWgsCoord) {
      void getQuickLocationSilent(1100).then((coord) => {
        if (coord) setUserWgsCoord({ lng: coord.lng, lat: coord.lat });
      });
    }
  }, [userWgsCoord, applyResolvedUserLocation]);

  // Render auth gate or loading state
  if (authState === 'checking') {
    return (
      <div className="auth-gate">
        <div className="boot-pill ya-surface">
          <span className="ya-breathe" />
          <span>正在检查会话状态…</span>
        </div>
      </div>
    );
  }

  if (authState === 'unauthenticated') {
    return (
      <AuthGate
        onAuthenticated={() => {
          setAuthState('authenticated');
        }}
      />
    );
  }

  return (
    <div
      className="app-shell"
      data-drone-hud={droneHudActive ? 'true' : undefined}
      data-mobile-sun-active={mobileSunActive || undefined}
      data-mobile-map-mode-active={mobileMapModeOpen || undefined}
    >
      {/* Full-viewport interactive map — always the first thing you see */}
      <MapStage
        ref={mapRef}
        mapConfig={mapConfig}
        places={filteredPlaces}
        selectedPlaceId={selectedPlaceId}
        basketIds={basketIds}
        pinnedPlaceIds={pinnedPlaceIds}
        pickMode={isActivelyPicking}
        pickBannerText={
          mapPickLabel ?? (relocatingPlace
            ? `点击地图新位置，更新「${relocatingPlace.name}」坐标`
            : '点击地图任意位置落针')
        }
        draftPin={draftPin}
        routeOverlay={surface.kind === 'routes' ? routeOverlay : null}
        distanceOverlay={distanceOverlay}
        theme={theme}
        isMobile={isMobile}
        rightInsetPx={desktopRightInset}
        bottomInsetPx={mobileBottomInset}
        mobileControlsBottomPx={isActivelyPicking ? 28 : undefined}
        mobileHomeControls={
          isActivelyPicking
            ? undefined
            : isHomeSurface
              ? { transform: mobileHomeControlsTransform, opacity: mobileHomeControlsOpacity }
              : surface.kind === 'detail'
                ? { bottom: mobileDetailControlsBottom, opacity: mobileDetailControlsOpacity }
                : surface.kind === 'routes'
                  ? { bottom: mobileRouteControlsBottom, opacity: mobileRouteControlsOpacity }
                  : undefined
        }
        hideMobileControls={hideMobileMapControls}
        sunSheetOpen={showSunSheet}
        onSunSheetOpenChange={setSunSheetOpen}
        onLayerMenuOpenChange={setMobileMapModeOpen}
        droneHudActive={droneHudActive}
        userWgsCoord={userWgsCoord}
        userLocation={userLocation}
        suppressInitialPlacesFit={autoLocatePhase !== 'skipped'}
        onUserMapInteraction={() => {
          userInteractedWithMapRef.current = true;
        }}
        onExitDroneHud={() => setDroneHudActive(false)}
        onSelectPlace={(id) => {
          userInteractedWithMapRef.current = true;
          if (pickingOnMap) {
            const point =
              filteredPlaces.find((place) => place.id === id) ??
              allPlaces.find((place) => place.id === id);
            if (point) mapPick(point.amapCoordinate);
          } else {
            openPlaceDetail(id);
          }
        }}
        onClearSelection={() => {
          if (filterOpen) setFilterOpen(false);
          if (surface.kind === 'detail') {
            if (isMobile) {
              if (mobileSnap !== 'collapsed') setMobileSnap('collapsed');
            } else {
              setSurface({ kind: 'none' });
              setPlaceDetail(null);
            }
          } else if (surface.kind === 'routes' && isMobile) {
            if (mobileRouteSnap !== 'collapsed') setMobileRouteSnap('collapsed');
          } else if (isMobile && mobileHomeSnap !== 'collapsed') {
            setMobileHomeSnap('collapsed');
          }
        }}
        onMapPick={mapPick}
        onCancelPickMode={cancelActiveMapPick}
        onLocateFeedback={pushLocationFeedbackToast}
        onUserLocationChange={(loc) => {
          applyResolvedUserLocation(loc.wgsLng, loc.wgsLat, loc.accuracy, {
            suppressPlacesFit: true,
          });
        }}
        onOpenKeyGuide={() => setKeyGuideOpen(true)}
        registerOverlayBackHandler={(handler) => {
          mapOverlayBackHandlerRef.current = handler;
        }}
      />

      {/* Floating top controls — Desktop only; Mobile uses bottom sheet */}
      {!isMobile && !pickingOnMap && !droneHudActive && (
        <FloatingControls
          isMobile={false}
          searchText={searchText}
          onSearchChange={setSearchText}
          places={filteredPlaces}
          loadingPlaces={loadingPlaces}
          activeFilterCount={activeFilterCount}
          filterOpen={filterOpen}
          onToggleFilter={() => setFilterOpen((v) => !v)}
          libraryOpen={surface.kind === 'library'}
          onToggleLibrary={() => {
            setFilterOpen(false);
            setPickMode(false);
            setSurface((prev) =>
              prev.kind === 'library' ? { kind: 'none' } : { kind: 'library', section: 'places' },
            );
          }}
          onOpenLibraryPlaces={() => {
            setFilterOpen(false);
            setPickMode(false);
            setSurface({ kind: 'library', section: 'places' });
          }}
          onOpenAdd={() => {
            setFilterOpen(false);
            setRelocatingPlace(null);
            setPickedFormCoord(null);
            setCreatePrefill(null);
            setDraftPin(null);
            setSurface({ kind: 'create' });
          }}
          basketCount={basket.count}
          basketOpen={surface.kind === 'basket' || surface.kind === 'routes'}
          onToggleBasket={() => {
            setFilterOpen(false);
            setPickMode(false);
            setSurface((prev) =>
              prev.kind === 'basket' || prev.kind === 'routes'
                ? { kind: 'none' }
                : { kind: 'basket' },
            );
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onSelectPlace={(id) => openPlaceDetail(id)}
          rightInsetPx={desktopRightInset}
        />
      )}

      {/* Mobile Home Bottom Sheet */}
      {isMobile && !pickingOnMap && !droneHudActive && surface.kind === 'none' && (
        <MobileHomeSheet
          hidden={mobileSettingsOpen || mobileSunActive || mobileMapModeOpen}
          snap={mobileHomeSnap}
          onSnapChange={setMobileHomeSnap}
          searchText={searchText}
          onSearchChange={setSearchText}
          places={allPlaces}
          placesLoaded={allPlacesLoaded}
          searchResults={filteredPlaces}
          loadingPlaces={loadingPlaces}
          activeFilterCount={activeFilterCount}
          onOpenFilter={() => setFilterOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenAddSheet={() => {
            setFilterOpen(false);
            setMobileAddOpen(true);
          }}
          onOpenBatchGuideImport={() => {
            setFilterOpen(false);
            setBatchImportOpen(true);
          }}
          onOpenLibrary={(section) => {
            setFilterOpen(false);
            setSurface({ kind: 'library', section });
          }}
          onOpenRoutePlanner={() => {
            setFilterOpen(false);
            setMobileRouteSnap('half');
            setSurface({ kind: 'routes', initialView: 'edit' });
          }}
          onOpenSavedRoutes={(routeId) => {
            setFilterOpen(false);
            setMobileRouteSnap('half');
            setSurface({ kind: 'routes', initialView: 'saved', initialRouteId: routeId });
          }}
          onSelectPlace={(id) => openPlaceDetail(id)}
          basket={basket}
          basketIds={basketIds}
          onToggleBasket={(id) => void handleToggleBasket(id)}
          savedRoutes={savedRoutes}
          collections={collections}
          recentPlaces={recentPlaces}
          onRemoveRecent={(id) => setRecentPlaces(removeRecentPlace(id))}
          onClearRecentScope={(scope) => {
            setRecentPlaces(clearRecentByScope(scope));
            const label =
              scope === 'today'
                ? '已清除今天的浏览记录'
                : scope === 'week'
                  ? '已清除本周的浏览记录'
                  : '已清除更早的浏览记录';
            pushToast(label, { tone: 'info' });
          }}
          onSharePlaceSummary={(id, name) => void handleSharePlaceSummary(id, name)}
          onDeletePlaces={handleDeletePlaces}
          onDeleteSavedRoute={handleDeleteSavedRoute}
          onShareSavedRoute={handleShareSavedRoute}
          onShareMyLocationImage={handleShareMyLocationImage}
          onCopyMyLocationName={handleCopyMyLocationName}
          onImportDemo={
            isLocalFirstMode()
              ? async () => {
                  resetDemoRecentSeedFlag();
                  await api.resetDemoData();
                  await handleRestored();
                }
              : undefined
          }
          onOpenFeedback={() => {
            setFeedbackContext('移动端主页');
            setFeedbackOpen(true);
          }}
          onCheckUpdate={handleManualCheckUpdate}
          checkingUpdate={checkingUpdate}
          hasAvailableUpdate={availableUpdateVersion !== null}
          onToast={(msg, tone) => pushToast(msg, { tone: tone ?? 'info' })}
          onActivateDroneHud={handleActivateDroneHud}
          onVisualStateChange={updateMobileHomeVisual}
          onSettledHeightChange={setMobileHomeHeightPx}
          registerBackHandler={(handler) => {
            homeBackHandlerRef.current = handler;
          }}
        />
      )}

      {/* Filter Popover / Mobile Sheet */}
      <AnimatePresence>
        {filterOpen && (
          <FilterPopover
            key={isMobile ? 'filter-mobile' : 'filter-desktop'}
            isMobile={isMobile}
            filters={filterOptions}
            collections={collections}
            value={activeFilters}
            matchedCount={filteredPlaces.length}
            onChange={setActiveFilters}
            onReset={() => setActiveFilters(EMPTY_FILTERS)}
            onChooseMapCenter={pickFilterCenter}
            onClose={() => setFilterOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* Detail Panel (Desktop Right / Mobile Bottom Sheet) */}
      {surface.kind === 'detail' && (
        <PlaceDetailPanel
          place={placeDetail}
          loading={loadingDetail}
          nearby={nearbyPlaces}
          loadingNearby={loadingNearby}
          inBasket={placeDetail ? basketIds.has(placeDetail.id) : false}
          basketIds={basketIds}
          isMobile={isMobile}
          mobileSnap={mobileSnap}
          onMobileSnapChange={setMobileSnap}
          onMobileVisualStateChange={updateMobileDetailVisual}
          onClose={() => {
            setSurface({ kind: 'none' });
            setPlaceDetail(null);
          }}
          onEdit={(place) => {
            setPickedFormCoord(null);
            setDraftPin({ lng: place.amapCoordinate.lng, lat: place.amapCoordinate.lat });
            setSurface({ kind: 'edit', place });
          }}
          onRelocate={(place) => {
            setRelocatingPlace(place);
            setPickMode(true);
            setDraftPin({ lng: place.amapCoordinate.lng, lat: place.amapCoordinate.lat });
            if (isMobile) setMobileSnap('collapsed');
            pushToast(`点击地图任意位置更新「${place.name}」的坐标`, { tone: 'info' });
          }}
          onToggleBasket={(id) => void handleToggleBasket(id)}
          onSelectNearby={(id) => openPlaceDetail(id)}
          onQuickPatch={handleQuickPatch}
          onUploadImages={handleDetailUploadImages}
          onDeleteImage={handleDeleteImage}
          onDeletePlace={handleDeletePlace}
          onOpenLightbox={(idx) => setLightboxIndex(idx)}
          uploadingImages={uploadingImages}
          uploadFeedback={uploadFeedback}
          onCopySuccess={(msg) => pushToast(msg, { tone: 'ok' })}
          userWgsCoord={userWgsCoord}
          collections={collections}
          onSelectCollection={browseCollection}
          onOpenRoutes={() => {
            setMobileRouteSnap('half');
            setSurface({ kind: 'routes', initialView: 'edit' });
          }}
        />
      )}

      {/* Create / Edit Place Form */}
      <AnimatePresence>
        {(surface.kind === 'create' || surface.kind === 'edit') && (
          <PlaceFormSheet
            key={
              surface.kind === 'edit'
                ? `edit-${surface.place.id}`
                : `create-place-${createPrefill?.providerId || createPrefill?.linkUrl || createPrefill?.name || (createPrefill?.coordinate ? `${createPrefill.coordinate.lng},${createPrefill.coordinate.lat}` : '') || createPrefill?.sourceRawText || 'blank'}`
            }
            mode={surface.kind}
            editingPlace={surface.kind === 'edit' ? surface.place : null}
            initialPrefill={surface.kind === 'create' ? createPrefill : null}
            isMobile={isMobile}
            mapConfig={mapConfig}
            availableCategories={filterOptions.categories}
            availableTags={filterOptions.tags}
            pickedCoordinate={pickedFormCoord}
            pickMode={pickMode}
            onStartPickMode={() => setPickMode(true)}
            onStopPickMode={() => setPickMode(false)}
            onPreviewPoiCoord={(amapLng, amapLat) => {
              setDraftPin({ lng: amapLng, lat: amapLat });
              mapRef.current?.flyTo(amapLng, amapLat, 15.5);
            }}
            onInspectExistingPlace={(placeId) => openPlaceDetail(placeId)}
            onDeletePlace={handleDeletePlace}
            onSaved={(saved, opts) => void handleFormSaved(saved, opts)}
            onOpenBatchGuideImport={() => {
              setPickMode(false);
              setDraftPin(null);
              setPickedFormCoord(null);
              setCreatePrefill(null);
              setSurface({ kind: 'none' });
              setBatchImportOpen(true);
            }}
            onClose={() => {
              setPickMode(false);
              setDraftPin(null);
              setPickedFormCoord(null);
              setCreatePrefill(null);
              if (surface.kind === 'edit') {
                setSurface({ kind: 'detail', placeId: surface.place.id });
              } else {
                setSurface({ kind: 'none' });
              }
            }}
          />
        )}
      </AnimatePresence>

      {surface.kind === 'basket' && (
        <BasketPanel
          isMobile={isMobile}
          basket={basket}
          onSelectPlace={(id) => openPlaceDetail(id)}
          onRemovePlace={(id) => void handleToggleBasket(id)}
          onClearBasket={async () => {
            for (const item of basket.items) {
              await api.removeFromBasket(item.id);
            }
            setBasket(await api.getBasket());
            pushToast('已清空待规划', { tone: 'ok' });
          }}
          onCollectionSaved={(c) =>
            setCollections((cur) => [c, ...cur.filter((x) => x.id !== c.id)])
          }
          onPlan={() => setSurface({ kind: 'routes', initialView: 'edit' })}
          onSavedRoutes={() => setSurface({ kind: 'routes', initialView: 'saved' })}
          onClose={() => setSurface({ kind: 'none' })}
        />
      )}
      {surface.kind === 'routes' && (
        <RoutePanel
          isMobile={isMobile}
          mobileSnap={mobileRouteSnap}
          onMobileSnapChange={setMobileRouteSnap}
          onMobileVisualStateChange={updateMobileRouteVisual}
          places={allPlaces}
          collections={collections}
          basket={basket}
          allowPoiSearch={Boolean(mapConfig?.placeSearchAvailable)}
          initialView={surface.initialView}
          initialRouteId={surface.initialRouteId}
          initialStops={surface.initialStops}
          initialName={surface.initialName}
          pickingOnMap={pickingOnMap}
          onPickOnMap={(onPicked) => startMapPick('点击地图选择路线位置', onPicked)}
          onRoutePreviewChange={setRouteOverlay}
          onFocusCoordinate={(lng, lat) => {
            if (isMobile && mobileRouteSnap === 'expanded') setMobileRouteSnap('half');
            focusCoordinate(lng, lat);
          }}
          onFitCoordinates={(coords) => {
            if (isMobile && mobileRouteSnap === 'expanded') setMobileRouteSnap('half');
            fitCoordinates(coords);
          }}
          onNotify={(msg, tone) => pushToast(msg, { tone: tone ?? 'ok' })}
          exportOpen={routeExport?.kind === 'live'}
          onOpenExport={openLiveRouteExport}
          onCloseExport={closeRouteExport}
          onExportSavedRoute={handleShareSavedRoute}
          onSavedRouteUpdated={syncSavedRouteFromDetail}
          onSavedRouteDeleted={(id) =>
            setSavedRoutes((current) => current.filter((route) => route.id !== id))
          }
          onCollectionSaved={(c) =>
            setCollections((cur) => [c, ...cur.filter((x) => x.id !== c.id)])
          }
          onPlacesCreated={async () => {
            await Promise.all([
              fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
              api.getPlaceFilters().then(setFilterOptions),
            ]);
          }}
          registerBackHandler={(handler) => {
            routeBackHandlerRef.current = handler;
          }}
          onClose={closeRoutePanel}
        />
      )}
      <Suspense fallback={null}>
        <AnimatePresence>
          {surface.kind === 'library' && (
            <LazyLibraryPanel
              key={isMobile ? 'library-mobile' : 'library-desktop'}
              section={surface.section}
              isMobile={isMobile}
              pickingOnMap={pickingOnMap}
              allowPoiSearch={Boolean(mapConfig?.placeSearchAvailable)}
              places={allPlaces}
              basketIds={basketIds}
              savedRoutes={savedRoutes}
              collections={collections}
              onSectionChange={(section) => setSurface({ kind: 'library', section })}
              onCollectionsChange={(next) => {
                setCollections(next);
                if (activeFilters.collectionId) {
                  if (next.some((item) => item.id === activeFilters.collectionId)) {
                    void fetchPlaces();
                  } else {
                    setActiveFilters((current) => ({ ...current, collectionId: null }));
                  }
                }
              }}
              onBrowseCollection={browseCollection}
              onPlanCollection={(collection) => void handlePlanFromCollection(collection)}
              onAddCollectionToBasket={async (ids) => {
                for (const id of ids) {
                  await api.addToBasket(id);
                }
                setBasket(await api.getBasket());
              }}
              onSelectPlace={(id) => openPlaceDetail(id)}
              onToggleBasket={(id) => void handleToggleBasket(id)}
              onOpenAddPlace={() => {
                setFilterOpen(false);
                setRelocatingPlace(null);
                setPickedFormCoord(null);
                setCreatePrefill(null);
                setDraftPin(null);
                setSurface({ kind: 'create' });
              }}
              onOpenSavedRoute={(routeId) => {
                setFilterOpen(false);
                setMobileRouteSnap('half');
                setSurface({ kind: 'routes', initialView: 'saved', initialRouteId: routeId });
              }}
              onStartNewRoute={() => {
                setFilterOpen(false);
                setMobileRouteSnap('half');
                setSurface({ kind: 'routes', initialView: 'edit' });
              }}
              onFocusCoordinate={focusCoordinate}
              onPickOnMap={(onPicked) => startMapPick('点击地图选择常用出发点', onPicked)}
              onNotify={(msg, tone) => pushToast(msg, { tone: tone ?? 'ok' })}
              onClose={() => {
                stopMapPick();
                setSurface({ kind: 'none' });
              }}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {/* Settings Modal */}
      <Suspense fallback={null}>
        <AnimatePresence>
          {settingsOpen && (
            <LazySettingsModal
              key="settings-modal"
              mapConfig={mapConfig}
              placeCount={allPlaces.length}
              initialPage={settingsInitialPage}
              initialOpenLegalDoc={settingsInitialLegalDoc}
              onRestored={handleRestored}
              onOpenLibrary={
                !isMobile
                  ? (section) => {
                      setSettingsOpen(false);
                      setFilterOpen(false);
                      setPickMode(false);
                      setSurface({ kind: 'library', section });
                    }
                  : undefined
              }
              onGeoJsonImported={async () => {
                await Promise.all([
                  fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
                  api.getPlaceFilters().then(setFilterOptions),
                ]);
              }}
              onResetDemo={
                isLocalFirstMode()
                  ? async () => {
                      resetDemoRecentSeedFlag();
                      await api.resetDemoData();
                      await handleRestored();
                    }
                  : undefined
              }
              onOpenKeyGuide={() => setKeyGuideOpen(true)}
              onReplayOnboarding={() => setOnboardingOpen(true)}
              onOpenFeedback={
                !isMobile
                  ? () => {
                      setFeedbackContext('桌面端设置');
                      setFeedbackOpen(true);
                    }
                  : undefined
              }
              onCheckUpdate={handleManualCheckUpdate}
              checkingUpdate={checkingUpdate}
              hasAvailableUpdate={availableUpdateVersion !== null}
              onNotify={(text, tone) => pushToast(text, { tone })}
              onGlassOverlayActiveChange={setSettingsGlassOverlayActive}
              onLogout={handleLogout}
              onClose={() => {
                setSettingsOpen(false);
                setSettingsInitialPage('root');
                setSettingsInitialLegalDoc(null);
              }}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {/* Mobile Add Place Sheet (图5 — link smart parse + quick entry) */}
      <MobileAddPlaceSheet
        open={mobileAddOpen}
        canSearchPoi={Boolean(mapConfig?.placeSearchAvailable)}
        incomingShare={incomingShare}
        onConsumeIncomingShare={() => setIncomingShare(null)}
        onQuickSaved={(saved, opts) =>
          void handleFormSaved(saved, { isNew: true, imageSummary: opts?.imageSummary })
        }
        onNotify={(text, tone) => pushToast(text, { tone })}
        onClose={() => setMobileAddOpen(false)}
        onProceedToForm={(prefill) => {
          setRelocatingPlace(null);
          setPickedFormCoord(null);
          if (prefill?.amapDisplay) {
            setDraftPin(prefill.amapDisplay);
            mapRef.current?.flyTo(prefill.amapDisplay.lng, prefill.amapDisplay.lat, 15.5);
          } else {
            setDraftPin(null);
          }
          setCreatePrefill(prefill ?? null);
          setSurface({ kind: 'create' });
        }}
        onSelectPoi={(poi) => {
          setMobileAddOpen(false);
          setFilterOpen(false);
          setRelocatingPlace(null);
          setPickMode(false);
          setDraftPin({
            lng: poi.amapCoordinate.lng,
            lat: poi.amapCoordinate.lat,
          });
          setPickedFormCoord({
            coordinate: poi.coordinate,
            amapDisplay: {
              lng: poi.amapCoordinate.lng,
              lat: poi.amapCoordinate.lat,
            },
            triggerReverseGeocode: false,
          });
          setCreatePrefill({
            providerId: `${poi.providerId}:${poi.coordinate.lng.toFixed(6)},${poi.coordinate.lat.toFixed(6)}`,
            name: poi.name,
            address: poi.address ?? undefined,
            province: poi.province ?? undefined,
            city: poi.city ?? undefined,
            district: poi.district ?? undefined,
            adcode: poi.adcode ?? undefined,
          });
          setSurface({ kind: 'create' });
          mapRef.current?.flyTo(poi.amapCoordinate.lng, poi.amapCoordinate.lat, 16);
        }}
        onPickOnMap={() => {
          setMobileAddOpen(false);
          setRelocatingPlace(null);
          setCreatePrefill(null);
          setPickMode(true);
          pushToast('点击地图任意位置落针，自动带入新增地点表单', { tone: 'info' });
        }}
        onMarkMyLocation={handleMarkMyLocation}
        onOpenKeyGuide={() => setKeyGuideOpen(true)}
        onOpenBatchGuideImport={() => setBatchImportOpen(true)}
        registerBackHandler={(handler) => {
          mobileAddBackHandlerRef.current = handler;
        }}
      />

      {/* Multi-Place Guide Batch Import Sheet */}
      {batchImportOpen && (
        <Suspense fallback={null}>
          <LazyGuideBatchImportSheet
            open={batchImportOpen}
            pickingOnMap={pickingOnMap}
            onPickOnMap={(onPicked) => startMapPick('点击地图选择地点位置', onPicked)}
            onCancelPick={cancelActiveMapPick}
            isMobile={isMobile}
            mapConfig={mapConfig}
            existingPlaces={allPlaces}
            onImported={async (created) => {
              await Promise.all([
                fetchPlaces(debouncedSearch, activeFilters, { syncAll: true }),
                api.getPlaceFilters().then(setFilterOptions),
              ]);
              if (created.length === 1) {
                const first = created[0];
                mapRef.current?.flyTo(first.amapCoordinate.lng, first.amapCoordinate.lat, 15.5);
              } else if (created.length > 1) {
                fitCoordinates(created.map((p) => p.amapCoordinate));
              }
            }}
            onNotify={(text, tone) => pushToast(text, { tone })}
            registerBackHandler={(handler) => {
              batchImportBackHandlerRef.current = handler;
            }}
            onClose={() => setBatchImportOpen(false)}
          />
        </Suspense>
      )}

      {/* Location Share Card Modal */}
      {locationShareCard !== null && (
        <Suspense fallback={null}>
          <LazyLocationShareSheet
            isMobile={isMobile}
            data={locationShareCard}
            onNotify={(msg, tone) => pushToast(msg, { tone: tone ?? 'ok' })}
            onClose={() => setLocationShareCard(null)}
          />
        </Suspense>
      )}

      {routeExport?.kind === 'saved' && (
        <Suspense fallback={null}>
          <LazyRouteExportSheet
            isMobile={isMobile}
            data={routeExport.data}
            loading={routeExport.data === null}
            onNotify={(msg, tone) => pushToast(msg, { tone: tone ?? 'ok' })}
            onClose={closeRouteExport}
          />
        </Suspense>
      )}

      {/* Anti-abuse Email Feedback Sheet */}
      {feedbackOpen && (
        <Suspense fallback={null}>
          <LazyFeedbackSheet
            open={feedbackOpen}
            isMobile={isMobile}
            contextHint={feedbackContext}
            onClose={() => setFeedbackOpen(false)}
          />
        </Suspense>
      )}

      {/* Amap Key Setup Guide & Local Config Modal */}
      {keyGuideOpen && (
        <Suspense fallback={null}>
          <LazyAmapKeyGuideModal
            open={keyGuideOpen}
            isMobile={isMobile}
            mapConfig={mapConfig}
            onOpenPrivacy={() => {
              setSettingsInitialPage('about');
              setSettingsInitialLegalDoc('PRIVACY.md');
              setSettingsOpen(true);
            }}
            onConfigSaved={() => {
              void api.getMapConfig().then((cfg) => {
                setMapConfig(cfg);
                pushToast(
                  cfg.sdk ? '已切换至高德 2.0 实时底图' : '已切换至 OpenFreeMap 开源矢量底图',
                  { tone: 'ok' },
                );
              });
            }}
            onClose={() => setKeyGuideOpen(false)}
          />
        </Suspense>
      )}

      {/* Image Lightbox */}
      <Suspense fallback={null}>
        <AnimatePresence>
          {lightboxIndex !== null && placeDetail && placeDetail.images.length > 0 && (
            <LazyImageLightbox
              key={`image-lightbox-${placeDetail.id}`}
              placeName={placeDetail.name}
              images={placeDetail.images}
              index={lightboxIndex}
              onIndexChange={setLightboxIndex}
              onClose={() => setLightboxIndex(null)}
              onDelete={(imageId) => handleDeleteImage(placeDetail.id, imageId)}
              registerBackHandler={(handler) => {
                lightboxBackHandlerRef.current = handler;
              }}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {onboardingOpen && (
        <OnboardingTour
          isMobile={isMobile}
          onMobileSnapRequest={requestOnboardingSnap}
          onFinish={finishOnboarding}
          onConfigureAmap={() => {
            finishOnboarding('completed');
            setKeyGuideOpen(true);
          }}
        />
      )}

      {/* Unified In-App Update & Android APK Installer Dialog */}
      <AppUpdateDialog
        open={updateDialogOpen}
        release={updateRelease}
        isAutoPrompt={updateDialogIsAuto}
        onClose={() => setUpdateDialogOpen(false)}
        onNotify={(msg, tone) => pushToast(msg, { tone: tone ?? 'info' })}
        registerBackHandler={(handler) => {
          updateDialogBackHandlerRef.current = handler;
        }}
      />

      {/* Toast notifications (including Undo Delete) */}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
