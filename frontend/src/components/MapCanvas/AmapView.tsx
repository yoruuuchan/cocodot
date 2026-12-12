import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { AmapSdk, CoordinateInput, MapLayerMode, PlaceSummary } from '../../api/types';
import { loadAmapSdk } from '../../local/amapSdk';
import { gcj02ToWgs84, wgs84ToGcj02 } from '../../local/coords';
import { glassHaptics } from '../../utils/glassHaptics';
import {
  createGlassBackdropRefresh,
  MAP_BACKDROP_SETTLE_DELAYS,
} from '../liquid-glass/backdrop-refresh';
import { setGlassSharedSceneCanvas } from '../liquid-glass/engine';
import {
  AIRSPACE_MIN_ZOOM,
  AIRSPACE_TILE_BASE_URL,
  visibleAirspaceTiles,
} from './airspaceTiles';
import { djiRequestBounds } from './djiZones';
import type { MapCamera3dOptions, MapCameraHandle, MapCanvasCommonProps } from './FallbackCanvasMap';
import { buildMarkerSvgHtml, getMarkerVisual } from './markerStyle';

interface AmapViewProps extends MapCanvasCommonProps {
  sdk: AmapSdk;
  mapLayerMode: MapLayerMode;
  airspaceOverlayEnabled: boolean;
  fpv3dBuildings?: boolean;
  onSdkError: (reason: string) => void;
  onGeolocateResult?: (coord: CoordinateInput) => void;
}

type AirspaceTileCacheEntry =
  | { status: 'loading'; img: HTMLImageElement }
  | { status: 'loaded'; img: HTMLImageElement }
  | { status: 'error' };

const AIRSPACE_TILE_CACHE_LIMIT = 256;
const airspaceTileCache = new Map<string, AirspaceTileCacheEntry>();
const airspaceTileListeners = new Set<() => void>();

