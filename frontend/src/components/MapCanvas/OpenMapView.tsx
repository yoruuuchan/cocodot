// SPDX-License-Identifier: AGPL-3.0-only
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapLayerMode, PlaceSummary } from '../../api/types';
import { isValidWgs84, wgs84ToGcj02 } from '../../local/coords';
import { glassHaptics } from '../../utils/glassHaptics';
import {
  createGlassBackdropRefresh,
  MAP_BACKDROP_SETTLE_DELAYS,
} from '../liquid-glass/backdrop-refresh';
import { setGlassSharedSceneCanvas } from '../liquid-glass/engine';
import { getAmapWebglOptions } from './amapPerfFlags';
import type { MapCameraHandle, MapCanvasCommonProps } from './FallbackCanvasMap';
import { MapSourceAttribution } from './MapSourceAttribution';
import { gcjToSafeWgs84, resolveRoutePath } from './mapToolGeometry';
import { buildPlacePinElement } from './markerStyle';
import { createOpenMapToolLayers } from './openMapToolLayers';
import { fitCameraToPoints, validWgsPoints } from './safeCamera';

/**
 * MapLibre derives its worker URL from `import.meta.url` at runtime, which Vite cannot rewrite
 * inside the packaged dependency: in the Android WebView it asked for
 * `/assets/maplibre-gl-worker.mjs`, which the bundle never emitted, so the worker never started
 * and not a single `.pbf` tile was decoded. Pointing it at the asset Vite does emit fixes the
 * blank canvas; `?url` keeps the same file in dev and in the release build.
 */
maplibregl.setWorkerUrl(maplibreWorkerUrl);


const OPENFREEMAP_LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const OPENFREEMAP_DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark';

/** How long the base vector tiles may stay missing after the style loaded before we say so. */
const BASE_TILE_TIMEOUT_MS = 15000;
/** MapLibre errors that leave the canvas unusable, as opposed to a single 404 tile. */
const FATAL_MAP_ERROR_PATTERN = /worker|webgl|context\s*(?:is\s*)?lost|failed to (?:initialize|create|start)/i;

const DISTANCE_SOURCE_ID = 'cocodot-distance-circle';
const DISTANCE_FILL_LAYER_ID = 'cocodot-distance-fill';
const DISTANCE_LINE_LAYER_ID = 'cocodot-distance-line';
const USER_ACC_SOURCE_ID = 'cocodot-user-accuracy';
const USER_ACC_FILL_LAYER_ID = 'cocodot-user-accuracy-fill';
const USER_ACC_LINE_LAYER_ID = 'cocodot-user-accuracy-line';
const ROUTE_SOURCE_ID = 'cocodot-route-line';
const ROUTE_CASING_LAYER_ID = 'cocodot-route-casing';
const ROUTE_STROKE_LAYER_ID = 'cocodot-route-stroke';

interface OpenMapViewProps extends MapCanvasCommonProps {
  mapLayerMode: MapLayerMode;
  glassEnabled?: boolean;
  droneHudActive?: boolean;
  reloadNonce?: number;
  initialCenterWgs?: { lng: number; lat: number; zoom?: number };
  onLoadError?: (reason: string | null) => void;
  onOpenKeyGuide?: () => void;
}

function getStyleUrl(theme: 'akari' | 'yoru', droneHudActive: boolean): string {
  return theme === 'yoru' || droneHudActive ? OPENFREEMAP_DARK_STYLE : OPENFREEMAP_LIGHT_STYLE;
}

function computeScale(map: maplibregl.Map): string {
  const zoom = map.getZoom();
  const lat = map.getCenter().lat || 29.55;
  // MapLibre uses 512px world tile scale at zoom 0
  const metersPerPx = (78271.51696 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  const raw = metersPerPx * 84;
  const steps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
  let best = steps[0];
  for (const s of steps) {
    if (s <= raw * 1.25) best = s;
  }
  return best >= 1000 ? `${best / 1000} km` : `${best} m`;
}

type GeoJsonPolygonFeatureCollection = {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: Record<string, never>;
    geometry: {
      type: 'Polygon';
      coordinates: Array<Array<[number, number]>>;
    };
  }>;
};

type GeoJsonLineFeatureCollection = {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: Record<string, never>;
    geometry: {
      type: 'LineString';
      coordinates: Array<[number, number]>;
    };
  }>;
};

function buildCircleGeoJson(
  lng: number,
  lat: number,
  radiusMeters: number,
  steps = 48,
): GeoJsonPolygonFeatureCollection {
  if (!isValidWgs84(lng, lat) || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    return emptyFeatureCollection();
  }
  const earthRadius = 6371008.8;
  const latRad = (lat * Math.PI) / 180;
  const dLat = (radiusMeters / earthRadius) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.01, Math.cos(latRad));
  const coords: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    coords.push([lng + dLng * Math.cos(theta), lat + dLat * Math.sin(theta)]);
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [coords],
        },
      },
    ],
  };
}

