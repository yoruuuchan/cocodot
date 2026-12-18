// SPDX-License-Identifier: AGPL-3.0-only
import {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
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
  Orbit,
  Plus,
  RefreshCw,
  Satellite,
  Sun,
  WifiOff,
} from 'lucide-react';
import { getFriendlyErrorMessage, isLocationSettingsError } from '../../api/client';
import type { CoordinateInput, MapConfig, MapLayerMode, PlaceSummary } from '../../api/types';
import { resetAmapSdkCache } from '../../local/amapSdk';
import { isValidWgs84 } from '../../local/coords';
import '../../styles/v13-map-tools.css';
import { useAppPreferences } from '../../utils/appPreferences';
import { wgs84ToGcj02Display } from '../../utils/format';
import { fpvHaptics, glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { getPreciseLocation } from '../../utils/location';
import { Magnetic } from '../glass/Magnetic';
import { LiquidGlassLayer } from '../glass/LiquidGlassLayer';
import { useMobileSnapSheet } from '../mobile/useMobileSnapSheet';
import {
  AirspaceReferenceSheet,
  type AirspaceReferenceTarget,
} from './AirspaceReferenceSheet';
import { AmapView } from './AmapView';
import { DroneHudOverlay, requestFpvGyroPermission } from './DroneHudOverlay';
import type { EarthDiveTelemetry } from './EarthDiveIntro';

const LazyEarthDiveIntro = lazy(() =>
  import('./EarthDiveIntro').then((m) => ({ default: m.EarthDiveIntro })),
);

export function preloadEarthDiveBundle(): void {
  void import('./EarthDiveIntro').then((m) => m.preloadEarthDiveAssets());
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
import { SunCompassSheet } from './SunCompassSheet';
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
  onActivateDroneHud?: () => void;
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
    onActivateDroneHud,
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
  const [userLocation, setUserLocation] = useState<MapUserLocation | null>(null);
  const [layerMenuOpen, setLayerMenuOpen] = useState(false);
  const [layerMode, setLayerMode] = useState<MapLayerMode>('vector');
  const [airspaceSheetOpen, setAirspaceSheetOpen] = useState(false);
  const mobileSunActive = isMobile && sunSheetOpen;
  const sunSheet = useMobileSnapSheet(mobileSunActive);
  const sunControlsTransform = useTransform(sunSheet.liftPx, (lift) => `translate3d(0, ${-lift}px, 0)`);
  const sunControlsVisibility = useTransform(sunSheet.mapControlsOpacity, (opacity) => opacity === 0 ? 'hidden' : 'visible');
  const [sunOverlay, setSunOverlay] = useState<MapSunOverlay | null>(null);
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
    if (!sunSheetOpen) setSunOverlay(null);
  }, [sunSheetOpen]);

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

  const useLiveAmap = Boolean(mapConfig?.sdk && !sdkError);
  const isLayerControlActive = layerMenuOpen || layerMode !== 'vector' || airspaceSheetOpen;
  const mapToolLayers = {
    vectorOverlays: airspace.vectorOverlays,
    rasterOverlays: airspace.rasterOverlays,
    overlayAttributions: airspace.overlayAttributions,
    onViewportChange: handleViewportChange,
    onTileError: airspace.onTileError,
    sunOverlay: sunSheetOpen ? sunOverlay : null,
  };
  const sunPlace = sunSheetOpen ? places.find(({ id }) => id === selectedPlaceId) : undefined;
  const sunAnchor = sunPlace && isValidWgs84(sunPlace.coordinate.lng, sunPlace.coordinate.lat)
    ? { label: sunPlace.name, wgsLng: sunPlace.coordinate.lng, wgsLat: sunPlace.coordinate.lat }
    : {
        label: '当前地图中心',
        wgsLng: mapViewport?.center.lng ?? latestCameraRef.current.wgsLng,
        wgsLat: mapViewport?.center.lat ?? latestCameraRef.current.wgsLat,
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

  const activateDroneHud = useCallback(() => {
    if (!onActivateDroneHud) return;
    setLayerMenuOpen(false);
    closeSunSheet();
    closeAirspaceSheet();
    if (isMobile) {
      void requestFpvGyroPermission();
    }
    onActivateDroneHud();
  }, [closeAirspaceSheet, closeSunSheet, isMobile, onActivateDroneHud]);

  const toggleSunSheet = () => {
    glassHaptics.selection();
    setLayerMenuOpen(false);
    closeAirspaceSheet();
    if (sunSheetOpen) {
      closeSunSheet();
    } else {
      sunSheet.setSnap('half');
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
    setUserLocation(null);
    try {
      const { coordinate, accuracy } = await getPreciseLocation();
      if (!mountedRef.current || locateSeqRef.current !== seq) return;
      const [lng, lat] = wgs84ToGcj02Display(coordinate.lng, coordinate.lat);
      setUserLocation({ lng, lat, accuracy });
      onUserLocationChange?.({ wgsLng: coordinate.lng, wgsLat: coordinate.lat, accuracy });
      const pickSessionStale = startedInPickMode && pickSession.current.version !== session;
      if (pickSession.current.mode && pickSession.current.version === session) {
        pickSession.current.onMapPick(coordinate);
      } else if (!pickSessionStale) {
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
  }, [locating, onLocateFeedback, onUserLocationChange]);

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
  const mapBottomInset = mobileSunActive ? sunSheet.settledHeightPx : bottomInsetPx;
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
          routeOverlay={routeOverlay}
          distanceOverlay={distanceOverlay}
          theme={theme}
          isMobile={isMobile}
          rightInsetPx={rightInsetPx}
          bottomInsetPx={mapBottomInset}
          onSelectPlace={onSelectPlace}
          onClearSelection={onClearSelection}
          onMapPick={onMapPick}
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
          routeOverlay={routeOverlay}
          distanceOverlay={distanceOverlay}
          theme={theme}
          isMobile={isMobile}
          rightInsetPx={rightInsetPx}
          bottomInsetPx={mapBottomInset}
          onSelectPlace={onSelectPlace}
          onClearSelection={onClearSelection}
          onMapPick={onMapPick}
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
              visibility: mobileSunActive ? sunControlsVisibility : undefined,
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
              className={`am-map-fab-btn ${sunSheetOpen ? 'active' : ''}`}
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
              className={`am-map-fab-btn locate ${userLocation ? 'located' : ''}`}
              onClick={handleLocate}
              disabled={locating}
              title="定位到当前位置"
              aria-label="定位到当前位置"
            >
              {locating ? (
                <span className="ya-breathe" />
              ) : (
                <Navigation size={18} strokeWidth={2} />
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
              className="map-ctrl-btn ya-glass-strong"
              onClick={handleLocate}
              disabled={locating}
              title="定位到当前位置"
              aria-label="定位到当前位置"
            >
              {locating ? (
                <span className="ya-breathe" />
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
                      <span className="map-airspace-sub">官方核验与地图叠层</span>
                    </span>
                    <ChevronRight size={14} strokeWidth={2} className="am-muted-chevron" />
                  </button>
                  {onActivateDroneHud && (
                    <button
                      type="button"
                      className="map-airspace-option map-airspace-entry-btn"
                      onClick={() => {
                        glassHaptics.selection();
                        activateDroneHud();
                      }}
                    >
                      <span className="map-airspace-icon-wrap" aria-hidden="true">
                        <Orbit size={19} strokeWidth={1.85} className="map-airspace-drone-icon" />
                      </span>
                      <span className="map-airspace-copy">
                        <span className="map-airspace-title">3D 俯瞰取景</span>
                        <span className="map-airspace-sub">高空视角预演机位与纵深，随时可退出</span>
                      </span>
                      <ChevronRight size={14} strokeWidth={2} className="am-muted-chevron" />
                    </button>
                  )}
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
              className={`map-ctrl-btn ya-glass-strong ${sunSheetOpen ? 'active' : ''}`}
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
          useLiveAmap={useLiveAmap}
          onOpenAirspaceReference={openAirspaceReference}
          onActivateDroneHud={onActivateDroneHud ? activateDroneHud : undefined}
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
          zoom={mapViewport?.zoom ?? latestCameraRef.current.zoom}
          rightInsetPx={rightInsetPx}
          mobileSheet={isMobile ? sunSheet : undefined}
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