function putAirspaceTileCache(key: string, entry: AirspaceTileCacheEntry): void {
  airspaceTileCache.delete(key);
  airspaceTileCache.set(key, entry);
  while (airspaceTileCache.size > AIRSPACE_TILE_CACHE_LIMIT) {
    const oldest = airspaceTileCache.keys().next().value;
    if (oldest === undefined) break;
    airspaceTileCache.delete(oldest);
  }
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

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number,
): void {
  const denom = sx0 * (sy1 - sy2) - sy0 * (sx1 - sx2) + (sx1 * sy2 - sx2 * sy1);
  if (Math.abs(denom) < 1e-4) return;
  const a = (dx0 * (sy1 - sy2) - sy0 * (dx1 - dx2) + (dx1 * sy2 - dx2 * sy1)) / denom;
  const b = (dy0 * (sy1 - sy2) - sy0 * (dy1 - dy2) + (dy1 * sy2 - dy2 * sy1)) / denom;
  const c = (sx0 * (dx1 - dx2) - dx0 * (sx1 - sx2) + (sx1 * dx2 - sx2 * dx1)) / denom;
  const d = (sx0 * (dy1 - dy2) - dy0 * (sx1 - sx2) + (sx1 * dy2 - sx2 * dy1)) / denom;
  const e = (sx0 * (sy1 * dx2 - sy2 * dx1) - sy0 * (sx1 * dx2 - sx2 * dx1) + dx0 * (sx1 * sy2 - sx2 * sy1)) / denom;
  const f = (sx0 * (sy1 * dy2 - sy2 * dy1) - sy0 * (sx1 * dy2 - sx2 * dy1) + dy0 * (sx1 * sy2 - sx2 * sy1)) / denom;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(dx0, dy0);
  ctx.lineTo(dx1, dy1);
  ctx.lineTo(dx2, dy2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

export const AmapView = forwardRef<MapCameraHandle, AmapViewProps>(function AmapView(
  {
    sdk,
    mapLayerMode,
    airspaceOverlayEnabled,
    fpv3dBuildings = false,
    places,
    selectedPlaceId,
    basketIds,
    pickMode,
    draftPin,
    userLocation,
    routeOverlay,
    distanceOverlay,
    theme,
    isMobile,
    rightInsetPx,
    bottomInsetPx,
    onSelectPlace,
    onClearSelection,
    onMapPick,
    onScaleChange,
    onCameraChange,
    onSdkError,
  },
  ref,
) {
  const { key: sdkKey, version: sdkVersion, securityProxyPath } = sdk;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<any>(null);
  const clusterRef = useRef<any>(null);
  const selectedMarkerRef = useRef<any>(null);
  const draftMarkerRef = useRef<any>(null);
  const userOverlaysRef = useRef<any[]>([]);
  const routeOverlaysRef = useRef<any[]>([]);
  const distanceOverlaysRef = useRef<any[]>([]);
  const satelliteLayerRef = useRef<any>(null);
  const roadNetLayerRef = useRef<any>(null);
  const trafficLayerRef = useRef<any>(null);
  const stopAirspaceOverlayRef = useRef<(() => void) | null>(null);
  const stopDjiOverlayRef = useRef<(() => void) | null>(null);
  const hasFittedRef = useRef(false);
  const backdropRefresh = useMemo(() => createGlassBackdropRefresh(MAP_BACKDROP_SETTLE_DELAYS, true), []);

  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  const insetRef = useRef({ isMobile, rightInsetPx, bottomInsetPx });
  insetRef.current = { isMobile, rightInsetPx, bottomInsetPx };
  const callbacksRef = useRef({
    onSelectPlace,
    onClearSelection,
    onMapPick,
    onScaleChange,
    onCameraChange,
  });
  callbacksRef.current = {
    onSelectPlace,
    onClearSelection,
    onMapPick,
    onScaleChange,
    onCameraChange,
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
        const map = new AMap.Map(el, {
          zoom: 12.5,
          zooms: [3, 20],
          center: [106.5715, 29.5473],
          viewMode: '3D',
          pitch: 0,
          rotation: 0,
          rotateEnable: false,
          pitchEnable: false,
          skyColor: '#091426',
          mapStyle: theme === 'yoru' ? 'amap://styles/darkblue' : 'amap://styles/whitesmoke',
          showBuildingBlock: true,
          WebGLParams: {
            preserveDrawingBuffer: true,
          },
        });
        instance = map;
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
          cb({ wgsLng: wgs.lng, wgsLat: wgs.lat, gcjLng, gcjLat, zoom, pitch, rotation, supports3d: true });
        };

        const updateScale = () => {
          callbacksRef.current.onScaleChange?.(computeScaleFromMap(map));
          emitCamera();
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
          emitCamera();
          backdropRefresh.settle();
          if (coldSettleTimer === null) {
            coldSettleTimer = window.setTimeout(() => {
              coldSettleTimer = null;
              registerSharedCanvas();
              backdropRefresh.settle();
            }, 1000);
          }
        };
        const backdropEvents: [string, () => void][] = [
          ['complete', complete],
          ['mapmove', updateMotion],
          ['zoomchange', updateMotion],
          ['rotatechange', updateMotion],
          ['pitchchange', updateMotion],
          ['zoomend', finishMotion],
          ['moveend', finishMotion],
          ['movestart', () => { cancelColdSettle(); backdropRefresh.cancel(); }],
          ['dragstart', () => { cancelColdSettle(); backdropRefresh.cancel(); }],
          ['zoomstart', () => { cancelColdSettle(); backdropRefresh.cancel(); }],
        ];
        for (const [event, handler] of backdropEvents) map.on(event, handler);
        unbindBackdropEvents = () => {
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
      if (instance) {
        stopAirspaceOverlayRef.current?.();
        stopDjiOverlayRef.current?.();
        instance.destroy();
        setMap(null);
      }
    };
  }, [sdkKey, sdkVersion, securityProxyPath, onSdkError, backdropRefresh]);

  // Sync map style with akari / yoru theme (crisp charcoal dark style during FPV 3D buildings view for clear 3D wall contrast)
  useEffect(() => {
    if (!map) return;
    try {
      const style = fpv3dBuildings
        ? 'amap://styles/dark'
        : theme === 'yoru'
          ? 'amap://styles/darkblue'
          : 'amap://styles/whitesmoke';
      map.setMapStyle(style);
    } catch {
      // ignore if map is still booting
    }
  }, [map, theme, fpv3dBuildings]);

  // Toggle fog-free 3D extruded buildings view when explicitly activated inside FPV HUD
  useEffect(() => {
    if (!map) return;
    try {
      map.setStatus?.({
        rotateEnable: Boolean(fpv3dBuildings),
        pitchEnable: Boolean(fpv3dBuildings),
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
    if (!userLocation) return;
    const { lng, lat, accuracy } = userLocation;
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
    map.setZoomAndCenter(Math.max(map.getZoom(), 16), center);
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
    if (!routeOverlay || routeOverlay.points.length === 0) return;

    const overlays: any[] = [];
    if (routeOverlay.points.length >= 2 && AMap.Polyline) {
      const path = routeOverlay.points.map((pt) => [pt.lng, pt.lat]);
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
    map.add(overlays);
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

  useEffect(() => {
    const AMap = window.AMap;
    if (!map || !AMap || !airspaceOverlayEnabled || !AMap.CustomLayer) return;

    const canvas = document.createElement('canvas');
    canvas.style.pointerEvents = 'none';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let disposed = false;
    let rafId: number | null = null;

    const renderTiles = () => {
      if (disposed) return;
      const size = map.getSize?.();
      const width = Math.round(size?.width ?? containerRef.current?.clientWidth ?? 0);
      const height = Math.round(size?.height ?? containerRef.current?.clientHeight ?? 0);
      if (width <= 0 || height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelWidth = Math.round(width * dpr);
      const pixelHeight = Math.round(height * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const zoom = map.getZoom?.();
      if (typeof zoom !== 'number' || !Number.isFinite(zoom)) return;
      const bounds = map.getBounds?.();
      if (!bounds) return;

      const southwest = bounds.getSouthWest();
      const northeast = bounds.getNorthEast();
      const wgsSouthwest = gcj02ToWgs84(southwest.getLng(), southwest.getLat());
      const wgsNortheast = gcj02ToWgs84(northeast.getLng(), northeast.getLat());
      const midLng = (wgsSouthwest.lng + wgsNortheast.lng) / 2;
      const midLat = (wgsSouthwest.lat + wgsNortheast.lat) / 2;
      const colEdges = new Map<number, number>();
      const rowEdges = new Map<number, number>();

      const getColEdgeX = (z: number, col: number): number | null => {
        const cached = colEdges.get(col);
        if (cached !== undefined) return cached;
        const lng = (col / 2 ** z) * 360 - 180;
        const gcj = wgs84ToGcj02(lng, midLat);
        const pt = map.lngLatToContainer([gcj.lng, gcj.lat]);
        if (!pt || !Number.isFinite(pt.x)) return null;
        const x = Math.round(pt.x);
        colEdges.set(col, x);
        return x;
      };

      const getRowEdgeY = (z: number, row: number): number | null => {
        const cached = rowEdges.get(row);
        if (cached !== undefined) return cached;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / 2 ** z))) * 180) / Math.PI;
        const gcj = wgs84ToGcj02(midLng, lat);
        const pt = map.lngLatToContainer([gcj.lng, gcj.lat]);
        if (!pt || !Number.isFinite(pt.y)) return null;
        const y = Math.round(pt.y);
        rowEdges.set(row, y);
        return y;
      };

      const pitch = typeof map.getPitch === 'function' ? Number(map.getPitch()) || 0 : 0;
      const rotation = typeof map.getRotation === 'function' ? Number(map.getRotation()) || 0 : 0;
      const isFlat = Math.abs(pitch) < 0.25 && Math.abs(((rotation % 360) + 360) % 360) < 0.25;

      const projectWgsCorner = (lng: number, lat: number): { x: number; y: number } | null => {
        const gcj = wgs84ToGcj02(lng, lat);
        const pt = map.lngLatToContainer([gcj.lng, gcj.lat]);
        if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
        return { x: pt.x, y: pt.y };
      };

      let drawnCount = 0;
      const maxTiles = isFlat ? Infinity : 72;
      const latSpan = Math.max(0.005, wgsNortheast.lat - wgsSouthwest.lat);
      const lngSpan = Math.max(0.005, wgsNortheast.lng - wgsSouthwest.lng);
      const querySouthwest = isFlat
        ? wgsSouthwest
        : {
            lng: wgsSouthwest.lng - lngSpan * 0.45,
            lat: wgsSouthwest.lat - latSpan * 0.45,
            coordinateSystem: 'WGS84' as const,
          };
      const queryNortheast = isFlat
        ? wgsNortheast
        : {
            lng: wgsNortheast.lng + lngSpan * 0.45,
            lat: wgsNortheast.lat + latSpan * 0.85,
            coordinateSystem: 'WGS84' as const,
          };

      for (const tile of visibleAirspaceTiles(zoom, querySouthwest, queryNortheast)) {
        if (drawnCount >= maxTiles) break;
        drawnCount += 1;
        const key = `${tile.z}/${tile.x}/${tile.y}`;
        let entry = airspaceTileCache.get(key);
        if (!entry) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.decoding = 'async';
          entry = { status: 'loading', img };
          putAirspaceTileCache(key, entry);
          img.onload = () => {
            putAirspaceTileCache(key, { status: 'loaded', img });
            for (const notify of airspaceTileListeners) notify();
          };
          img.onerror = () => {
            putAirspaceTileCache(key, { status: 'error' });
          };
          img.src = `${AIRSPACE_TILE_BASE_URL}/${key}.png`;
          continue;
        }
        if (entry.status !== 'loaded') continue;
        putAirspaceTileCache(key, entry);

        if (isFlat) {
          const x0 = getColEdgeX(tile.z, tile.x);
          const x1 = getColEdgeX(tile.z, tile.x + 1);
          const y0 = getRowEdgeY(tile.z, tile.y);
          const y1 = getRowEdgeY(tile.z, tile.y + 1);
          if (x0 === null || x1 === null || y0 === null || y1 === null) continue;

          const drawW = x1 - x0;
          const drawH = y1 - y0;
          if (drawW <= 0 || drawH <= 0) continue;
          if (x1 < 0 || y1 < 0 || x0 > width || y0 > height) continue;

          ctx.drawImage(entry.img, x0, y0, drawW, drawH);
        } else {
          const west = (tile.x / 2 ** tile.z) * 360 - 180;
          const east = ((tile.x + 1) / 2 ** tile.z) * 360 - 180;
          const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * tile.y) / 2 ** tile.z))) * 180) / Math.PI;
          const south =
            (Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y + 1)) / 2 ** tile.z))) * 180) / Math.PI;
          const nw = projectWgsCorner(west, north);
          const ne = projectWgsCorner(east, north);
          const se = projectWgsCorner(east, south);
          const sw = projectWgsCorner(west, south);
          if (!nw || !ne || !se || !sw) continue;
          const minX = Math.min(nw.x, ne.x, se.x, sw.x);
          const maxX = Math.max(nw.x, ne.x, se.x, sw.x);
          const minY = Math.min(nw.y, ne.y, se.y, sw.y);
          const maxY = Math.max(nw.y, ne.y, se.y, sw.y);
          if (maxX < 0 || maxY < 0 || minX > width || minY > height) continue;
          if (maxX - minX > width * 3.5 || maxY - minY > height * 3.5) continue;
          const iw = entry.img.naturalWidth || 256;
          const ih = entry.img.naturalHeight || 256;
          drawTexturedTriangle(ctx, entry.img, 0, 0, iw, 0, iw, ih, nw.x, nw.y, ne.x, ne.y, se.x, se.y);
          drawTexturedTriangle(ctx, entry.img, 0, 0, iw, ih, 0, ih, nw.x, nw.y, se.x, se.y, sw.x, sw.y);
        }
      }
    };

    const scheduleRender = () => {
      if (disposed || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        renderTiles();
        backdropRefresh.settle();
      });
    };

    airspaceTileListeners.add(scheduleRender);

    const layer = new AMap.CustomLayer(canvas, {
      zooms: [AIRSPACE_MIN_ZOOM, 20],
      // Above base, road and traffic layers, below DJI zones, route and distance overlays.
      zIndex: 20,
      alwaysRender: true,
    });
    layer.render = renderTiles;
    layer.setMap(map);
    scheduleRender();

    const stop = () => {
      if (stopAirspaceOverlayRef.current !== stop) return;
      stopAirspaceOverlayRef.current = null;
      disposed = true;
      airspaceTileListeners.delete(scheduleRender);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      layer.render = () => {};
      layer.hide?.();
      layer.setMap?.(null);
      map.removeLayer?.(layer);
      layer.destroy?.();
      canvas.remove();
    };
    stopAirspaceOverlayRef.current = stop;
    return stop;
  }, [map, airspaceOverlayEnabled, backdropRefresh]);

  // DJI FlySafe restricted zones: backend polygons are WGS84, Amap draws GCJ-02.
  useEffect(() => {
    const AMap = window.AMap;
    if (!map || !AMap || !airspaceOverlayEnabled) return;

    let overlays: any[] = [];
    let controller: AbortController | null = null;
    let timer: number | null = null;

    const clear = () => {
      if (overlays.length) map.remove(overlays);
      overlays = [];
    };

    const refresh = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const visible = map.getBounds();
      if (!visible) return;
      const southWest = visible.getSouthWest();
      const northEast = visible.getNorthEast();
      const wgsSouthWest = gcj02ToWgs84(southWest.getLng(), southWest.getLat());
      const wgsNorthEast = gcj02ToWgs84(northEast.getLng(), northEast.getLat());
      const bounds = djiRequestBounds({
        west: wgsSouthWest.lng,
        south: wgsSouthWest.lat,
        east: wgsNorthEast.lng,
        north: wgsNorthEast.lat,
      });
      if (!bounds) {
        clear();
        return;
      }
      api
        .getDjiAirspaceZones(bounds, request.signal)
        .then(({ zones }) => {
          if (request.signal.aborted) return;
          clear();
          overlays = zones.flatMap((zone) =>
            zone.polygons.map((polygon) => {
              const path = polygon.map(([lng, lat]) => {
                const gcj = wgs84ToGcj02(lng, lat);
                return [gcj.lng, gcj.lat];
              });
              return new AMap.Polygon({
                path,
                strokeColor: zone.color,
                strokeOpacity: 0.8,
                strokeWeight: 1,
                fillColor: zone.color,
                fillOpacity: 0.18,
                zIndex: 30,
                bubble: true,
              });
            }),
          );
          if (overlays.length) map.add(overlays);
          backdropRefresh.settle();
        })
        .catch(() => {
          if (!request.signal.aborted) clear();
        });
    };

    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 280);
    };

    const events = ['complete', 'moveend', 'zoomend', 'resize'] as const;
    for (const event of events) map.on(event, schedule);
    refresh();

    const stop = () => {
      if (stopDjiOverlayRef.current !== stop) return;
      stopDjiOverlayRef.current = null;
      for (const event of events) map.off(event, schedule);
      if (timer !== null) window.clearTimeout(timer);
      controller?.abort();
      clear();
    };
    stopDjiOverlayRef.current = stop;
    return stop;
  }, [map, airspaceOverlayEnabled, backdropRefresh]);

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
          const visual = getMarkerVisual(place.category, place.status);
          const inBasket = basketIds.has(place.id);
          const el = document.createElement('div');
          el.className = `amap-pin-wrap ${inBasket ? 'in-basket' : ''}`;
          el.innerHTML = `
            <span class="map-pin-head" style="background:${visual.color}">
              ${buildMarkerSvgHtml(visual.iconKey, 14)}
              ${inBasket ? '<span class="map-pin-basket-pip"></span>' : ''}
            </span>
            <span class="map-pin-tip" style="border-top-color:${visual.color}"></span>
            <span class="map-pin-label amap-hover-label">${escapeHtml(place.name)}</span>
          `;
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
      const visual = getMarkerVisual(selected.category, selected.status);
      const inBasket = basketIds.has(selected.id);
      const el = document.createElement('div');
      el.className = 'amap-pin-wrap selected';
      el.innerHTML = `
        <span class="map-pin-pulse" style="background:${visual.color}"></span>
        <span class="map-pin-head" style="background:var(--ember-500)">
          ${buildMarkerSvgHtml(visual.iconKey, 16)}
          ${inBasket ? '<span class="map-pin-basket-pip"></span>' : ''}
        </span>
        <span class="map-pin-tip" style="border-top-color:var(--ember-500)"></span>
        <span class="map-pin-label selected">${escapeHtml(selected.name)}</span>
      `;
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
      hasFittedRef.current = true;
      if (places.length === 1) {
        const c = places[0].amapCoordinate;
        map.setZoomAndCenter(14.5, [c.lng, c.lat]);
      } else {
        const lngs = places.map((p) => p.amapCoordinate.lng);
        const lats = places.map((p) => p.amapCoordinate.lat);
        const bounds = new AMap.Bounds(
          [Math.min(...lngs), Math.min(...lats)],
          [Math.max(...lngs), Math.max(...lats)],
        );
        map.setBounds(bounds, false, [90, 90, 90, 90]);
      }
    }
  }, [map, places, selectedPlaceId, basketIds]);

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
    map, backdropRefresh, theme, fpv3dBuildings, mapLayerMode, airspaceOverlayEnabled,
    places, selectedPlaceId, basketIds, draftPin, userLocation, distanceOverlay, routeOverlay,
  ]);

  return (
    <div
      ref={containerRef}
      className={`map-surface ${pickMode ? 'pick-cursor' : ''}`}
      aria-label="高德交互地图"
    />
  );
});