function emptyFeatureCollection(): { type: 'FeatureCollection'; features: [] } {
  return { type: 'FeatureCollection', features: [] };
}

/**
 * True open-source vector map powered by MapLibre GL JS + OpenFreeMap (OpenMapTiles / OpenStreetMap).
 * Operates natively in WGS-84 with zero API keys and explicit open attribution.
 */
export const OpenMapView = forwardRef<MapCameraHandle, OpenMapViewProps>(function OpenMapView(
  {
    mapLayerMode,
    glassEnabled = true,
    droneHudActive = false,
    reloadNonce = 0,
    initialCenterWgs,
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
    onLoadError,
    onOpenKeyGuide,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const toolLayersRef = useRef<ReturnType<typeof createOpenMapToolLayers> | null>(null);
  const styleLoadedRef = useRef(false);
  const activeStyleUrlRef = useRef<string>(getStyleUrl(theme, droneHudActive));
  const placeMarkersRef = useRef<maplibregl.Marker[]>([]);
  const routeMarkersRef = useRef<maplibregl.Marker[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const draftMarkerRef = useRef<maplibregl.Marker | null>(null);
  const hasFittedRef = useRef(false);
  const userInteractedRef = useRef(false);
  const lastLocatedKeyRef = useRef<string | null>(null);
  const initialCenterRef = useRef(initialCenterWgs);
  const initialUserLocRef = useRef(userLocation);
  initialUserLocRef.current = userLocation;
  const suppressFitRef = useRef(suppressInitialPlacesFit);
  suppressFitRef.current = suppressInitialPlacesFit;
  const [zoomLevel, setZoomLevel] = useState(11.5);
  const backdropRefresh = useMemo(() => createGlassBackdropRefresh(MAP_BACKDROP_SETTLE_DELAYS, true), []);

  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  const insetRef = useRef({ isMobile, rightInsetPx, bottomInsetPx });
  insetRef.current = { isMobile, rightInsetPx, bottomInsetPx };
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const droneHudRef = useRef(droneHudActive);
  droneHudRef.current = droneHudActive;
  const overlayStateRef = useRef({ distanceOverlay, userLocation, routeOverlay, theme });
  overlayStateRef.current = { distanceOverlay, userLocation, routeOverlay, theme };
  const toolStateRef = useRef({ vectorOverlays, rasterOverlays, sunOverlay });
  toolStateRef.current = { vectorOverlays, rasterOverlays, sunOverlay };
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
    onLoadError,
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
    onLoadError,
  };

  const syncGeoJsonOverlays = useMemo(
    () => (map: maplibregl.Map) => {
      if (!styleLoadedRef.current) return;
      const {
        distanceOverlay: dist,
        userLocation: uLoc,
        routeOverlay: route,
        theme: currentTheme,
      } = overlayStateRef.current;

      const distanceData = dist
        ? (() => {
            const wgs = gcjToSafeWgs84(dist.lng, dist.lat);
            return wgs ? buildCircleGeoJson(wgs.lng, wgs.lat, dist.radiusMeters) : emptyFeatureCollection();
          })()
        : emptyFeatureCollection();

      const distSource = map.getSource(DISTANCE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      if (distSource) {
        distSource.setData(distanceData);
      } else {
        map.addSource(DISTANCE_SOURCE_ID, { type: 'geojson', data: distanceData });
        map.addLayer({
          id: DISTANCE_FILL_LAYER_ID,
          type: 'fill',
          source: DISTANCE_SOURCE_ID,
          paint: { 'fill-color': '#2f6ef7', 'fill-opacity': 0.1 },
        });
        map.addLayer({
          id: DISTANCE_LINE_LAYER_ID,
          type: 'line',
          source: DISTANCE_SOURCE_ID,
          paint: {
            'line-color': '#2f6ef7',
            'line-width': 1.5,
            'line-dasharray': [4, 3],
          },
        });
      }

      const userAccData =
        uLoc && uLoc.accuracy > 0
          ? (() => {
              const wgs = gcjToSafeWgs84(uLoc.lng, uLoc.lat);
              return wgs ? buildCircleGeoJson(wgs.lng, wgs.lat, uLoc.accuracy) : emptyFeatureCollection();
            })()
          : emptyFeatureCollection();

      const userAccSource = map.getSource(USER_ACC_SOURCE_ID) as
        | maplibregl.GeoJSONSource
        | undefined;
      if (userAccSource) {
        userAccSource.setData(userAccData);
      } else {
        map.addSource(USER_ACC_SOURCE_ID, { type: 'geojson', data: userAccData });
        map.addLayer({
          id: USER_ACC_FILL_LAYER_ID,
          type: 'fill',
          source: USER_ACC_SOURCE_ID,
          paint: { 'fill-color': '#2f6ef7', 'fill-opacity': 0.14 },
        });
        map.addLayer({
          id: USER_ACC_LINE_LAYER_ID,
          type: 'line',
          source: USER_ACC_SOURCE_ID,
          paint: { 'line-color': '#2f6ef7', 'line-width': 1.2, 'line-opacity': 0.7 },
        });
      }

      const routeCoordinateList = resolveRoutePath(route, 'WGS84');
      const routeData: GeoJsonLineFeatureCollection =
        route && routeCoordinateList.length >= 2
          ? {
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  properties: {},
                  geometry: {
                    type: 'LineString',
                    coordinates: routeCoordinateList,
                  },
                },
              ],
            }
          : emptyFeatureCollection();

      const casingColor = currentTheme === 'yoru' ? '#161618' : '#ffffff';
      const strokeColor = currentTheme === 'yoru' ? '#5c87ff' : '#2f6ef7';
      const routeSource = map.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
      if (routeSource) {
        routeSource.setData(routeData);
        if (map.getLayer(ROUTE_CASING_LAYER_ID)) {
          map.setPaintProperty(ROUTE_CASING_LAYER_ID, 'line-color', casingColor);
        }
        if (map.getLayer(ROUTE_STROKE_LAYER_ID)) {
          map.setPaintProperty(ROUTE_STROKE_LAYER_ID, 'line-color', strokeColor);
          map.setPaintProperty(
            ROUTE_STROKE_LAYER_ID,
            'line-dasharray',
            route?.mode === 'driving' ? [1, 0] : [2.2, 1.5],
          );
        }
      } else {
        map.addSource(ROUTE_SOURCE_ID, { type: 'geojson', data: routeData });
        map.addLayer({
          id: ROUTE_CASING_LAYER_ID,
          type: 'line',
          source: ROUTE_SOURCE_ID,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': casingColor,
            'line-width': 7,
            'line-opacity': 0.85,
          },
        });
        map.addLayer({
          id: ROUTE_STROKE_LAYER_ID,
          type: 'line',
          source: ROUTE_SOURCE_ID,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': strokeColor,
            'line-width': 4,
            'line-opacity': 0.92,
            'line-dasharray': route?.mode === 'driving' ? [1, 0] : [2.2, 1.5],
          },
        });
      }
    },
    [],
  );

  // Initialize MapLibre GL JS instance once per glassEnabled mode
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initialStyle = getStyleUrl(themeRef.current, droneHudRef.current);
    activeStyleUrlRef.current = initialStyle;
    styleLoadedRef.current = false;

    const startCenter = initialCenterRef.current;
    const bootUserWgs = initialUserLocRef.current
      ? gcjToSafeWgs84(initialUserLocRef.current.lng, initialUserLocRef.current.lat)
      : null;
    // A persisted camera position from an older build may hold a coordinate MapLibre rejects.
    const safeStartCenter =
      bootUserWgs
        ? { lng: bootUserWgs.lng, lat: bootUserWgs.lat, zoom: 15.2 }
        : startCenter && isValidWgs84(startCenter.lng, startCenter.lat)
          ? startCenter
          : undefined;
    const webglOpts = getAmapWebglOptions(glassEnabled);
    const map = new maplibregl.Map({
      container: el,
      style: initialStyle,
      center: safeStartCenter ? [safeStartCenter.lng, safeStartCenter.lat] : [106.565, 29.555],
      zoom: safeStartCenter?.zoom ?? 11.5,
      minZoom: 2,
      maxZoom: 19,
      // One explicit credit block combines the base style and active reference overlays.
      attributionControl: false,
      canvasContextAttributes: {
        antialias: true,
        preserveDrawingBuffer: webglOpts.preserveDrawingBuffer,
      },
    });
    mapRef.current = map;
    const toolLayers = createOpenMapToolLayers(map, (id, message) =>
      callbacksRef.current.onTileError?.(id, message),
    );
    toolLayersRef.current = toolLayers;

    const registerCanvas = () => {
      try {
        const canvas = map.getCanvas();
        if (canvas instanceof HTMLCanvasElement) {
          setGlassSharedSceneCanvas(canvas);
        }
      } catch {
        // ignore during teardown
      }
    };

    const emitCamera = () => {
      const cb = callbacksRef.current.onCameraChange;
      if (!cb) return;
      const center = map.getCenter();
      const zoom = map.getZoom();
      const gcj = wgs84ToGcj02(center.lng, center.lat);
      const pitch = map.getPitch();
      const bearing = map.getBearing();
      cb({
        wgsLng: center.lng,
        wgsLat: center.lat,
        gcjLng: gcj.lng,
        gcjLat: gcj.lat,
        zoom,
        pitch,
        rotation: bearing,
        pitchDeg: pitch,
        rotationDeg: bearing,
        supports3d: true,
      });
    };

    const updateScale = () => {
      setZoomLevel(map.getZoom());
      callbacksRef.current.onScaleChange?.(computeScale(map));
      emitCamera();
      const notifyViewport = callbacksRef.current.onViewportChange;
      if (!notifyViewport) return;
      const center = map.getCenter();
      const wrapped = center.wrap();
      const shift = center.lng - wrapped.lng;
      const bounds = map.getBounds();
      notifyViewport({
        center: { lng: wrapped.lng, lat: wrapped.lat },
        zoom: map.getZoom(),
        bounds: {
          west: bounds.getWest() - shift,
          south: bounds.getSouth(),
          east: bounds.getEast() - shift,
          north: bounds.getNorth(),
        },
      });
    };
    const updateMotion = () => {
      emitCamera();
      registerCanvas();
      backdropRefresh.move();
    };
    const finishMotion = () => {
      updateScale();
      registerCanvas();
      backdropRefresh.settle();
    };

    // A style can load on the main thread while the worker that decodes tiles never starts,
    // which leaves a blank canvas that looks like a working map. Report these instead of
    // swallowing them just because `style.load` already fired.
    let fatalErrorReported = false;
    let tileWatchdog = 0;
    const reportFatal = (message: string) => {
      fatalErrorReported = true;
      callbacksRef.current.onLoadError?.(message);
    };
    const clearLoadError = () => {
      if (!fatalErrorReported) callbacksRef.current.onLoadError?.(null);
    };
    const clearTileWatchdog = () => {
      if (tileWatchdog) window.clearTimeout(tileWatchdog);
      tileWatchdog = 0;
    };
    // If the vector tiles are still missing well after the style arrived, say so: a blank map
    // with only the attribution showing must never pass for a rendered base map.
    const watchBaseTiles = () => {
      clearTileWatchdog();
      tileWatchdog = window.setTimeout(() => {
        tileWatchdog = 0;
        if (mapRef.current !== map || fatalErrorReported) return;
        let pending = false;
        try {
          const sources = map.getStyle()?.sources ?? {};
          for (const [id, source] of Object.entries(sources)) {
            if (source.type === 'vector' && !map.isSourceLoaded(id)) {
              pending = true;
              break;
            }
          }
        } catch {
          return;
        }
        if (pending) {
          reportFatal('开源底图瓦片加载超时：请检查网络后点击重新加载，或切换为高德底图');
        }
      }, BASE_TILE_TIMEOUT_MS);
    };

    const handleStyleLoad = () => {
      styleLoadedRef.current = true;
      clearLoadError();
      syncGeoJsonOverlays(map);
      const tools = toolStateRef.current;
      toolLayers.syncOverlays(tools.rasterOverlays ?? [], tools.vectorOverlays ?? []);
      toolLayers.syncSun(tools.sunOverlay);
      registerCanvas();
      backdropRefresh.settle();
      watchBaseTiles();
    };

    const handleLoad = () => {
      styleLoadedRef.current = true;
      clearLoadError();
      syncGeoJsonOverlays(map);
      registerCanvas();
      updateScale();
      backdropRefresh.settle();
      watchBaseTiles();
    };

    const handleError = (event: { error?: { message?: string }; sourceId?: string }) => {
      if (event.sourceId?.startsWith('cocodot-raster-')) return;
      const msg = event?.error?.message || '';
      if (!styleLoadedRef.current) {
        const offlineHint =
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? '当前处于离线状态，恢复网络后将自动重新加载底图'
            : msg
              ? '开源底图资源加载失败，请检查网络连接后重试'
              : '开源底图加载失败，请点击重新加载';
        callbacksRef.current.onLoadError?.(offlineHint);
        return;
      }
      if (FATAL_MAP_ERROR_PATTERN.test(msg)) {
        reportFatal(`开源底图渲染失败（${msg.slice(0, 120)}），请重新加载或切换地图引擎`);
      }
    };

    map.on('load', handleLoad);
    map.on('style.load', handleStyleLoad);
    map.on('error', handleError);
    map.on('move', updateMotion);
    map.on('zoom', updateMotion);
    map.on('rotate', updateMotion);
    map.on('pitch', updateMotion);
    map.on('moveend', finishMotion);
    map.on('zoomend', finishMotion);
    map.on('rotateend', finishMotion);
    map.on('pitchend', finishMotion);
    map.on('resize', updateScale);
    const markUserInteraction = (evt?: { originalEvent?: unknown }) => {
      if (evt && !evt.originalEvent) return;
      userInteractedRef.current = true;
      callbacksRef.current.onUserMapInteraction?.();
    };
    map.on('movestart', (evt) => {
      markUserInteraction(evt);
      backdropRefresh.cancel();
    });
    map.on('zoomstart', (evt) => {
      markUserInteraction(evt);
      backdropRefresh.cancel();
    });
    map.on('dragstart', (evt) => {
      markUserInteraction(evt);
      backdropRefresh.cancel();
    });
    registerCanvas();
    updateScale();

    // Unified click / right-click / touch long-press picking
    let lpTimer: number | null = null;
    let lpStart: { x: number; y: number } | null = null;
    let lastLongPressAt = 0;
    const clearLp = () => {
      if (lpTimer !== null) {
        window.clearTimeout(lpTimer);
        lpTimer = null;
      }
      lpStart = null;
    };

    map.on('click', (evt: maplibregl.MapMouseEvent) => {
      const target = evt.originalEvent?.target;
      if (target instanceof Element && target.closest('.maplibregl-marker, .maplibregl-ctrl')) {
        return;
      }
      if (pickModeRef.current) {
        callbacksRef.current.onMapPick({
          lng: evt.lngLat.lng,
          lat: evt.lngLat.lat,
          coordinateSystem: 'WGS84',
        });
      } else {
        callbacksRef.current.onMapTap?.({
          lng: evt.lngLat.lng,
          lat: evt.lngLat.lat,
          coordinateSystem: 'WGS84',
        });
        callbacksRef.current.onClearSelection();
      }
    });

    map.on('contextmenu', (evt: maplibregl.MapMouseEvent) => {
      evt.originalEvent.preventDefault();
      clearLp();
      if (performance.now() - lastLongPressAt < 700) return;
      lastLongPressAt = performance.now();
      callbacksRef.current.onMapPick({
        lng: evt.lngLat.lng,
        lat: evt.lngLat.lat,
        coordinateSystem: 'WGS84',
      });
    });

    map.on('movestart', clearLp);
    map.on('zoomstart', clearLp);
    map.on('dragstart', clearLp);

    const onTouchStart = (e: TouchEvent) => {
      clearLp();
      if (e.touches.length !== 1) return;
      const target = e.target;
      if (target instanceof Element && target.closest('.maplibregl-marker, .maplibregl-ctrl')) {
        return;
      }
      const t = e.touches[0];
      lpStart = { x: t.clientX, y: t.clientY };
      lpTimer = window.setTimeout(() => {
        if (!lpStart) return;
        const now = performance.now();
        if (now - lastLongPressAt < 700) {
          clearLp();
          return;
        }
        lastLongPressAt = now;
        const rect = el.getBoundingClientRect();
        const lngLat = map.unproject([lpStart.x - rect.left, lpStart.y - rect.top]);
        callbacksRef.current.onMapPick({
          lng: lngLat.lng,
          lat: lngLat.lat,
          coordinateSystem: 'WGS84',
        });
        clearLp();
      }, 560);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!lpStart) return;
      if (e.touches.length !== 1) {
        clearLp();
        return;
      }
      const t = e.touches[0];
      if (Math.hypot(t.clientX - lpStart.x, t.clientY - lpStart.y) > 10) clearLp();
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', clearLp, { passive: true });
    el.addEventListener('touchcancel', clearLp, { passive: true });

    const ro = new ResizeObserver(() => {
      if (!el.isConnected || mapRef.current !== map) return;
      try {
        map.resize();
      } catch {
        // ignore resize race
      }
    });
    ro.observe(el);

    return () => {
      clearLp();
      clearTileWatchdog();
      const center = map.getCenter();
      initialCenterRef.current = { lng: center.lng, lat: center.lat, zoom: map.getZoom() };
      backdropRefresh.cancel();
      setGlassSharedSceneCanvas(null);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', clearLp);
      el.removeEventListener('touchcancel', clearLp);
      ro.disconnect();
      placeMarkersRef.current.forEach((m) => m.remove());
      placeMarkersRef.current = [];
      routeMarkersRef.current.forEach((m) => m.remove());
      routeMarkersRef.current = [];
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      draftMarkerRef.current?.remove();
      draftMarkerRef.current = null;
      toolLayers.dispose();
      toolLayersRef.current = null;
      mapRef.current = null;
      styleLoadedRef.current = false;
      try {
        map.remove();
      } catch {
        // ignore cleanup race
      }
    };
  }, [glassEnabled, backdropRefresh, syncGeoJsonOverlays]);

  // Switch OpenFreeMap vector style cleanly between light (liberty) and dark themes or reload on network recovery
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const desiredStyle = getStyleUrl(theme, droneHudActive);
    if (desiredStyle === activeStyleUrlRef.current && reloadNonce === 0) {
      return;
    }
    activeStyleUrlRef.current = desiredStyle;
    styleLoadedRef.current = false;
    try {
      map.setStyle(desiredStyle, { diff: false });
    } catch {
      // ignore if map is tearing down
    }
  }, [theme, droneHudActive, reloadNonce]);

  useEffect(() => {
    if (styleLoadedRef.current) toolLayersRef.current?.syncOverlays(rasterOverlays ?? [], vectorOverlays ?? []);
  }, [rasterOverlays, vectorOverlays]);

  useEffect(() => {
    if (styleLoadedRef.current) toolLayersRef.current?.syncSun(sunOverlay);
  }, [sunOverlay]);

  // Camera imperative handle (incoming lng/lat from App are GCJ-02 display coords -> convert to WGS-84)
  useImperativeHandle(ref, () => ({
    flyTo: (amapLng, amapLat, zoom) => {
      const map = mapRef.current;
      if (!map) return;
      const wgs = gcjToSafeWgs84(amapLng, amapLat);
      if (!wgs) return;
      const targetZoom = zoom !== undefined ? Math.max(2, zoom - 0.5) : Math.max(map.getZoom(), 13.5);
      const { rightInsetPx: rInset, bottomInsetPx: bInset } = insetRef.current;
      map.flyTo({
        center: [wgs.lng, wgs.lat],
        zoom: targetZoom,
        padding: {
          top: 40,
          left: 40,
          right: 40 + rInset,
          bottom: 40 + bInset,
        },
        duration: 420,
      });
    },
    jumpTo: (amapLng, amapLat, zoom) => {
      const map = mapRef.current;
      if (!map) return;
      const wgs = gcjToSafeWgs84(amapLng, amapLat);
      if (!wgs) return;
      map.jumpTo({ center: [wgs.lng, wgs.lat], zoom: Math.max(2, zoom - 0.5) });
    },
    easeZoomTo: (amapLng, amapLat, zoom, durationMs = 950) => {
      const map = mapRef.current;
      if (!map) return;
      const wgs = gcjToSafeWgs84(amapLng, amapLat);
      if (!wgs) return;
      map.easeTo({
        center: [wgs.lng, wgs.lat],
        zoom: Math.max(2, zoom - 0.5),
        duration: Math.max(250, durationMs),
      });
    },
    setCamera3d: (options) => {
      const map = mapRef.current;
      if (!map) return;
      const next: maplibregl.CameraOptions = {};
      if (options.lng !== undefined && options.lat !== undefined) {
        const wgs = gcjToSafeWgs84(options.lng, options.lat);
        if (!wgs) return;
        next.center = [wgs.lng, wgs.lat];
      }
      if (options.zoom !== undefined) {
        next.zoom = Math.max(2, options.zoom - 0.5);
      }
      if (options.pitch !== undefined) {
        next.pitch = options.pitch;
      }
      if (options.rotation !== undefined) {
        next.bearing = -options.rotation;
      }
      if (options.immediate) {
        map.jumpTo(next);
      } else {
        map.easeTo({ ...next, duration: Math.max(250, options.durationMs ?? 950) });
      }
    },
    resetNorth: () => {
      const map = mapRef.current;
      if (!map) return;
      const reduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      map.easeTo({ bearing: 0, pitch: 0, duration: reduced ? 0 : 420 });
    },
    getVisibleCenterWgs: (insets) => {
      const map = mapRef.current;
      const el = containerRef.current;
      if (!map || !el || typeof map.unproject !== 'function') return null;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width <= 0 || height <= 0) return null;
      const top = insets.topInsetPx ?? 0;
      const right = insets.isMobile ? 0 : insets.rightInsetPx;
      const bottom = insets.isMobile ? insets.bottomInsetPx : 0;
      const x = Math.max(0, Math.min(width, (width - right) / 2));
      const y = Math.max(0, Math.min(height, top + Math.max(0, height - top - bottom) / 2));
      try {
        const lngLat = map.unproject([x, y]).wrap();
        return isValidWgs84(lngLat.lng, lngLat.lat) ? { lng: lngLat.lng, lat: lngLat.lat } : null;
      } catch {
        return null;
      }
    },
    zoomIn: () => mapRef.current?.zoomIn(),
    zoomOut: () => mapRef.current?.zoomOut(),
    fitPlaces: (list) => {
      const map = mapRef.current;
      if (!map || list.length === 0) return;
      const { rightInsetPx: rInset, bottomInsetPx: bInset } = insetRef.current;
      fitCameraToPoints<maplibregl.LngLatBounds>(map, () => new maplibregl.LngLatBounds(), list.map((p) => p.coordinate), {
        duration: 420,
        singleZoom: 13.5,
        maxZoom: 14.5,
        padding: { top: 64, left: 48, right: 48 + rInset, bottom: 86 + bInset },
      });
    },
    fitCoordinates: (coords) => {
      const map = mapRef.current;
      if (!map || coords.length === 0) return;
      const { rightInsetPx: rInset, bottomInsetPx: bInset } = insetRef.current;
      const points = coords
        .map((c) => gcjToSafeWgs84(c.lng, c.lat))
        .filter((point): point is { lng: number; lat: number } => point !== null);
      fitCameraToPoints<maplibregl.LngLatBounds>(map, () => new maplibregl.LngLatBounds(), points, {
        duration: 420,
        singleZoom: 13.5,
        maxZoom: 14.5,
        padding: { top: 64, left: 48, right: 48 + rInset, bottom: 86 + bInset },
      });
    },
  }));

  // Initial fit to user's places once on mount (waits while startup auto-locate is pending)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || hasFittedRef.current || places.length === 0) return;
    if (suppressInitialPlacesFit || initialUserLocRef.current || userInteractedRef.current) {
      return;
    }
    const points = validWgsPoints(places.map((p) => p.coordinate));
    if (points.length === 0) return;
    hasFittedRef.current = true;
    const { rightInsetPx: rInset, bottomInsetPx: bInset } = insetRef.current;
    fitCameraToPoints<maplibregl.LngLatBounds>(map, () => new maplibregl.LngLatBounds(), points, {
      duration: 0,
      singleZoom: 13.5,
      maxZoom: 13.5,
      padding: { top: 60, left: 44, right: 44 + rInset, bottom: 120 + bInset },
    });
  }, [places, suppressInitialPlacesFit]);

  // Render place markers (with screen-space clustering when zoomed out)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    placeMarkersRef.current.forEach((m) => m.remove());
    placeMarkersRef.current = [];

    const shouldCluster = zoomLevel <= 12.2 && places.length > 1;
    const clusterRadiusPx = 46;
    const clusters: Array<{ places: PlaceSummary[]; x: number; y: number }> = [];
    // Drop legacy records whose stored coordinate is out of range before they reach MapLibre.
    const placeablePlaces = places.filter((place) => isValidWgs84(place.coordinate.lng, place.coordinate.lat));

    for (const place of placeablePlaces) {
      if (place.id === selectedPlaceId) continue;
      if (!shouldCluster) {
        clusters.push({ places: [place], x: 0, y: 0 });
        continue;
      }
      const pt = map.project([place.coordinate.lng, place.coordinate.lat]);
      const match = clusters.find((c) => Math.hypot(c.x - pt.x, c.y - pt.y) < clusterRadiusPx);
      if (match) {
        match.places.push(place);
      } else {
        clusters.push({ places: [place], x: pt.x, y: pt.y });
      }
    }

    for (const group of clusters) {
      if (group.places.length === 1) {
        const p = group.places[0];
        const el = buildPlacePinElement(p, false, basketIds.has(p.id), pinnedPlaceIds?.has(p.id));
        el.addEventListener('click', (evt) => {
          evt.stopPropagation();
          glassHaptics.selection();
          callbacksRef.current.onSelectPlace(p.id);
        });
        const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([p.coordinate.lng, p.coordinate.lat])
          .addTo(map);
        placeMarkersRef.current.push(marker);
      } else {
        const avgLat = group.places.reduce((sum, p) => sum + p.coordinate.lat, 0) / group.places.length;
        const avgLng = group.places.reduce((sum, p) => sum + p.coordinate.lng, 0) / group.places.length;
        const el = document.createElement('div');
        el.className = 'amap-cluster-dot';
        el.textContent = String(group.places.length);
        el.addEventListener('click', (evt) => {
          evt.stopPropagation();
          glassHaptics.selection();
          fitCameraToPoints<maplibregl.LngLatBounds>(map, () => new maplibregl.LngLatBounds(), group.places.map((p) => p.coordinate), {
            duration: 380,
            singleZoom: Math.min(16.5, zoomLevel + 3),
            padding: 64,
          });
        });
        const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([avgLng, avgLat])
          .addTo(map);
        placeMarkersRef.current.push(marker);
      }
    }

    if (selectedPlaceId) {
      const sel = placeablePlaces.find((p) => p.id === selectedPlaceId);
      if (sel) {
        const el = buildPlacePinElement(sel, true, basketIds.has(sel.id), pinnedPlaceIds?.has(sel.id));
        el.style.zIndex = '50';
        el.addEventListener('click', (evt) => {
          evt.stopPropagation();
          glassHaptics.selection();
          callbacksRef.current.onSelectPlace(sel.id);
        });
        const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([sel.coordinate.lng, sel.coordinate.lat])
          .addTo(map);
        placeMarkersRef.current.push(marker);
      }
    }
  }, [places, selectedPlaceId, basketIds, pinnedPlaceIds, zoomLevel, glassEnabled]);

  // Render vector overlays (distance circle, user accuracy circle, route polyline) + DOM markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    syncGeoJsonOverlays(map);

    // User location blue pulsing dot + smooth flyTo (OPT-04)
    const userWgs = userLocation ? gcjToSafeWgs84(userLocation.lng, userLocation.lat) : null;
    userMarkerRef.current?.remove();
    userMarkerRef.current = null;
    if (userLocation && userWgs) {
      const el = document.createElement('div');
      el.className = 'map-user-dot-amap';
      el.innerHTML = '<span class="map-user-dot-core"></span>';
      userMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([userWgs.lng, userWgs.lat])
        .addTo(map);

      const locKey = `${userLocation.lng.toFixed(6)},${userLocation.lat.toFixed(6)},${Math.round(userLocation.accuracy)},${userLocation.seq ?? 0}`;
      if (lastLocatedKeyRef.current !== locKey) {
        lastLocatedKeyRef.current = locKey;
        if (!userLocation.skipCamera) {
          hasFittedRef.current = true;
          const reduced =
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          const { rightInsetPx: rInset, bottomInsetPx: bInset } = insetRef.current;
          map.flyTo({
            center: [userWgs.lng, userWgs.lat],
            zoom: Math.max(map.getZoom(), 15.2),
            padding: {
              top: 40,
              left: 40,
              right: 40 + rInset,
              bottom: 40 + bInset,
            },
            duration: reduced ? 0 : 420,
          });
        }
      }
    } else {
      lastLocatedKeyRef.current = null;
    }

    // Route stop badges
    routeMarkersRef.current.forEach((m) => m.remove());
    routeMarkersRef.current = [];
    if (routeOverlay && routeOverlay.points.length >= 2) {
      routeOverlay.points.forEach((pt, idx) => {
        const w = gcjToSafeWgs84(pt.lng, pt.lat);
        if (!w) return;
        const badge =
          pt.kind === 'origin'
            ? '起'
            : pt.kind === 'destination'
              ? '终'
              : String(pt.index ?? idx + 1);
        const el = document.createElement('div');
        el.className = `route-map-badge ${pt.completed ? 'done' : ''} ${pt.kind === 'origin' ? 'origin' : ''}`;
        el.textContent = badge;
        const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([w.lng, w.lat])
          .addTo(map);
        routeMarkersRef.current.push(marker);
      });
    }
  }, [userLocation, distanceOverlay, routeOverlay, theme, glassEnabled, syncGeoJsonOverlays]);

  // Sync draggable draft pin (OPT-04: matches AmapView drag-to-adjust experience)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!draftPin) {
      draftMarkerRef.current?.remove();
      draftMarkerRef.current = null;
      return;
    }

    const wgs = gcjToSafeWgs84(draftPin.lng, draftPin.lat);
    if (!wgs) {
      draftMarkerRef.current?.remove();
      draftMarkerRef.current = null;
      return;
    }
    if (draftMarkerRef.current) {
      draftMarkerRef.current.setLngLat([wgs.lng, wgs.lat]);
      return;
    }

    const el = document.createElement('div');
    el.className = 'amap-draft-pin';
    el.innerHTML = `
      <span class="map-draft-ring"></span>
      <span class="map-draft-head"><span class="map-draft-dot"></span></span>
      <span class="map-draft-tip"></span>
      <span class="map-draft-tag">新位置 · 可拖动</span>
    `;
    const marker = new maplibregl.Marker({
      element: el,
      anchor: 'bottom',
      draggable: true,
    })
      .setLngLat([wgs.lng, wgs.lat])
      .addTo(map);
    marker.on('dragstart', () => {
      glassHaptics.pickup();
    });
    marker.on('dragend', () => {
      const pos = marker.getLngLat();
      callbacksRef.current.onMapPick({
        lng: pos.lng,
        lat: pos.lat,
        coordinateSystem: 'WGS84',
      });
    });
    draftMarkerRef.current = marker;
  }, [draftPin, glassEnabled]);

  useEffect(() => {
    if (mapRef.current) backdropRefresh.settle();
  }, [
    backdropRefresh,
    theme,
    mapLayerMode,
    zoomLevel,
    places,
    selectedPlaceId,
    basketIds,
    draftPin,
    userLocation,
    distanceOverlay,
    routeOverlay,
  ]);

  const layerNoticeText =
    !droneHudActive && mapLayerMode === 'satellite'
      ? '开源矢量底图暂不含卫星影像'
      : !droneHudActive && mapLayerMode === 'traffic'
        ? '开源矢量底图暂不含实时路况'
        : null;

  const isDarkOpenStyle = theme === 'yoru' && !droneHudActive;

  return (
    <div
      className={`open-map-host ${pickMode ? 'picking' : ''}`}
      data-openmap-dark={isDarkOpenStyle ? 'true' : undefined}
    >
      <div ref={containerRef} className="open-map-canvas" aria-label="OpenFreeMap 开源矢量底图" />
      <MapSourceAttribution engine="open" extra={overlayAttributions} />
      {layerNoticeText && (
        <div className="am-traffic-notice ya-glass-strong" data-glass-tier="veil">
          <span>{layerNoticeText}</span>
          {onOpenKeyGuide && (
            <button type="button" onClick={onOpenKeyGuide}>
              配置高德 Key
            </button>
          )}
        </div>
      )}
    </div>
  );
});
