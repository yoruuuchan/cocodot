// SPDX-License-Identifier: AGPL-3.0-only
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { AmapSdk, CoordinateInput, MapLayerMode, PlaceSummary } from '../../api/types';
import { loadAmapSdk } from '../../local/amapSdk';
import { gcj02ToWgs84, isValidWgs84 } from '../../local/coords';
import { glassHaptics } from '../../utils/glassHaptics';
import {
  createGlassBackdropRefresh,
  MAP_BACKDROP_SETTLE_DELAYS,
} from '../liquid-glass/backdrop-refresh';
import { setGlassSharedSceneCanvas } from '../liquid-glass/engine';
import { getAmapWebglOptions } from './amapPerfFlags';
import { createAmapToolLayers } from './amapToolLayers';
import type { MapCamera3dOptions, MapCameraHandle, MapCanvasCommonProps } from './FallbackCanvasMap';
import { MapSourceAttribution } from './MapSourceAttribution';
import { resolveRoutePath } from './mapToolGeometry';
import { buildPlacePinElement } from './markerStyle';

interface AmapViewProps extends MapCanvasCommonProps {
  sdk: AmapSdk;
  mapLayerMode: MapLayerMode;
  glassEnabled?: boolean;
  fpv3dBuildings?: boolean;
  onSdkError: (reason: string) => void;
  onGeolocateResult?: (coord: CoordinateInput) => void;
}

export function resolveAmapMapStyle(theme: 'akari' | 'yoru', fpv3dBuildings = false): string {
  if (fpv3dBuildings) return 'amap://styles/dark';
  return theme === 'yoru' ? 'amap://styles/darkblue' : 'amap://styles/normal';
}

/**
 * Shift a GCJ-02 camera center so the visual target lands in the center of the unobstructed map
 * viewport (above the mobile bottom sheet or left of the desktop right drawer).
 */
