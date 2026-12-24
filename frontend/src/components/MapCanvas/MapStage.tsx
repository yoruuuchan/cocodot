// SPDX-License-Identifier: AGPL-3.0-only
import {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion, useReducedMotion, useTransform, type MotionValue } from 'motion/react';
import {
  Activity,
  ChevronRight,
  Crosshair,
  Layers,
  Map as MapIcon,
  Minus,
  Navigation,
  Plus,
  RefreshCw,
  Satellite,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { getFriendlyErrorMessage, isLocationSettingsError } from '../../api/client';
import type { CoordinateInput, MapConfig, MapLayerMode, PlaceSummary } from '../../api/types';
import { resetAmapSdkCache } from '../../local/amapSdk';
import { gcj02ToWgs84, isValidWgs84 } from '../../local/coords';
import '../../styles/v13-map-tools.css';
import '../../styles/v14-apple-map-tools.css';
import { useAppPreferences } from '../../utils/appPreferences';
import { wgs84ToGcj02Display } from '../../utils/format';
import { fpvHaptics, glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { getPreciseLocation } from '../../utils/location';
import { Magnetic } from '../glass/Magnetic';
import { LiquidGlassLayer } from '../glass/LiquidGlassLayer';
import { notifyGlassBackdropChanged } from '../liquid-glass/engine';
import { getMobileSnapHeights, useMobileSnapSheet } from '../mobile/useMobileSnapSheet';
import {
  AirspaceReferenceSheet,
  type AirspaceReferenceTarget,
} from './AirspaceReferenceSheet';
import { AmapView } from './AmapView';
import { DroneHudOverlay } from './DroneHudOverlay';
import type { EarthDiveTelemetry } from './EarthDiveIntro';

const LazyEarthDiveIntro = lazy(() =>
  import('./EarthDiveIntro').then((m) => ({ default: m.EarthDiveIntro })),
);

export function preloadEarthDiveBundle(): void {
  void import('./EarthDiveIntro').then((m) => m.preloadEarthDiveAssets());
}

/**
 * Determines whether the Apple Maps auto-appearing compass capsule should be visible.
 */
export function shouldShowMapCompass(
  rotationDeg: number,
  pitchDeg: number,
  droneHudActive: boolean,
): boolean {
  if (droneHudActive) return false;
  const rot = Number.isFinite(rotationDeg) ? Math.abs(rotationDeg) : 0;
  const pit = Number.isFinite(pitchDeg) ? pitchDeg : 0;
  return rot > 1.5 || pit > 2;
}

/**
 * Pure state transition helper for the locate-button follow state (hollow vs solid filled arrow).
 */
export function resolveLocateFollowingState(
  current: boolean,
  event: 'locate_centered' | 'user_interaction' | 'pick_mode',
): boolean {
  if (event === 'locate_centered') return true;
  if (event === 'user_interaction' || event === 'pick_mode') return false;
  return current;
}

/**
 * Computes the WGS-84 coordinate at the center of the unobstructed map area (above the mobile
 * bottom drawer or left of the desktop right drawer), accounting for map bearing and tile scale.
 */
export function resolveVisibleMapCenterWgs84(
  center: { lng: number; lat: number },
  zoom: number,
  insets: { isMobile: boolean; rightInsetPx: number; bottomInsetPx: number; topInsetPx?: number },
  rotationDeg = 0,
  tileSize: 256 | 512 = 256,
): { lng: number; lat: number } {
  const safeLat = Math.max(-85, Math.min(85, center.lat));
  const cosLat = Math.max(0.1, Math.cos((safeLat * Math.PI) / 180));
  const equatorialMetersPerPx = 40075016.686 / tileSize;
  const metersPerPx = (equatorialMetersPerPx * cosLat) / Math.pow(2, zoom);

  let dxPx = 0;
  let dyPx = 0;
  if (insets.isMobile && insets.bottomInsetPx > 0) {
    const top = insets.topInsetPx ?? 0;
    dyPx = -(insets.bottomInsetPx - top) / 2;
  } else if (!insets.isMobile && insets.rightInsetPx > 0) {
    dxPx = -insets.rightInsetPx / 2;
  }
  if (dxPx === 0 && dyPx === 0) {
    return { lng: center.lng, lat: safeLat };
  }

  const rightM = dxPx * metersPerPx;
  const upM = -dyPx * metersPerPx;
  const bearingRad = (rotationDeg * Math.PI) / 180;
  const northM = upM * Math.cos(bearingRad) - rightM * Math.sin(bearingRad);
  const eastM = upM * Math.sin(bearingRad) + rightM * Math.cos(bearingRad);

  const nextLat = Math.max(-85, Math.min(85, safeLat + northM / 111320));
  const rawLng = center.lng + eastM / (111320 * cosLat);
  const nextLng = ((((rawLng + 180) % 360) + 360) % 360) - 180;
  return { lng: nextLng, lat: nextLat };
}
import type {
  MapCameraHandle,
  MapCameraState,
  MapDistanceOverlay,
  MapRouteOverlay,
  MapUserLocation,
} from './FallbackCanvasMap';
import { MapModeSheet } from './MapModeSheet';
import type { MapSunOverlay, MapViewport } from './mapToolGeometry';
import { OpenMapView } from './OpenMapView';
import { SunCompassSheet, type SunClockState } from './SunCompassSheet';
import { sunCalendarDay, sunClockNow, sunMinuteDate } from './sunCompassClock';
import { buildSunOverlayGeometry, computeSunCompass, getSunPosition } from '../../utils/sunCompass';
import { useAirspaceOverlays } from './useAirspaceOverlays';

interface MapStageProps {
  mapConfig: MapConfig | null;
  places: PlaceSummary[];
  selectedPlaceId: string | null;
  basketIds: Set<string>;
  pinnedPlaceIds?: ReadonlySet<string>;
  pickMode: boolean;
  pickBannerText?: string;
  draftPin: { lng: number; lat: number } | null;
  routeOverlay?: MapRouteOverlay | null;
  distanceOverlay?: MapDistanceOverlay | null;
  theme: 'akari' | 'yoru';
  isMobile: boolean;
  rightInsetPx: number;
  bottomInsetPx: number;
  mobileControlsBottomPx?: number;
  mobileHomeControls?: {
    bottom?: MotionValue<string>;
    transform?: MotionValue<string>;
    opacity: MotionValue<number>;
  };
  hideMobileControls?: boolean;
  sunSheetOpen: boolean;
  onSunSheetOpenChange: (open: boolean) => void;
  onLayerMenuOpenChange?: (open: boolean) => void;
  droneHudActive?: boolean;
  userWgsCoord?: { lng: number; lat: number } | null;
  userLocation?: MapUserLocation | null;
  suppressInitialPlacesFit?: boolean;
  onUserMapInteraction?: () => void;
  onExitDroneHud?: () => void;
  onSelectPlace: (placeId: string) => void;
  onClearSelection: () => void;
  onMapPick: (coord: CoordinateInput) => void;
  onCancelPickMode: () => void;
  onLocateFeedback: (message: string, tone?: 'info' | 'error', openSettings?: boolean) => void;
  onUserLocationChange?: (loc: { wgsLng: number; wgsLat: number; accuracy: number }) => void;
  onOpenKeyGuide?: () => void;
  registerOverlayBackHandler?: (handler: (() => boolean) | null) => void;
}

export const MapStage = forwardRef<MapCameraHandle, MapStageProps>(function MapStage(
  {
    mapConfig,
    places,
    selectedPlaceId,
    basketIds,
    pinnedPlaceIds,
    pickMode,
    pickBannerText,
    draftPin,
    routeOverlay,
    distanceOverlay,
    theme,
    isMobile,
    rightInsetPx,
    bottomInsetPx,
    mobileControlsBottomPx,
    mobileHomeControls,
    hideMobileControls = false,
    sunSheetOpen,
    onSunSheetOpenChange,
    onLayerMenuOpenChange,
    droneHudActive = false,
    userWgsCoord = null,
    userLocation: externalUserLocation,
    suppressInitialPlacesFit = false,
    onUserMapInteraction,
    onExitDroneHud,
    onSelectPlace,
    onClearSelection,
    onMapPick,
    onCancelPickMode,
    onLocateFeedback,
    onUserLocationChange,
    onOpenKeyGuide,
    registerOverlayBackHandler,
  },
  ref,
) {
  const { prefs } = useAppPreferences();
  const cameraRef = useRef<MapCameraHandle | null>(null);
  const reduceMotion = useReducedMotion();
  const [sdkError, setSdkError] = useState<string | null>(null);
  const [openMapError, setOpenMapError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine === false : false,
  );
  const [mapReloadNonce, setMapReloadNonce] = useState(0);
  const [scaleLabel, setScaleLabel] = useState('1 km');
  const [locating, setLocating] = useState(false);
  const [locateFollowing, setLocateFollowing] = useState(false);
  const [compassPose, setCompassPose] = useState<{ rotationDeg: number; pitchDeg: number }>({
    rotationDeg: 0,
    pitchDeg: 0,
  });
  const [internalUserLocation, setInternalUserLocation] = useState<MapUserLocation | null>(null);
  const userLocation = externalUserLocation !== undefined ? externalUserLocation : internalUserLocation;
  const lastFollowLocKeyRef = useRef<string | null>(null);
  const [layerMenuOpen, setLayerMenuOpen] = useState(false);
  const [layerMode, setLayerMode] = useState<MapLayerMode>('vector');
  const [airspaceSheetOpen, setAirspaceSheetOpen] = useState(false);
  const mobileSunActive = isMobile && sunSheetOpen;
  const sunSheet = useMobileSnapSheet(mobileSunActive);
  const sunControlsTransform = useTransform(sunSheet.liftPx, (lift) => `translate3d(0, ${-lift}px, 0)`);
  const sunControlsVisibility = useTransform(sunSheet.mapControlsOpacity, (opacity) => opacity === 0 ? 'hidden' : 'visible');
  const [sunOverlay, setSunOverlay] = useState<MapSunOverlay | null>(null);
  const [sunClock, setSunClock] = useState<SunClockState>(sunClockNow);
  const [sunPinned, setSunPinned] = useState(false);
  const [customSunAnchor, setCustomSunAnchor] = useState<AirspaceReferenceTarget | null>(null);
  const prevSelectedPlaceIdRef = useRef<string | null>(selectedPlaceId);
  const [mapViewport, setMapViewport] = useState<MapViewport | null>(null);
  const airspace = useAirspaceOverlays(mapViewport);
  const [airspaceTarget, setAirspaceTarget] = useState<AirspaceReferenceTarget>({
    label: '当前地图中心',
    wgsLng: 106.565,
    wgsLat: 29.555,
  });
  const latestCameraRef = useRef<MapCameraState>({
    wgsLng: 106.565,
    wgsLat: 29.555,
    gcjLng: 106.5715,
    gcjLat: 29.5473,
    zoom: 12.5,
  });
  const sdkErrorRef = useRef(sdkError);
  sdkErrorRef.current = sdkError;
  const openMapErrorRef = useRef(openMapError);
  openMapErrorRef.current = openMapError;
  const wasOfflineRef = useRef(isOffline);
  const [hudCamera, setHudCamera] = useState<MapCameraState>(latestCameraRef.current);
  const [hudMoving, setHudMoving] = useState(false);
  const [diveActive, setDiveActive] = useState(false);
  const [diveTelemetry, setDiveTelemetry] = useState<EarthDiveTelemetry | null>(null);
  const [diveTargetWgs, setDiveTargetWgs] = useState<{ lng: number; lat: number }>({
    lng: 106.565,
    lat: 29.555,
  });
  const [fpv3dBuildings, setFpv3dBuildings] = useState(false);
  const [handoffSettling, setHandoffSettling] = useState(false);
  const hudMoveTimerRef = useRef<number | null>(null);
  const handoffTimerRef = useRef<number | null>(null);
  const prevLayerBeforeHudRef = useRef<MapLayerMode | null>(null);
  const layerModeRef = useRef(layerMode);
  layerModeRef.current = layerMode;
  const droneHudActiveRef = useRef(droneHudActive);
  droneHudActiveRef.current = droneHudActive;
  const diveTargetRef = useRef(diveTargetWgs);
  diveTargetRef.current = diveTargetWgs;
  const userWgsCoordRef = useRef(userWgsCoord);
  userWgsCoordRef.current = userWgsCoord;

  const diveActiveRef = useRef(diveActive);
  diveActiveRef.current = diveActive;
  const mountedRef = useRef(true);
  const locateSeqRef = useRef(0);

  const closeSunSheet = useCallback(() => onSunSheetOpenChange(false), [onSunSheetOpenChange]);

  useEffect(() => {
    if (!sunSheetOpen && !sunPinned) {
      setSunOverlay(null);
      setCustomSunAnchor(null);
    }
  }, [sunSheetOpen, sunPinned]);

  // Re-sample shared-scene glass hosts (e.g. .am-map-fab-stack) once mobile controls snap back after Sun Compass toggles.
  useEffect(() => {
    if (!isMobile || typeof window === 'undefined') return;
    let rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      notifyGlassBackdropChanged({ includeAround: true, sceneChanged: true });
    });
    const timer = window.setTimeout(() => {
      notifyGlassBackdropChanged({ includeAround: true, sceneChanged: true });
    }, 120);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
    };
  }, [isMobile, mobileSunActive]);

  useEffect(() => {
    if (selectedPlaceId !== prevSelectedPlaceIdRef.current) {
      prevSelectedPlaceIdRef.current = selectedPlaceId;
      if (selectedPlaceId) {
        setCustomSunAnchor(null);
      }
    }
  }, [selectedPlaceId]);

  useEffect(() => {
    onLayerMenuOpenChange?.(isMobile && layerMenuOpen);
    return () => onLayerMenuOpenChange?.(false);
  }, [isMobile, layerMenuOpen, onLayerMenuOpenChange]);
  const closeAirspaceSheet = useCallback(() => setAirspaceSheetOpen(false), []);
  const handleViewportChange = useCallback((next: MapViewport) => {
    setMapViewport((previous) => previous
      && previous.zoom === next.zoom
      && previous.center.lng === next.center.lng && previous.center.lat === next.center.lat
      && previous.bounds.west === next.bounds.west && previous.bounds.east === next.bounds.east
      && previous.bounds.south === next.bounds.south && previous.bounds.north === next.bounds.north
      ? previous : next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      locateSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (droneHudActive) {
      setLayerMenuOpen(false);
      closeSunSheet();
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const target = userWgsCoordRef.current ?? {
        lng: latestCameraRef.current.wgsLng,
        lat: latestCameraRef.current.wgsLat,
      };
      setDiveTargetWgs(target);
      diveTargetRef.current = target;
      const [gcjLng, gcjLat] = wgs84ToGcj02Display(target.lng, target.lat);
      setFpv3dBuildings(false);
      const entryZoom = reduceMotion ? 17.2 : 18.0;
      setHudCamera({
        wgsLng: target.lng,
        wgsLat: target.lat,
        gcjLng,
        gcjLat,
        zoom: entryZoom,
        pitch: 0,
        rotation: 0,
        supports3d: Boolean(mapConfig?.sdk && !sdkError),
      });
      prevLayerBeforeHudRef.current = layerModeRef.current;
      if (layerModeRef.current !== 'satellite') {
        setLayerMode('satellite');
      }
      const initialZoom = reduceMotion ? entryZoom : 13.0;
      if (cameraRef.current?.setCamera3d) {
        cameraRef.current.setCamera3d({
          lng: gcjLng,
          lat: gcjLat,
          zoom: initialZoom,
          pitch: 0,
          rotation: 0,
          immediate: true,
        });
      } else {
        cameraRef.current?.jumpTo?.(gcjLng, gcjLat, initialZoom);
      }
      setHandoffSettling(false);
      setDiveTelemetry(null);
      setDiveActive(!reduceMotion);
    } else {
      const wasDiving = diveActiveRef.current;
      setDiveActive(false);
      setDiveTelemetry(null);
      setFpv3dBuildings(false);
      setHandoffSettling(false);
      if (wasDiving) {
        fpvHaptics.cancel();
      }
      if (handoffTimerRef.current !== null) {
        window.clearTimeout(handoffTimerRef.current);
        handoffTimerRef.current = null;
      }
      if (prevLayerBeforeHudRef.current !== null) {
        setLayerMode(prevLayerBeforeHudRef.current);
        prevLayerBeforeHudRef.current = null;
        setHudMoving(false);
      }
    }
  }, [droneHudActive, closeSunSheet]);

  // If the user's real geolocation finishes resolving during the early orbital slew, smoothly lock onto it.
  useEffect(() => {
    if (!diveActive || !userWgsCoord) return;
    setDiveTargetWgs(userWgsCoord);
    diveTargetRef.current = userWgsCoord;
    const [gcjLng, gcjLat] = wgs84ToGcj02Display(userWgsCoord.lng, userWgsCoord.lat);
    if (cameraRef.current?.setCamera3d) {
      cameraRef.current.setCamera3d({
        lng: gcjLng,
        lat: gcjLat,
        zoom: 13.0,
        pitch: 0,
        rotation: 0,
        immediate: true,
      });
    } else {
      cameraRef.current?.jumpTo?.(gcjLng, gcjLat, 13.0);
    }
  }, [diveActive, userWgsCoord]);

  const handleDiveHandoffStart = useCallback(() => {
    const target = diveTargetRef.current;
    const [gcjLng, gcjLat] = wgs84ToGcj02Display(target.lng, target.lat);
    // Drive straight down all the way to max crisp rooftop satellite zoom (Z13.0 -> Z18.0, 32x scale plunge!)
    if (cameraRef.current?.setCamera3d) {
      cameraRef.current.setCamera3d({
        lng: gcjLng,
        lat: gcjLat,
        zoom: 18.0,
        pitch: 0,
        rotation: 0,
        immediate: false,
        durationMs: 1300,
      });
    } else {
      cameraRef.current?.easeZoomTo?.(gcjLng, gcjLat, 18.0, 1300);
    }
    setHandoffSettling(true);
    if (handoffTimerRef.current !== null) {
      window.clearTimeout(handoffTimerRef.current);
    }
    handoffTimerRef.current = window.setTimeout(() => {
      handoffTimerRef.current = null;
      setHandoffSettling(false);
    }, 1150);
  }, []);

  const handleToggleFpv3dView = useCallback(() => {
    setFpv3dBuildings((prev) => !prev);
  }, []);

  const handleDiveComplete = useCallback(() => {
    setDiveActive(false);
    setDiveTelemetry(null);
    setHudCamera(latestCameraRef.current);
  }, []);

  useEffect(
    () => () => {
      if (hudMoveTimerRef.current !== null) {
        window.clearTimeout(hudMoveTimerRef.current);
      }
      if (handoffTimerRef.current !== null) {
        window.clearTimeout(handoffTimerRef.current);
      }
    },
    [],
  );

  const handleCameraChange = useCallback((next: MapCameraState) => {
    latestCameraRef.current = next;
    const rawRot = next.rotationDeg ?? next.rotation ?? 0;
    const rawPitch = next.pitchDeg ?? next.pitch ?? 0;
    const roundedRot = Math.round(rawRot * 2) / 2;
    const roundedPitch = Math.round(rawPitch * 2) / 2;
    setCompassPose((prev) =>
      prev.rotationDeg === roundedRot && prev.pitchDeg === roundedPitch
        ? prev
        : { rotationDeg: roundedRot, pitchDeg: roundedPitch },
    );
    if (droneHudActiveRef.current) {
      setHudCamera(next);
      setHudMoving(true);
      if (hudMoveTimerRef.current !== null) {
        window.clearTimeout(hudMoveTimerRef.current);
      }
      hudMoveTimerRef.current = window.setTimeout(() => {
        hudMoveTimerRef.current = null;
        setHudMoving(false);
      }, 170);
    }
  }, []);

  const handleUserMapInteraction = useCallback(() => {
    setLocateFollowing((prev) => resolveLocateFollowingState(prev, 'user_interaction'));
    onUserMapInteraction?.();
  }, [onUserMapInteraction]);

  // Enter locate-following state when startup auto-locate or external camera-centering locate resolves.
  useEffect(() => {
    if (!userLocation) {
      lastFollowLocKeyRef.current = null;
      return;
    }
    const key = `${userLocation.lng.toFixed(6)},${userLocation.lat.toFixed(6)},${Math.round(userLocation.accuracy)},${userLocation.seq ?? 0}`;
    if (lastFollowLocKeyRef.current !== key) {
      lastFollowLocKeyRef.current = key;
      if (!userLocation.skipCamera && !pickMode) {
        setLocateFollowing((prev) => resolveLocateFollowingState(prev, 'locate_centered'));
      }
    }
  }, [userLocation, pickMode]);

  const handleResetNorth = useCallback(() => {
    glassHaptics.snap();
    cameraRef.current?.resetNorth?.();
  }, []);

  const useLiveAmap = Boolean(mapConfig?.sdk && !sdkError);
  const isLayerControlActive = layerMenuOpen || layerMode !== 'vector' || airspaceSheetOpen;
  const sunActive = sunSheetOpen || sunPinned;
  const sunPlace = sunActive ? places.find(({ id }) => id === selectedPlaceId) : undefined;
  const mapBottomInset = mobileSunActive ? sunSheet.settledHeightPx : bottomInsetPx;
  const activeZoom = mapViewport?.zoom ?? latestCameraRef.current.zoom;

  const resolveCurrentVisibleSunAnchor = useCallback(
    (bottomInsetOverride?: number): AirspaceReferenceTarget => {
      const effectiveBottom = isMobile ? (bottomInsetOverride ?? mapBottomInset) : 0;
      const insets = {
        isMobile,
        rightInsetPx,
        bottomInsetPx: effectiveBottom,
        topInsetPx: isMobile && effectiveBottom > 0 ? 52 : 0,
      };
      const projected = cameraRef.current?.getVisibleCenterWgs?.(insets);
      const point =
        projected ??
        resolveVisibleMapCenterWgs84(
          {
            lng: mapViewport?.center.lng ?? latestCameraRef.current.wgsLng,
            lat: mapViewport?.center.lat ?? latestCameraRef.current.wgsLat,
          },
          mapViewport?.zoom ?? latestCameraRef.current.zoom,
          insets,
          latestCameraRef.current.rotationDeg ?? 0,
          useLiveAmap ? 256 : 512,
        );
      return {
        label: '地图选点',
        wgsLng: point.lng,
        wgsLat: point.lat,
      };
    },
    [isMobile, mapBottomInset, rightInsetPx, mapViewport?.center.lng, mapViewport?.center.lat, mapViewport?.zoom, useLiveAmap],
  );

  const hasValidCustomSunAnchor = Boolean(
    customSunAnchor && isValidWgs84(customSunAnchor.wgsLng, customSunAnchor.wgsLat),
  );
  const hasValidSunPlace = Boolean(
    sunPlace && isValidWgs84(sunPlace.coordinate.lng, sunPlace.coordinate.lat),
  );
  const isSunLockedToPlace = !hasValidCustomSunAnchor && hasValidSunPlace;

  const sunAnchor: AirspaceReferenceTarget = useMemo(() => {
    if (customSunAnchor && isValidWgs84(customSunAnchor.wgsLng, customSunAnchor.wgsLat)) {
      return customSunAnchor;
    }
    if (sunPlace && isValidWgs84(sunPlace.coordinate.lng, sunPlace.coordinate.lat)) {
      return {
        label: sunPlace.name,
        wgsLng: sunPlace.coordinate.lng,
        wgsLat: sunPlace.coordinate.lat,
      };
    }
    return resolveCurrentVisibleSunAnchor();
  }, [customSunAnchor, sunPlace, resolveCurrentVisibleSunAnchor]);

  const handleSelectPlace = useCallback(
    (placeId: string) => {
      setCustomSunAnchor(null);
      onSelectPlace(placeId);
    },
    [onSelectPlace],
  );

  const handleMapTap = useCallback(
    (coord: CoordinateInput) => {
      if (!sunSheetOpen || pickMode || droneHudActive) return;
      const wgs =
        coord.coordinateSystem === 'GCJ02'
          ? gcj02ToWgs84(coord.lng, coord.lat)
          : { lng: coord.lng, lat: coord.lat };
      if (!isValidWgs84(wgs.lng, wgs.lat)) return;
      glassHaptics.drop();
      setCustomSunAnchor({
        label: '地图选点',
        wgsLng: wgs.lng,
        wgsLat: wgs.lat,
      });
    },
    [sunSheetOpen, pickMode, droneHudActive],
  );

  const handleRecenterSunAnchor = useCallback(() => {
    glassHaptics.selection();
    setCustomSunAnchor(resolveCurrentVisibleSunAnchor());
  }, [resolveCurrentVisibleSunAnchor]);
  const pinnedSunOverlay = useMemo<MapSunOverlay | null>(() => {
    if (sunSheetOpen || !sunPinned || droneHudActive) return null;
    const { wgsLat, wgsLng } = sunAnchor;
    const day = sunCalendarDay(sunClock.day);
    const latitudeScale = Math.max(0.1, Math.cos((wgsLat * Math.PI) / 180));
    const radiusMeters = Math.min(100_000, (isMobile ? 420 : 480) * latitudeScale * 2 ** (14 - activeZoom));
    const daily = computeSunCompass(wgsLat, wgsLng, sunMinuteDate(day, 720), {
      utcOffsetMinutes: day.utcOffsetMinutes,
      radiusMeters,
    });
    const position = getSunPosition(wgsLat, wgsLng, sunMinuteDate(day, sunClock.minute));
    const rays = sunClock.minute === 720
      ? daily.overlay
      : buildSunOverlayGeometry({
          wgsLat,
          wgsLng,
          radiusMeters,
          currentAzimuthDeg: position.azimuthDeg,
          sunriseAzimuthDeg: null,
          sunsetAzimuthDeg: null,
        });
    return {
      geometry: {
        ...daily.overlay,
        sunRay: rays.sunRay,
        shadowRay: rays.shadowRay,
        shadowAzimuthDeg: rays.shadowAzimuthDeg,
      },
      isDaylight: position.isDaylight,
    };
  }, [sunSheetOpen, sunPinned, droneHudActive, sunAnchor, sunClock, isMobile, activeZoom]);

  const handleSunPinnedChange = useCallback(
    (next: boolean) => {
      setSunPinned(next);
      if (!next && !sunSheetOpen) {
        setSunOverlay(null);
      }
    },
    [sunSheetOpen],
  );

  const mapToolLayers = {
    vectorOverlays: airspace.vectorOverlays,
    rasterOverlays: airspace.rasterOverlays,
    overlayAttributions: airspace.overlayAttributions,
    onViewportChange: handleViewportChange,
    onTileError: airspace.onTileError,
    sunOverlay: droneHudActive ? null : sunSheetOpen ? sunOverlay : sunPinned ? pinnedSunOverlay : null,
  };

  const openAirspaceReference = useCallback(() => {
    const selected = selectedPlaceId ? places.find((p) => p.id === selectedPlaceId) : null;
    if (selected && !droneHudActiveRef.current) {
      setAirspaceTarget({
        label: `选中地点 · ${selected.name}`,
        wgsLng: selected.coordinate.lng,
        wgsLat: selected.coordinate.lat,
      });
    } else {
      setAirspaceTarget({
        label: droneHudActiveRef.current ? '当前取景中心' : '当前地图中心',
        wgsLng: latestCameraRef.current.wgsLng,
        wgsLat: latestCameraRef.current.wgsLat,
      });
    }
    closeSunSheet();
    setLayerMenuOpen(false);
    setAirspaceSheetOpen(true);
  }, [closeSunSheet, places, selectedPlaceId]);

  const toggleSunSheet = () => {
    glassHaptics.selection();
    setLayerMenuOpen(false);
    closeAirspaceSheet();
    if (sunSheetOpen) {
      closeSunSheet();
    } else {
      sunSheet.setSnap('half');
      const selected = selectedPlaceId ? places.find(({ id }) => id === selectedPlaceId) : undefined;
      if (selected && isValidWgs84(selected.coordinate.lng, selected.coordinate.lat)) {
        setCustomSunAnchor(null);
      } else if (!sunPinned || !customSunAnchor) {
        const halfBottom =
          isMobile && typeof window !== 'undefined'
            ? getMobileSnapHeights(window.innerHeight).half
            : 0;
        setCustomSunAnchor(resolveCurrentVisibleSunAnchor(halfBottom));
      }
      onSunSheetOpenChange(true);
    }
  };

  const handleReloadMap = useCallback(() => {
    resetAmapSdkCache();
    setSdkError(null);
    setOpenMapError(null);
    setMapReloadNonce((n) => n + 1);
  }, []);

  // Auto-recover map tiles/SDK when device network comes back online (CD-04)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOffline = () => {
      wasOfflineRef.current = true;
      setIsOffline(true);
    };
    const onOnline = () => {
      setIsOffline(false);
      if (wasOfflineRef.current || sdkErrorRef.current || openMapErrorRef.current) {
        wasOfflineRef.current = false;
        handleReloadMap();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      setIsOffline(!online);
      if (online && (wasOfflineRef.current || sdkErrorRef.current || openMapErrorRef.current)) {
        wasOfflineRef.current = false;
        handleReloadMap();
      }
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [handleReloadMap]);

  // Register map tools in the app's overlay back stack.
  useEffect(() => {
    if (!registerOverlayBackHandler) return;
    registerOverlayBackHandler(() => {
      if (airspaceSheetOpen) {
        closeAirspaceSheet();
        return true;
      }
      if (sunSheetOpen) {
        closeSunSheet();
        return true;
      }
      if (layerMenuOpen) {
        setLayerMenuOpen(false);
        return true;
      }
      return false;
    });
    return () => registerOverlayBackHandler(null);
  }, [registerOverlayBackHandler, airspaceSheetOpen, closeAirspaceSheet, sunSheetOpen, closeSunSheet, layerMenuOpen]);

  useEffect(() => {
    setSdkError(null);
    setOpenMapError(null);
  }, [mapConfig?.sdk?.key, mapConfig?.sdk?.securityProxyPath]);
  const pickSession = useRef({ mode: pickMode, label: pickBannerText, version: 0, onMapPick });
  const previous = pickSession.current;
  const changedPick = previous.mode !== pickMode || previous.label !== pickBannerText;
  pickSession.current = {
    mode: pickMode,
    label: pickBannerText,
    version: changedPick ? previous.version + 1 : previous.version,
    onMapPick,
  };

  useImperativeHandle(ref, () => ({
    flyTo: (lng, lat, zoom) => cameraRef.current?.flyTo(lng, lat, zoom),
    jumpTo: (lng, lat, zoom) => cameraRef.current?.jumpTo?.(lng, lat, zoom),
    easeZoomTo: (lng, lat, zoom, durationMs) =>
      cameraRef.current?.easeZoomTo?.(lng, lat, zoom, durationMs),
    setCamera3d: (options) => cameraRef.current?.setCamera3d?.(options),
    resetNorth: () => cameraRef.current?.resetNorth?.(),
    zoomIn: () => cameraRef.current?.zoomIn(),
    zoomOut: () => cameraRef.current?.zoomOut(),
    fitPlaces: (list) => cameraRef.current?.fitPlaces(list),
    fitCoordinates: (coords) => cameraRef.current?.fitCoordinates(coords),
  }));

  const handleLocate = useCallback(async () => {
    if (locating) return;
    const seq = ++locateSeqRef.current;
    const session = pickSession.current.version;
    const startedInPickMode = pickSession.current.mode;
    setLocating(true);
    if (externalUserLocation === undefined) {
      setInternalUserLocation(null);
    }
    try {
      const { coordinate, accuracy } = await getPreciseLocation();
      if (!mountedRef.current || locateSeqRef.current !== seq) return;
      const [lng, lat] = wgs84ToGcj02Display(coordinate.lng, coordinate.lat);
      if (externalUserLocation === undefined) {
        setInternalUserLocation({ lng, lat, accuracy, seq });
      }
      onUserLocationChange?.({ wgsLng: coordinate.lng, wgsLat: coordinate.lat, accuracy });
      const pickSessionStale = startedInPickMode && pickSession.current.version !== session;
      if (pickSession.current.mode && pickSession.current.version === session) {
        pickSession.current.onMapPick(coordinate);
      } else if (!pickSessionStale) {
        setLocateFollowing((prev) => resolveLocateFollowingState(prev, 'locate_centered'));
        glassHaptics.snap();
      }
      if (!pickSessionStale) {
        onLocateFeedback(`已定位，精度约 ${Math.ceil(accuracy)} 米`, 'info');
      }
    } catch (error) {
      if (!mountedRef.current || locateSeqRef.current !== seq) return;
      const pickSessionStale = startedInPickMode && pickSession.current.version !== session;
      if (!pickSessionStale) {
        glassHaptics.reject();
        onLocateFeedback(
          getFriendlyErrorMessage(error, '定位失败，请在地图上选点'),
          'error',
          isLocationSettingsError(error),
        );
      }
    } finally {
      if (mountedRef.current && locateSeqRef.current === seq) {
        setLocating(false);
      }
    }
  }, [externalUserLocation, locating, onLocateFeedback, onUserLocationChange]);

  const handleSdkError = useCallback((reason: string) => {
    setSdkError(reason);
  }, []);

  const resolvedMobileBottom =
    mobileControlsBottomPx !== undefined
      ? mobileControlsBottomPx
      : bottomInsetPx > 0
        ? Math.min(bottomInsetPx + 16, 440)
        : 92;

  const activeMobileControls = mobileSunActive
    ? { transform: sunControlsTransform, opacity: sunSheet.mapControlsOpacity }
    : mobileHomeControls;
  const toggleLayerMenu = () => {
    closeSunSheet();
    setLayerMenuOpen((open) => !open);
  };

  return (
    <div
      className="map-stage"
      data-map-layer={layerMode}
      data-dive-handoff={handoffSettling ? 'true' : undefined}
    >
      {mapConfig === null ? (
        <div className="map-surface" aria-label="地图初始化中" />
      ) : useLiveAmap && mapConfig.sdk ? (
        <AmapView
          key={`amap-${mapReloadNonce}`}
          ref={cameraRef}
          sdk={mapConfig.sdk}
          mapLayerMode={layerMode}
          glassEnabled={prefs.glassEnabled}
          fpv3dBuildings={fpv3dBuildings}
          places={places}
          selectedPlaceId={selectedPlaceId}
          basketIds={basketIds}
          pinnedPlaceIds={pinnedPlaceIds}
          {...mapToolLayers}
          pickMode={pickMode}
          draftPin={draftPin}
          userLocation={userLocation}
          suppressInitialPlacesFit={suppressInitialPlacesFit}
          onUserMapInteraction={handleUserMapInteraction}
          routeOverlay={routeOverlay}
          distanceOverlay={distanceOverlay}
          theme={theme}
          isMobile={isMobile}
          rightInsetPx={rightInsetPx}
          bottomInsetPx={mapBottomInset}
          onSelectPlace={handleSelectPlace}
          onClearSelection={onClearSelection}
          onMapPick={onMapPick}
          onMapTap={handleMapTap}
          onScaleChange={setScaleLabel}
          onCameraChange={handleCameraChange}
          onSdkError={handleSdkError}
        />
      ) : (
        <OpenMapView
          key={openMapError ? `open-${mapReloadNonce}` : 'open-live'}
          ref={cameraRef}
          mapLayerMode={layerMode}
          glassEnabled={prefs.glassEnabled}
          droneHudActive={droneHudActive}
          reloadNonce={mapReloadNonce}
          initialCenterWgs={{
            lng: latestCameraRef.current.wgsLng,
            lat: latestCameraRef.current.wgsLat,
            zoom: latestCameraRef.current.zoom,
          }}
          places={places}
          selectedPlaceId={selectedPlaceId}
          basketIds={basketIds}
          pinnedPlaceIds={pinnedPlaceIds}
          {...mapToolLayers}
          pickMode={pickMode}
          draftPin={draftPin}
          userLocation={userLocation}
          suppressInitialPlacesFit={suppressInitialPlacesFit}
          onUserMapInteraction={handleUserMapInteraction}
          routeOverlay={routeOverlay}
          distanceOverlay={distanceOverlay}
          theme={theme}
          isMobile={isMobile}
          rightInsetPx={rightInsetPx}
          bottomInsetPx={mapBottomInset}
          onSelectPlace={handleSelectPlace}
          onClearSelection={onClearSelection}
          onMapPick={onMapPick}
          onMapTap={handleMapTap}
          onScaleChange={setScaleLabel}
          onCameraChange={handleCameraChange}
          onLoadError={setOpenMapError}
          onOpenKeyGuide={onOpenKeyGuide}
        />
      )}

      {!droneHudActive && (sdkError || openMapError || isOffline) && (
        <div className="map-reload-banner ya-glass-strong" data-glass-tier="veil" role="status">
          <WifiOff size={14} strokeWidth={2} className="map-reload-ico" aria-hidden="true" />
          <span className="map-reload-msg">
            {isOffline
              ? '当前处于离线状态，联网后将自动恢复底图'
              : sdkError || openMapError || '底图加载异常，请尝试重新加载'}
          </span>
          <button
            type="button"
            className="map-reload-btn"
            onClick={() => {
              glassHaptics.selection();
              handleReloadMap();
            }}
          >
            <RefreshCw size={12} strokeWidth={2.2} />
            <span>重新加载地图</span>
          </button>
        </div>
      )}

      {diveActive && (
        <Suspense fallback={<div className="earth-dive-stage earth-dive-fallback" aria-hidden="true" />}>
          <LazyEarthDiveIntro
            targetWgs={diveTargetWgs}
            onTelemetry={setDiveTelemetry}
            onHandoffStart={handleDiveHandoffStart}
            onComplete={handleDiveComplete}
          />
        </Suspense>
      )}

      <AnimatePresence>
        {droneHudActive && onExitDroneHud && (
          <DroneHudOverlay
            camera={hudCamera}
            isMoving={hudMoving}
            scaleLabel={scaleLabel}
            mapLayerMode={layerMode}
            theme={theme}
            userWgsCoord={userWgsCoord}
            diveActive={diveActive}
            diveTelemetry={diveTelemetry}
            handoffSettling={handoffSettling}
            is3dBuildings={fpv3dBuildings}
            onToggle3dView={useLiveAmap ? handleToggleFpv3dView : undefined}
            onToggleSatellite={() => {
              setFpv3dBuildings(false);
              setLayerMode((prev) => (prev === 'satellite' ? 'vector' : 'satellite'));
            }}
            onOpenAirspaceReference={openAirspaceReference}
            onDropPin={onMapPick}
            onNotify={onLocateFeedback}
            onExit={onExitDroneHud}
          />
        )}
      </AnimatePresence>

      {/* Pick-location top hint pill */}
      {pickMode && (
        <div className="map-pick-banner ya-glass-strong" data-glass-tier="dew">
          <span className="ya-dot ember" />
          <span>{pickBannerText || '点击地图任意位置落针'}</span>
          <button
            type="button"
            className="ya-btn ya-btn-ghost ya-btn-sm"
            onClick={onCancelPickMode}
          >
            取消
          </button>
        </div>
      )}

      {/* Persistent sun-compass indicator capsule (when pinned & drawer closed) */}
      {!sunSheetOpen && sunPinned && !droneHudActive && !pickMode && (
        <div className="map-sun-pinned-pill-wrap">
          <div className="map-sun-pinned-pill ya-glass-strong" data-glass-tier="dew" role="status">
            <button
              type="button"
              className="map-sun-pinned-open"
              onClick={toggleSunSheet}
              aria-label="打开光影罗盘管理常驻日出日落朝向"
            >
              <Sun size={14} strokeWidth={2.1} aria-hidden="true" />
              <span className="map-sun-pinned-label">光影常驻 · {sunAnchor.label}</span>
            </button>
            <button
              type="button"
              className="map-sun-pinned-close"
              aria-label="关闭常驻光影"
              title="关闭常驻光影"
              onClick={() => {
                glassHaptics.selection();
                handleSunPinnedChange(false);
              }}
            >
              <X size={13} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      )}

      {/* Auto-appearing Apple Maps compass capsule when rotated or pitched */}
      {!(isMobile && hideMobileControls) && (
        <motion.div
          className={`v14-compass-wrap ${isMobile ? 'mobile' : 'desktop'}`}
          style={
            isMobile
              ? {
                  bottom: activeMobileControls?.transform
                    ? 'calc(14px + env(safe-area-inset-bottom))'
                    : activeMobileControls?.bottom ??
                      `calc(${resolvedMobileBottom}px + env(safe-area-inset-bottom))`,
                  transform: activeMobileControls?.transform,
                  opacity: activeMobileControls?.opacity,
                  visibility: mobileSunActive ? sunControlsVisibility : 'visible',
                }
              : { right: rightInsetPx + 22 }
          }
        >
          <AnimatePresence>
            {shouldShowMapCompass(
              compassPose.rotationDeg,
              compassPose.pitchDeg,
              droneHudActive,
            ) && (
              <motion.button
                type="button"
                className="v14-compass-btn"
                data-glass-tier="dew"
                onClick={handleResetNorth}
                title="回正正北"
                aria-label="回正正北"
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72, y: 6 }}
                transition={reduceMotion ? { duration: 0.01 } : GLASS_SPRING}
              >
                <svg
                  className="v14-compass-dial"
                  viewBox="0 0 32 32"
                  aria-hidden="true"
                  style={{ transform: `rotate(${-compassPose.rotationDeg}deg)` }}
                >
                  <circle className="v14-compass-ring" cx="16" cy="16" r="13.2" />
                  <polygon className="v14-compass-north" points="16,5.2 19.2,16 12.8,16" />
                  <polygon className="v14-compass-south" points="16,26.8 19.2,16 12.8,16" />
                  <circle className="v14-compass-pivot" cx="16" cy="16" r="2.2" />
                </svg>
              </motion.button>
            )}
          </AnimatePresence>
        </motion.div>
      )}

      {/* Mobile: unified vertical glass capsule */}
      {isMobile ? (
        !hideMobileControls && !droneHudActive && (
          <motion.div
            className="am-map-fab-stack"
            data-tour="map-controls"
            data-glass-host=""
            data-follows-home-sheet={activeMobileControls ? '' : undefined}
            data-home-translate={activeMobileControls?.transform ? '' : undefined}
            style={{
              bottom: activeMobileControls?.transform
                ? 'calc(14px + env(safe-area-inset-bottom))'
                : activeMobileControls?.bottom ?? `calc(${resolvedMobileBottom}px + env(safe-area-inset-bottom))`,
              transform: activeMobileControls?.transform,
              opacity: activeMobileControls?.opacity,
              visibility: mobileSunActive ? sunControlsVisibility : 'visible',
            }}
          >
            <LiquidGlassLayer tier="prism" live={false} sharedScene />
            <button
              type="button"
              className={`am-map-fab-btn ${isLayerControlActive ? 'active' : ''}`}
              onClick={toggleLayerMenu}
              title="地图模式"
              aria-label="地图模式"
            >
              <MapIcon size={19} strokeWidth={1.85} />
            </button>
            <span className="am-map-fab-divider" aria-hidden="true" />
            <button
              type="button"
              className={`am-map-fab-btn ${sunSheetOpen || sunPinned ? 'active' : ''}`}
              onClick={toggleSunSheet}
              title="光影罗盘"
              aria-label="光影罗盘"
              aria-expanded={sunSheetOpen}
              aria-controls={sunSheetOpen ? 'coco-sun-sheet' : undefined}
            >
              <Sun size={19} strokeWidth={1.85} />
            </button>
            <span className="am-map-fab-divider" aria-hidden="true" />
            <button
              type="button"
              className={`am-map-fab-btn locate ${userLocation ? 'located' : ''} ${locateFollowing ? 'following' : ''}`}
              onClick={handleLocate}
              disabled={locating}
              aria-pressed={locateFollowing}
              title="定位到当前位置"
              aria-label="定位到当前位置"
            >
              {locating ? (
                <span className="ya-breathe" />
              ) : (
                <Navigation
                  size={18}
                  strokeWidth={2}
                  fill={locateFollowing ? 'currentColor' : 'none'}
                />
              )}
            </button>
          </motion.div>
        )
      ) : !droneHudActive ? (
        /* Desktop: bottom-left floating controls */
        <div className="map-controls desktop" data-tour="map-controls">
          <Magnetic>
            <button
              type="button"
              data-glass-tier="dew"
              className={`map-ctrl-btn ya-glass-strong locate ${locateFollowing ? 'following' : ''}`}
              onClick={handleLocate}
              disabled={locating}
              aria-pressed={locateFollowing}
              title="定位到当前位置"
              aria-label="定位到当前位置"
            >
              {locating ? (
                <span className="ya-breathe" />
              ) : locateFollowing ? (
                <Navigation size={17} strokeWidth={2} fill="currentColor" />
              ) : (
                <Crosshair size={18} strokeWidth={1.75} />
              )}
            </button>
          </Magnetic>

          <div className="map-ctrl-layer-wrap">
            <Magnetic>
              <button
                type="button"
                data-glass-tier="dew"
                className={`map-ctrl-btn ya-glass-strong ${isLayerControlActive ? 'active' : ''}`}
                onClick={toggleLayerMenu}
                title="地图模式"
                aria-label="切换地图模式"
              >
                <Layers size={18} strokeWidth={1.75} />
              </button>
            </Magnetic>

            <AnimatePresence>
              {layerMenuOpen && (
                <motion.div
                  data-glass-tier="veil"
                  className="map-layer-popover ya-glass-strong from-left"
                  style={{ transformOrigin: 'left bottom' }}
                  initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.86 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.08 } }
                      : {
                          opacity: 0,
                          scale: 0.86,
                          transition: { ...GLASS_SPRING, opacity: { duration: 0.14 } },
                        }
                  }
                  transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
                >
                  <div className="layer-pop-head">地图模式</div>
                  <button
                    type="button"
                    className={`layer-option ${layerMode === 'vector' ? 'selected' : ''}`}
                    onClick={() => {
                      if (layerMode !== 'vector') glassHaptics.selection();
                      setLayerMode('vector');
                      setLayerMenuOpen(false);
                    }}
                  >
                    <MapIcon size={15} strokeWidth={1.75} />
                    <span>标准底图</span>
                  </button>
                  <button
                    type="button"
                    className={`layer-option ${layerMode === 'traffic' ? 'selected' : ''}`}
                    onClick={() => {
                      if (layerMode !== 'traffic') glassHaptics.selection();
                      setLayerMode('traffic');
                      setLayerMenuOpen(false);
                    }}
                  >
                    <Activity size={15} strokeWidth={1.75} />
                    <span>{useLiveAmap ? '实时路况' : '路况 · 高德'}</span>
                  </button>
                  <button
                    type="button"
                    className={`layer-option ${layerMode === 'satellite' ? 'selected' : ''}`}
                    onClick={() => {
                      if (layerMode !== 'satellite') glassHaptics.selection();
                      setLayerMode('satellite');
                      setLayerMenuOpen(false);
                    }}
                  >
                    <Satellite size={15} strokeWidth={1.75} />
                    <span>{useLiveAmap ? '卫星影像' : '卫星 · 高德'}</span>
                  </button>
                  <button
                    type="button"
                    className="map-airspace-option map-airspace-entry-btn"
                    onClick={() => {
                      glassHaptics.selection();
                      openAirspaceReference();
                    }}
                  >
                    <span className="map-airspace-icon-wrap" aria-hidden="true">
                      <svg
                        className="map-airspace-drone-icon"
                        width="19"
                        height="19"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M9 9 6 6M15 9l3-3M9 15l-3 3m9-3 3 3" />
                        <circle cx="5" cy="5" r="3" />
                        <circle cx="19" cy="5" r="3" />
                        <circle cx="5" cy="19" r="3" />
                        <circle cx="19" cy="19" r="3" />
                        <rect x="9" y="8" width="6" height="8" rx="3" />
                      </svg>
                    </span>
                    <span className="map-airspace-copy">
                      <span className="map-airspace-title">飞行空域参考</span>
                      <span className="map-airspace-sub">查适飞空域与叠加图层</span>
                    </span>
                    <ChevronRight size={14} strokeWidth={2} className="am-muted-chevron" />
                  </button>
                  {!useLiveAmap && onOpenKeyGuide && (
                    <div className="layer-pop-foot">
                      <button
                        type="button"
                        className="am-map-mode-guide-link layer-pop-guide-link"
                        onClick={() => {
                          glassHaptics.selection();
                          setLayerMenuOpen(false);
                          onOpenKeyGuide();
                        }}
                      >
                        <span>配置高德 Key（支持卫星与路况）</span>
                        <ChevronRight size={13} strokeWidth={2} />
                      </button>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <Magnetic>
            <button
              type="button"
              data-glass-tier="dew"
              className={`map-ctrl-btn ya-glass-strong ${sunSheetOpen || sunPinned ? 'active' : ''}`}
              onClick={toggleSunSheet}
              title="光影罗盘"
              aria-label="光影罗盘"
              aria-expanded={sunSheetOpen}
              aria-controls={sunSheetOpen ? 'coco-sun-sheet' : undefined}
            >
              <Sun size={18} strokeWidth={1.75} />
            </button>
          </Magnetic>

          <div className="map-zoom-group ya-glass-strong" data-glass-tier="dew">
            <button
              type="button"
              className="map-zoom-btn"
              onClick={() => cameraRef.current?.zoomIn()}
              title="放大"
              aria-label="放大"
            >
              <Plus size={17} strokeWidth={1.75} />
            </button>
            <div className="map-zoom-divider" />
            <button
              type="button"
              className="map-zoom-btn"
              onClick={() => cameraRef.current?.zoomOut()}
              title="缩小"
              aria-label="缩小"
            >
              <Minus size={17} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      ) : null}

      {/* Mobile Map Mode Bottom Sheet */}
      {isMobile && (
        <MapModeSheet
          open={layerMenuOpen}
          mode={layerMode}
          theme={theme}
          useLiveAmap={useLiveAmap}
          onOpenAirspaceReference={openAirspaceReference}
          onSelect={setLayerMode}
          onClose={() => setLayerMenuOpen(false)}
          onOpenKeyGuide={onOpenKeyGuide}
        />
      )}

      <AirspaceReferenceSheet
        open={airspaceSheetOpen}
        isMobile={isMobile}
        target={airspaceTarget}
        overlays={airspace}
        onNotify={(msg, tone) => onLocateFeedback(msg, tone === 'error' ? 'error' : 'info')}
        onClose={closeAirspaceSheet}
      />
      {sunSheetOpen && (
        <SunCompassSheet
          anchor={sunAnchor}
          zoom={activeZoom}
          rightInsetPx={rightInsetPx}
          mobileSheet={isMobile ? sunSheet : undefined}
          clock={sunClock}
          onClockChange={setSunClock}
          pinned={sunPinned}
          onPinnedChange={handleSunPinnedChange}
          onRecenterAnchor={isSunLockedToPlace ? undefined : handleRecenterSunAnchor}
          onOverlayChange={setSunOverlay}
          onClose={closeSunSheet}
        />
      )}

      {/* Bottom-left scale bar (desktop) */}
      {!isMobile && !droneHudActive && (
        <div className="map-bottom-meta">
          <div className="map-scale-bar">
            <span className="map-scale-text ya-mono">{scaleLabel}</span>
            <span className="map-scale-line" />
          </div>
        </div>
      )}
    </div>
  );
});