export function offsetGcjCenterForInsets(
  lng: number,
  lat: number,
  zoom: number,
  insets: { isMobile: boolean; rightInsetPx: number; bottomInsetPx: number },
): [number, number] {
  const safeLat = Math.max(-85, Math.min(85, lat));
  const cosLat = Math.max(0.1, Math.cos((safeLat * Math.PI) / 180));
  const metersPerPx = (156543.03392 * cosLat) / Math.pow(2, zoom);
  let targetLng = lng;
  let targetLat = safeLat;
  if (insets.isMobile && insets.bottomInsetPx > 0) {
    // Shift camera center south so the target dot sits higher in the visible top area.
    const deltaLat = ((insets.bottomInsetPx / 2) * metersPerPx) / 111320;
    targetLat = Math.max(-85, safeLat - deltaLat);
  } else if (!insets.isMobile && insets.rightInsetPx > 0) {
    // Shift camera center east so the target dot sits left of the desktop side panel.
    const deltaLng = ((insets.rightInsetPx / 2) * metersPerPx) / (111320 * cosLat);
    targetLng = lng + deltaLng;
  }
  return [targetLng, targetLat];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeScaleFromMap(map: any): string {
  try {
    const zoom = map.getZoom();
    const center = map.getCenter();
    const lat = center ? center.getLat() : 29.55;
    const metersPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
    const raw = metersPerPx * 84;
    const steps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
    let best = steps[0];
    for (const s of steps) {
      if (s <= raw * 1.25) best = s;
    }
    return best >= 1000 ? `${best / 1000} km` : `${best} m`;
  } catch {
    return '1 km';
  }
}

export const AmapView = forwardRef<MapCameraHandle, AmapViewProps>(function AmapView(
  {
    sdk,
    mapLayerMode,
    glassEnabled = true,
    fpv3dBuildings = false,
    places,
    selectedPlaceId,
    basketIds,
    pinnedPlaceIds,
    pickMode,
    draftPin,
    userLocation,
    suppressInitialPlacesFit = false,
    routeOverlay,
    distanceOverlay,
    vectorOverlays,
    rasterOverlays,
    overlayAttributions,
    sunOverlay,
    theme,
    isMobile,
    rightInsetPx,
    bottomInsetPx,
    onSelectPlace,
    onClearSelection,
    onMapPick,
    onMapTap,
    onScaleChange,
    onCameraChange,
    onUserMapInteraction,
    onViewportChange,
    onTileError,
    onSdkError,
  },
  ref,
) {
  const { key: sdkKey, version: sdkVersion, securityProxyPath } = sdk;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<any>(null);
  const toolLayersRef = useRef<ReturnType<typeof createAmapToolLayers> | null>(null);
  const clusterRef = useRef<any>(null);
  const selectedMarkerRef = useRef<any>(null);
  const draftMarkerRef = useRef<any>(null);
  const userOverlaysRef = useRef<any[]>([]);
  const routeOverlaysRef = useRef<any[]>([]);
  const distanceOverlaysRef = useRef<any[]>([]);
  const satelliteLayerRef = useRef<any>(null);
  const roadNetLayerRef = useRef<any>(null);
  const trafficLayerRef = useRef<any>(null);
  const lastViewRef = useRef<{ center: [number, number]; zoom: number } | null>(null);
  const hasFittedRef = useRef(false);
  const userInteractedRef = useRef(false);
  const lastLocatedKeyRef = useRef<string | null>(null);
  const initialUserLocRef = useRef(userLocation);
  initialUserLocRef.current = userLocation;
  const suppressFitRef = useRef(suppressInitialPlacesFit);
  suppressFitRef.current = suppressInitialPlacesFit;
  const backdropRefresh = useMemo(() => createGlassBackdropRefresh(MAP_BACKDROP_SETTLE_DELAYS, true), []);

  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  const insetRef = useRef({ isMobile, rightInsetPx, bottomInsetPx });
  insetRef.current = { isMobile, rightInsetPx, bottomInsetPx };
  const callbacksRef = useRef({
    onSelectPlace,
    onClearSelection,
    onMapPick,
    onMapTap,
    onScaleChange,
    onCameraChange,
    onUserMapInteraction,
    onViewportChange,
    onTileError,
  });
  callbacksRef.current = {
    onSelectPlace,
    onClearSelection,
    onMapPick,
    onMapTap,
    onScaleChange,
    onCameraChange,
    onUserMapInteraction,
    onViewportChange,
    onTileError,
  };

  useImperativeHandle(ref, () => ({
    flyTo: (lng: number, lat: number, zoom?: number) => {
      if (!map) return;
      const targetZoom = zoom ?? Math.max(map.getZoom(), 14.2);
      map.setZoomAndCenter(targetZoom, [lng, lat], true);
      const { isMobile: mob, rightInsetPx: rIn, bottomInsetPx: bIn } = insetRef.current;
      if (!mob && rIn > 0) {
        map.panBy(-Math.round(rIn / 2), 0, 220);
      } else if (mob && bIn > 0) {
        map.panBy(0, -Math.round(bIn / 2), 220);
      }
    },
    jumpTo: (lng: number, lat: number, zoom: number) => {
      if (!map) return;
      map.setZoomAndCenter(zoom, [lng, lat], true);
    },
    easeZoomTo: (lng: number, lat: number, zoom: number, durationMs = 950) => {
      if (!map) return;
      map.setZoomAndCenter(zoom, [lng, lat], false, durationMs);
    },
    setCamera3d: (options: MapCamera3dOptions) => {
      if (!map) return;
      const immediate = Boolean(options.immediate);
      const durationMs = options.durationMs ?? 950;
      if (
        options.lng !== undefined &&
        options.lat !== undefined &&
        options.zoom !== undefined
      ) {
        map.setZoomAndCenter(options.zoom, [options.lng, options.lat], immediate, durationMs);
      } else if (options.zoom !== undefined) {
        map.setZoom(options.zoom, immediate, durationMs);
      }
      if (options.pitch !== undefined && typeof map.setPitch === 'function') {
        map.setPitch(options.pitch, immediate, durationMs);
      }
      if (options.rotation !== undefined && typeof map.setRotation === 'function') {
        map.setRotation(options.rotation, immediate, durationMs);
      }
    },
    resetNorth: () => {
      if (!map) return;
      const reduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const durationMs = reduced ? 0 : 420;
      if (typeof map.setRotation === 'function') {
        map.setRotation(0, reduced, durationMs);
      }
      if (typeof map.setPitch === 'function') {
        map.setPitch(0, reduced, durationMs);
      }
    },
    getVisibleCenterWgs: (insets) => {
      const el = containerRef.current;
      const AMap = window.AMap;
      if (!map || !el || !AMap?.Pixel || typeof map.containerToLngLat !== 'function') return null;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width <= 0 || height <= 0) return null;
      const top = insets.topInsetPx ?? 0;
      const right = insets.isMobile ? 0 : insets.rightInsetPx;
      const bottom = insets.isMobile ? insets.bottomInsetPx : 0;
      const x = Math.max(0, Math.min(width, (width - right) / 2));
      const y = Math.max(0, Math.min(height, top + Math.max(0, height - top - bottom) / 2));
      try {
        const gcj = map.containerToLngLat(new AMap.Pixel(x, y));
        if (!gcj || typeof gcj.getLng !== 'function' || typeof gcj.getLat !== 'function') return null;
        const wgs = gcj02ToWgs84(gcj.getLng(), gcj.getLat());
        return isValidWgs84(wgs.lng, wgs.lat) ? wgs : null;
      } catch {
        return null;
      }
    },
    zoomIn: () => {
      map?.zoomIn();
    },
    zoomOut: () => {
      map?.zoomOut();
    },
    fitPlaces: (list: PlaceSummary[]) => {
      const AMap = window.AMap;
      if (!map || !AMap || list.length === 0) return;
      if (list.length === 1) {
        const c = list[0].amapCoordinate;
        map.setZoomAndCenter(14.5, [c.lng, c.lat]);
        return;
      }
      const lngs = list.map((p) => p.amapCoordinate.lng);
      const lats = list.map((p) => p.amapCoordinate.lat);
      const bounds = new AMap.Bounds(
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      );
      const { isMobile: mob, rightInsetPx: rIn, bottomInsetPx: bIn } = insetRef.current;
      map.setBounds(bounds, false, [90, mob ? 72 : rIn + 90, mob ? bIn + 80 : 90, 90]);
    },
    fitCoordinates: (coords: Array<{ lng: number; lat: number }>) => {
      const AMap = window.AMap;
      if (!map || !AMap || coords.length === 0) return;
      if (coords.length === 1) {
        map.setZoomAndCenter(14.5, [coords[0].lng, coords[0].lat]);
        return;
      }
      const lngs = coords.map((p) => p.lng);
      const lats = coords.map((p) => p.lat);
      const bounds = new AMap.Bounds(
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      );
      const { isMobile: mob, rightInsetPx: rIn, bottomInsetPx: bIn } = insetRef.current;
      map.setBounds(bounds, false, [90, mob ? 72 : rIn + 90, mob ? bIn + 80 : 90, 90]);
    },
  }));

  // Initialize Amap instance
  useEffect(() => {
    let cancelled = false;
    let instance: any;
    let pressTimer: number | null = null;
    let pressMoved = false;
    let domTouchCleanup: (() => void) | null = null;
    let unbindBackdropEvents: (() => void) | undefined;
    // The map's own canvas is the scene the glass reads (see setGlassSharedSceneCanvas). It is
    // found once the map has made it, and again if the map ever makes a new one.
    let sharedCanvas: HTMLCanvasElement | null = null;
    const registerSharedCanvas = () => {
      if (sharedCanvas && sharedCanvas.isConnected) return;
      const found = containerRef.current?.querySelector('canvas.amap-layer');
      if (!(found instanceof HTMLCanvasElement)) return;
      sharedCanvas = found;
      setGlassSharedSceneCanvas(found);
    };
    // The first map is read once more a second in, when its roads and labels have landed: the
    // pictures taken before that can be short of them (one slow cold start showed it).
    let coldSettleTimer: number | null = null;
    const cancelColdSettle = () => {
      if (coldSettleTimer !== null) window.clearTimeout(coldSettleTimer);
      coldSettleTimer = null;
    };

    loadAmapSdk({ key: sdkKey, version: sdkVersion, securityProxyPath })
      .then((AMap) => {
        const el = containerRef.current;
        if (cancelled || !el) return;
        const savedView = lastViewRef.current;
        const bootUserLoc = initialUserLocRef.current;
        const bootCenter = bootUserLoc && !bootUserLoc.skipCamera
          ? offsetGcjCenterForInsets(bootUserLoc.lng, bootUserLoc.lat, 15.5, insetRef.current)
          : [106.5715, 29.5473];
        const map = new AMap.Map(el, {
          zoom: savedView?.zoom ?? (bootUserLoc && !bootUserLoc.skipCamera ? 15.5 : 12.5),
          zooms: [3, 20],
          center: savedView?.center ?? bootCenter,
          viewMode: '3D',
          pitch: 0,
          rotation: 0,
          rotateEnable: true,
          pitchEnable: true,
          skyColor: '#091426',
          mapStyle: resolveAmapMapStyle(theme, false),
          showBuildingBlock: true,
          WebGLParams: getAmapWebglOptions(glassEnabled),
        });
        instance = map;
        toolLayersRef.current = createAmapToolLayers(AMap, map, (id, message) =>
          callbacksRef.current.onTileError?.(id, message),
        );
        setMap(map);

        const emitCamera = () => {
          const cb = callbacksRef.current.onCameraChange;
          if (!cb) return;
          const center = map.getCenter?.();
          const zoom = map.getZoom?.();
          if (!center || typeof zoom !== 'number' || !Number.isFinite(zoom)) return;
          const gcjLng = center.getLng();
          const gcjLat = center.getLat();
          const wgs = gcj02ToWgs84(gcjLng, gcjLat);
          const pitch = typeof map.getPitch === 'function' ? Number(map.getPitch()) || 0 : 0;
          const rotation = typeof map.getRotation === 'function' ? Number(map.getRotation()) || 0 : 0;
          cb({
            wgsLng: wgs.lng,
            wgsLat: wgs.lat,
            gcjLng,
            gcjLat,
            zoom,
            pitch,
            rotation,
            pitchDeg: pitch,
            rotationDeg: -rotation,
            supports3d: true,
          });
        };

        const updateScale = () => {
          callbacksRef.current.onScaleChange?.(computeScaleFromMap(map));
          emitCamera();
          const notifyViewport = callbacksRef.current.onViewportChange;
          if (!notifyViewport) return;
          const bounds = map.getBounds();
          const center = map.getCenter();
          if (!bounds || !center) return;
          const sw = bounds.getSouthWest();
          const ne = bounds.getNorthEast();
          const lower = gcj02ToWgs84(sw.getLng(), sw.getLat());
          const upper = gcj02ToWgs84(ne.getLng(), ne.getLat());
          notifyViewport({
            center: gcj02ToWgs84(center.getLng(), center.getLat()),
            zoom: map.getZoom(),
            bounds: { west: lower.lng, south: lower.lat, east: upper.lng, north: upper.lat },
          });
        };
        updateScale();
        registerSharedCanvas();
        const updateMotion = () => {
          emitCamera();
          registerSharedCanvas();
          backdropRefresh.move();
        };
        const finishMotion = () => {
          updateScale();
          registerSharedCanvas();
          backdropRefresh.settle();
        };
        const complete = () => {
          registerSharedCanvas();
          updateScale();
          backdropRefresh.settle();
          if (coldSettleTimer === null) {
            coldSettleTimer = window.setTimeout(() => {
              coldSettleTimer = null;
              registerSharedCanvas();
              backdropRefresh.settle();
            }, 1000);
          }
        };
        const markUserInteraction = () => {
          userInteractedRef.current = true;
          callbacksRef.current.onUserMapInteraction?.();
        };
        const onWheelInteraction = () => markUserInteraction();
        const onMultiTouchStart = (ev: TouchEvent) => {
          if (ev.touches.length >= 2) markUserInteraction();
        };
        el.addEventListener('wheel', onWheelInteraction, { passive: true });
        el.addEventListener('touchstart', onMultiTouchStart, { passive: true });
        const backdropEvents: [string, () => void][] = [
          ['complete', complete],
          ['mapmove', updateMotion],
          ['zoomchange', updateMotion],
          ['rotatechange', updateMotion],
          ['pitchchange', updateMotion],
          ['zoomend', finishMotion],
          ['moveend', finishMotion],
          ['resize', updateScale],
          ['movestart', () => { cancelColdSettle(); backdropRefresh.cancel(); }],
          ['dragstart', () => { markUserInteraction(); cancelColdSettle(); backdropRefresh.cancel(); }],
          ['zoomstart', () => { cancelColdSettle(); backdropRefresh.cancel(); }],
        ];
        for (const [event, handler] of backdropEvents) map.on(event, handler);
        unbindBackdropEvents = () => {
          el.removeEventListener('wheel', onWheelInteraction);
          el.removeEventListener('touchstart', onMultiTouchStart);
          for (const [event, handler] of backdropEvents) map.off(event, handler);
        };

        map.on('click', (ev: any) => {
          if (!ev?.lnglat) return;
          if (pickModeRef.current) {
            callbacksRef.current.onMapPick({
              lng: ev.lnglat.getLng(),
              lat: ev.lnglat.getLat(),
              coordinateSystem: 'GCJ02',
            });
          } else {
            callbacksRef.current.onMapTap?.({
              lng: ev.lnglat.getLng(),
              lat: ev.lnglat.getLat(),
              coordinateSystem: 'GCJ02',
            });
            callbacksRef.current.onClearSelection();
          }
        });

        // Unified long-press on Amap with touch/mouse deduplication and cancel handling
        let lastTouchStartAt = 0;
        let lastLongPressAt = 0;
        let touchOrigin: { x: number; y: number } | null = null;
        const cancelPress = () => {
          pressMoved = true;
          touchOrigin = null;
          if (pressTimer !== null) {
            window.clearTimeout(pressTimer);
            pressTimer = null;
          }
        };
        const schedulePress = (lnglat: any, fromTouch: boolean) => {
          if (pickModeRef.current || !lnglat) return;
          const now = performance.now();
          if (fromTouch) {
            lastTouchStartAt = now;
          } else if (now - lastTouchStartAt < 700) {
            return;
          }
          cancelPress();
          pressMoved = false;
          pressTimer = window.setTimeout(() => {
            pressTimer = null;
            if (pressMoved) return;
            const firedAt = performance.now();
            if (firedAt - lastLongPressAt < 700) return;
            lastLongPressAt = firedAt;
            callbacksRef.current.onMapPick({
              lng: lnglat.getLng(),
              lat: lnglat.getLat(),
              coordinateSystem: 'GCJ02',
            });
          }, 550);
        };
        map.on('mousedown', (ev: any) => {
          schedulePress(ev?.lnglat, false);
        });
        map.on('touchstart', (ev: any) => {
          const orig = ev?.originEvent as TouchEvent | undefined;
          if (orig?.touches && orig.touches.length !== 1) {
            cancelPress();
            return;
          }
          schedulePress(ev?.lnglat, true);
          if (orig?.touches?.[0]) {
            touchOrigin = { x: orig.touches[0].clientX, y: orig.touches[0].clientY };
          }
        });
        map.on('dragstart', cancelPress);
        map.on('zoomstart', cancelPress);
        map.on('mouseup', cancelPress);
        map.on('touchend', cancelPress);
        map.on('touchcancel', cancelPress);

        const onDomTouchMove = (e: TouchEvent) => {
          if (!touchOrigin) return;
          if (e.touches.length !== 1) {
            cancelPress();
            return;
          }
          const t = e.touches[0];
          if (Math.hypot(t.clientX - touchOrigin.x, t.clientY - touchOrigin.y) > 10) {
            cancelPress();
          }
        };
        el.addEventListener('touchmove', onDomTouchMove, { passive: true });
        el.addEventListener('touchcancel', cancelPress, { passive: true });
        domTouchCleanup = () => {
          el.removeEventListener('touchmove', onDomTouchMove);
          el.removeEventListener('touchcancel', cancelPress);
        };
      })
      .catch((err) => {
        if (!cancelled) {
          onSdkError(err instanceof Error ? err.message : '高德底图加载失败');
        }
      });

    return () => {
      cancelled = true;
      unbindBackdropEvents?.();
      cancelColdSettle();
      backdropRefresh.cancel();
      domTouchCleanup?.();
      domTouchCleanup = null;
      sharedCanvas = null;
      setGlassSharedSceneCanvas(null);
      if (pressTimer !== null) window.clearTimeout(pressTimer);
      toolLayersRef.current?.dispose();
      toolLayersRef.current = null;
      clusterRef.current?.setMap(null);
      clusterRef.current = null;
      selectedMarkerRef.current = null;
      draftMarkerRef.current = null;
      userOverlaysRef.current = [];
      routeOverlaysRef.current = [];
      distanceOverlaysRef.current = [];
      satelliteLayerRef.current = null;
      roadNetLayerRef.current = null;
      trafficLayerRef.current = null;
      hasFittedRef.current = false;
      lastLocatedKeyRef.current = null;
      if (instance) {
        try {
          const c = instance.getCenter?.();
          const z = instance.getZoom?.();
          if (c && typeof z === 'number' && Number.isFinite(z)) {
            lastViewRef.current = { center: [c.getLng(), c.getLat()], zoom: z };
          }
        } catch {
          // ignore view snapshot error during teardown
        }
        instance.destroy();
        setMap(null);
      }
    };
  }, [sdkKey, sdkVersion, securityProxyPath, glassEnabled, onSdkError, backdropRefresh]);

  useEffect(() => {
    if (map) toolLayersRef.current?.syncOverlays(rasterOverlays ?? [], vectorOverlays ?? []);
  }, [map, rasterOverlays, vectorOverlays]);

  useEffect(() => {
    if (map) toolLayersRef.current?.syncSun(sunOverlay);
  }, [map, sunOverlay]);

  // Sync map style with akari / yoru theme (crisp charcoal dark style during FPV 3D buildings view for clear 3D wall contrast)
  useEffect(() => {
    if (!map) return;
    try {
      map.setMapStyle(resolveAmapMapStyle(theme, fpv3dBuildings));
    } catch {
      // ignore if map is still booting
    }
  }, [map, theme, fpv3dBuildings]);

  // Toggle fog-free 3D extruded buildings view when explicitly activated inside FPV HUD
  useEffect(() => {
    if (!map) return;
    try {
      map.setStatus?.({
        rotateEnable: true,
        pitchEnable: true,
      });
      const immediate =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (fpv3dBuildings) {
        const curZoom = typeof map.getZoom === 'function' ? Number(map.getZoom()) : 16;
        if (curZoom < 16.8) {
          map.setZoom?.(16.8, immediate, immediate ? 0 : 540);
        }
        map.setPitch?.(46, immediate, immediate ? 0 : 580);
        map.setRotation?.(-18, immediate, immediate ? 0 : 580);
      } else {
        map.setPitch?.(0, immediate, immediate ? 0 : 480);
        map.setRotation?.(0, immediate, immediate ? 0 : 480);
      }
    } catch {
      // ignore if map is still booting
    }
  }, [map, fpv3dBuildings]);

  useEffect(() => {
    const AMap = window.AMap;
    if (!map || !AMap) return;
    if (userOverlaysRef.current.length) {
      map.remove(userOverlaysRef.current);
      userOverlaysRef.current = [];
    }
    if (!userLocation) {
      lastLocatedKeyRef.current = null;
      return;
    }
    const { lng, lat, accuracy, seq, skipCamera } = userLocation;
    const center = [lng, lat];
    const circle = new AMap.Circle({
      center, radius: accuracy, fillColor: '#4f6ce8', fillOpacity: 0.16,
      strokeColor: '#4f6ce8', strokeOpacity: 0.7, strokeWeight: 1, bubble: true, zIndex: 70,
    });
    const dot = new AMap.Marker({
      position: center,
      offset: new AMap.Pixel(-8, -8),
      zIndex: 80,
      title: `当前位置，精度约 ${Math.ceil(accuracy)} 米`,
      content: '<div class="map-user-dot-amap"><span class="map-user-dot-core"></span></div>',
    });
    userOverlaysRef.current = [circle, dot];
    map.add(userOverlaysRef.current);
    const locKey = `${lng.toFixed(6)},${lat.toFixed(6)},${Math.round(accuracy)},${seq ?? 0}`;
    if (lastLocatedKeyRef.current !== locKey) {
      lastLocatedKeyRef.current = locKey;
      if (!skipCamera) {
        hasFittedRef.current = true;
        const reduced =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const targetZoom = Math.max(map.getZoom(), 15.5);
        const offsetCenter = offsetGcjCenterForInsets(lng, lat, targetZoom, insetRef.current);
        map.setZoomAndCenter(targetZoom, offsetCenter, reduced, reduced ? 0 : 420);
      }
    }
  }, [map, userLocation]);

  // Sync distance filter circle overlay
  useEffect(() => {
    const AMap = window.AMap;
    if (!map || !AMap) return;
    if (distanceOverlaysRef.current.length) {
      map.remove(distanceOverlaysRef.current);
      distanceOverlaysRef.current = [];
    }
    if (!distanceOverlay) return;
    const center = [distanceOverlay.lng, distanceOverlay.lat];
    const circle = new AMap.Circle({
      center,
      radius: distanceOverlay.radiusMeters,
      fillColor: '#1ea8a0',
      fillOpacity: 0.11,
      strokeColor: '#188078',
      strokeOpacity: 0.68,
      strokeWeight: 1.75,
      strokeStyle: 'dashed',
      bubble: true,
      zIndex: 65,
    });
    const anchor = new AMap.Marker({
      position: center,
      offset: new AMap.Pixel(-7, -7),
      zIndex: 75,
      content:
        '<div class="map-distance-anchor-amap"><span class="map-distance-anchor-ring"></span><span class="map-distance-anchor-core"></span></div>',
    });
    distanceOverlaysRef.current = [circle, anchor];
    map.add(distanceOverlaysRef.current);
  }, [map, distanceOverlay]);

  // Sync route preview polyline & ordered stop markers
  useEffect(() => {
    const AMap = window.AMap;
    if (!map || !AMap) return;
    if (routeOverlaysRef.current.length) {
      map.remove(routeOverlaysRef.current);
      routeOverlaysRef.current = [];
    }
    if (!routeOverlay) return;

    const overlays: any[] = [];
    const path = resolveRoutePath(routeOverlay, 'GCJ02');
    if (path.length >= 2 && AMap.Polyline) {
      const casing = new AMap.Polyline({
        path,
        strokeColor: theme === 'yoru' ? '#0b1020' : '#ffffff',
        strokeOpacity: 0.85,
        strokeWeight: 7,
        lineJoin: 'round',
        lineCap: 'round',
        zIndex: 92,
      });
      const stroke = new AMap.Polyline({
        path,
        strokeColor: theme === 'yoru' ? '#7a95fa' : '#4f6ce8',
        strokeOpacity: 0.92,
        strokeWeight: 3.5,
        strokeStyle: routeOverlay.mode === 'driving' ? 'solid' : 'dashed',
        strokeDasharray: routeOverlay.mode === 'walking' ? [7, 7] : [12, 6],
        lineJoin: 'round',
        lineCap: 'round',
        zIndex: 94,
      });
      overlays.push(casing, stroke);
    }

    const seen = new Set<string>();
    for (const node of routeOverlay.points) {
      if (seen.has(node.key)) continue;
      seen.add(node.key);
      const badge =
        node.kind === 'origin'
          ? '起'
          : node.kind === 'destination'
            ? '终'
            : String(node.index ?? '');
      const stateClass = node.completed ? 'done' : node.isNext ? 'next' : node.kind;
      const el = document.createElement('div');
      el.className = `map-route-pin amap ${stateClass}`;
      el.innerHTML = `
        ${node.isNext ? '<span class="map-route-pin-pulse"></span>' : ''}
        <span class="map-route-pin-dot ya-mono">${escapeHtml(badge)}</span>
        <span class="map-route-pin-label">${escapeHtml(node.name)}</span>
      `;
      const marker = new AMap.Marker({
        position: [node.lng, node.lat],
        offset: new AMap.Pixel(-14, -14),
        zIndex: node.isNext ? 135 : node.kind === 'stop' ? 130 : 126,
        content: el,
      });
      marker.on('click', () => {
        map.setZoomAndCenter(Math.max(map.getZoom(), 14), [node.lng, node.lat], true);
      });
      overlays.push(marker);
    }

    routeOverlaysRef.current = overlays;
    if (overlays.length > 0) map.add(overlays);
  }, [map, routeOverlay, theme]);

  // Toggle 3-mode map layers: vector (标准) / traffic (路况) / satellite (卫星)
  // In FPV 3D buildings view, hide flat satellite imagery so extruded 3D vector skyscrapers stand out clearly.
  useEffect(() => {
    const AMap = window.AMap;
    if (!map || !AMap) return;

    const showSatellite = mapLayerMode === 'satellite' && !fpv3dBuildings;
    if (showSatellite) {
      if (!satelliteLayerRef.current && AMap.TileLayer?.Satellite) {
        satelliteLayerRef.current = new AMap.TileLayer.Satellite();
      }
      if (!roadNetLayerRef.current && AMap.TileLayer?.RoadNet) {
        roadNetLayerRef.current = new AMap.TileLayer.RoadNet({ zIndex: 11 });
      }
      if (satelliteLayerRef.current) map.add(satelliteLayerRef.current);
      if (roadNetLayerRef.current) map.add(roadNetLayerRef.current);
    } else {
      if (satelliteLayerRef.current) map.remove(satelliteLayerRef.current);
      if (roadNetLayerRef.current) map.remove(roadNetLayerRef.current);
    }

    if (mapLayerMode === 'traffic' && !fpv3dBuildings) {
      if (!trafficLayerRef.current && AMap.TileLayer?.Traffic) {
        trafficLayerRef.current = new AMap.TileLayer.Traffic({
          zIndex: 10,
          autoRefresh: true,
          interval: 180,
        });
      }
      if (trafficLayerRef.current) map.add(trafficLayerRef.current);
    } else if (trafficLayerRef.current) {
      map.remove(trafficLayerRef.current);
    }
  }, [map, mapLayerMode, fpv3dBuildings]);

  // Sync markers and AMap.MarkerCluster
  useEffect(() => {
    const AMap = window.AMap;
    if (!map || !AMap) return;

    if (clusterRef.current) {
      clusterRef.current.setMap(null);
      clusterRef.current = null;
    }
    if (selectedMarkerRef.current) {
      map.remove(selectedMarkerRef.current);
      selectedMarkerRef.current = null;
    }

    const unselected = places.filter((p) => p.id !== selectedPlaceId);
    const selected = places.find((p) => p.id === selectedPlaceId) ?? null;

    const points = unselected.map((place) => ({
      lnglat: [place.amapCoordinate.lng, place.amapCoordinate.lat],
      weight: 1,
      place,
    }));

    if (points.length > 0 && AMap.MarkerCluster) {
      clusterRef.current = new AMap.MarkerCluster(map, points, {
        gridSize: 56,
        renderClusterMarker: (context: any) => {
          const count = context.count;
          const div = document.createElement('div');
          div.className = 'amap-cluster-dot';
          div.textContent = String(count);
          context.marker.setOffset(new AMap.Pixel(-18, -18));
          context.marker.setContent(div);
          context.marker.on('click', () => {
            glassHaptics.selection();
            const pos = context.marker.getPosition();
            if (pos) {
              map.setZoomAndCenter(Math.min(18, map.getZoom() + 2), pos);
            }
          });
        },
        renderMarker: (context: any) => {
          const place: PlaceSummary | undefined = context.data?.[0]?.place;
          if (!place) return;
          const el = buildPlacePinElement(place, false, basketIds.has(place.id), pinnedPlaceIds?.has(place.id));
          context.marker.setOffset(new AMap.Pixel(-16, -38));
          context.marker.setContent(el);
          context.marker.on('click', () => {
            glassHaptics.selection();
            callbacksRef.current.onSelectPlace(place.id);
          });
        },
      });
    }

    if (selected) {
      const el = buildPlacePinElement(selected, true, basketIds.has(selected.id), pinnedPlaceIds?.has(selected.id));
      selectedMarkerRef.current = new AMap.Marker({
        position: [selected.amapCoordinate.lng, selected.amapCoordinate.lat],
        offset: new AMap.Pixel(-18, -42),
        zIndex: 120,
        content: el,
      });
      selectedMarkerRef.current.on('click', () => {
        glassHaptics.selection();
        callbacksRef.current.onSelectPlace(selected.id);
      });
      map.add(selectedMarkerRef.current);
    }

    if (!hasFittedRef.current && places.length > 0) {
      if (suppressInitialPlacesFit || initialUserLocRef.current || userInteractedRef.current) {
        return;
      }
      hasFittedRef.current = true;
      const { isMobile: mob, rightInsetPx: rIn, bottomInsetPx: bIn } = insetRef.current;
      if (places.length === 1) {
        const c = places[0].amapCoordinate;
        map.setZoomAndCenter(14.5, offsetGcjCenterForInsets(c.lng, c.lat, 14.5, insetRef.current));
      } else {
        const lngs = places.map((p) => p.amapCoordinate.lng);
        const lats = places.map((p) => p.amapCoordinate.lat);
        const bounds = new AMap.Bounds(
          [Math.min(...lngs), Math.min(...lats)],
          [Math.max(...lngs), Math.max(...lats)],
        );
        map.setBounds(bounds, false, [90, mob ? 72 : rIn + 90, mob ? bIn + 80 : 90, 90]);
      }
    }
  }, [map, places, selectedPlaceId, basketIds, pinnedPlaceIds, suppressInitialPlacesFit]);

  // Sync draggable draft pin
  useEffect(() => {
    const AMap = window.AMap;
    if (!map || !AMap) return;

    if (!draftPin) {
      if (draftMarkerRef.current) {
        map.remove(draftMarkerRef.current);
        draftMarkerRef.current = null;
      }
      return;
    }

    if (draftMarkerRef.current) {
      draftMarkerRef.current.setPosition([draftPin.lng, draftPin.lat]);
    } else {
      const el = document.createElement('div');
      el.className = 'amap-draft-pin';
      el.innerHTML = `
        <span class="map-draft-ring"></span>
        <span class="map-draft-head"><span class="map-draft-dot"></span></span>
        <span class="map-draft-tip"></span>
        <span class="map-draft-tag">新位置 · 可拖动</span>
      `;
      draftMarkerRef.current = new AMap.Marker({
        position: [draftPin.lng, draftPin.lat],
        offset: new AMap.Pixel(-16, -42),
        draggable: true,
        zIndex: 140,
        content: el,
      });
      draftMarkerRef.current.on('dragstart', () => {
        glassHaptics.pickup();
      });
      draftMarkerRef.current.on('dragend', (ev: any) => {
        if (!ev?.lnglat) return;
        callbacksRef.current.onMapPick({
          lng: ev.lnglat.getLng(),
          lat: ev.lnglat.getLat(),
          coordinateSystem: 'GCJ02',
        });
      });
      map.add(draftMarkerRef.current);
    }
  }, [map, draftPin]);

  // Read the scene once the map's style, layers and overlays have been updated.
  useEffect(() => {
    if (map) backdropRefresh.settle();
  }, [
    map, backdropRefresh, theme, fpv3dBuildings, mapLayerMode,
    places, selectedPlaceId, basketIds, draftPin, userLocation, distanceOverlay, routeOverlay,
  ]);

  return (
    <div className="amap-view-host">
      <div
        ref={containerRef}
        className={`map-surface ${pickMode ? 'pick-cursor' : ''}`}
        aria-label="高德交互地图"
      />
      <MapSourceAttribution engine="amap" extra={overlayAttributions} />
    </div>
  );
});
