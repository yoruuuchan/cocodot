import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../../api/client';
import type { MapLayerMode, PlaceSummary } from '../../api/types';
import { gcj02ToWgs84, wgs84ToGcj02 } from '../../local/coords';
import { glassHaptics } from '../../utils/glassHaptics';
import {
  createGlassBackdropRefresh,
  MAP_BACKDROP_SETTLE_DELAYS,
} from '../liquid-glass/backdrop-refresh';
import { AIRSPACE_MAX_NATIVE_ZOOM, AIRSPACE_MIN_ZOOM, AIRSPACE_TILE_BASE_URL } from './airspaceTiles';
import { djiRequestBounds } from './djiZones';
import type { MapCameraHandle, MapCanvasCommonProps } from './FallbackCanvasMap';
import { buildMarkerSvgHtml, getMarkerVisual } from './markerStyle';

interface OpenMapViewProps extends MapCanvasCommonProps {
  mapLayerMode: MapLayerMode;
  airspaceOverlayEnabled: boolean;
  onOpenKeyGuide?: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeScale(map: L.Map): string {
  const zoom = map.getZoom();
  const lat = map.getCenter().lat || 29.55;
  const metersPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  const raw = metersPerPx * 84;
  const steps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
  let best = steps[0];
  for (const s of steps) {
    if (s <= raw * 1.25) best = s;
  }
  return best >= 1000 ? `${best / 1000} km` : `${best} m`;
}

function createPinIcon(
  place: PlaceSummary,
  selected: boolean,
  inBasket: boolean,
): L.DivIcon {
  const visual = getMarkerVisual(place.category, place.status);
  const bg = selected ? 'var(--ember-500)' : visual.color;
  const svg = buildMarkerSvgHtml(visual.iconKey, selected ? 16 : 14);
  const pulse = selected ? `<span class="map-pin-pulse" style="background:${visual.color}"></span>` : '';
  const basketPip = inBasket ? '<span class="map-pin-basket-pip"></span>' : '';
  const labelHtml = selected
    ? `<span class="map-pin-label selected">${escapeHtml(place.name)}</span>`
    : `<span class="map-pin-label amap-hover-label">${escapeHtml(place.name)}</span>`;
  const html = `
    <div class="amap-pin-wrap ${selected ? 'selected' : ''} ${inBasket ? 'in-basket' : ''}">
      ${pulse}
      <span class="map-pin-head" style="background:${bg}">
        ${svg}
        ${basketPip}
      </span>
      <span class="map-pin-tip" style="border-top-color:${bg}"></span>
      ${labelHtml}
    </div>
  `;
  return L.divIcon({
    className: 'open-leaflet-div-icon',
    html,
    iconSize: selected ? [36, 44] : [32, 40],
    iconAnchor: selected ? [18, 42] : [16, 38],
  });
}

function createClusterIcon(count: number): L.DivIcon {
  return L.divIcon({
    className: 'open-leaflet-div-icon',
    html: `<div class="amap-cluster-dot">${count}</div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

/**
 * Free, zero-API-key real map powered by Leaflet + CARTO Voyager/Dark Matter + Esri Satellite.
 * Uses pure WGS84 coordinates (zero GCJ-02 offset) and gracefully falls back to Esri Street
 * if CARTO tiles ever throttle.
 */
export const OpenMapView = forwardRef<MapCameraHandle, OpenMapViewProps>(function OpenMapView(
  {
    mapLayerMode,
    airspaceOverlayEnabled,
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
    onOpenKeyGuide,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayersRef = useRef<L.TileLayer[]>([]);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const overlaysLayerRef = useRef<L.LayerGroup | null>(null);
  const djiRendererRef = useRef<L.SVG | null>(null);
  const hasFittedRef = useRef(false);
  const [zoomLevel, setZoomLevel] = useState(12);
  const backdropRefresh = useMemo(() => createGlassBackdropRefresh(MAP_BACKDROP_SETTLE_DELAYS), []);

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

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [29.555, 106.565],
      zoom: 12,
      minZoom: 3,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
    });

    const airspacePane = map.createPane('airspace');
    // Above tilePane (200), below overlayPane (400) and markerPane (600).
    airspacePane.style.zIndex = '350';
    airspacePane.style.pointerEvents = 'none';

    const djiPane = map.createPane('djiZones');
    // DJI polygons sit above the blue/white airspace tiles but below markers.
    djiPane.style.zIndex = '360';
    djiPane.style.pointerEvents = 'none';
    djiRendererRef.current = L.svg({ pane: 'djiZones', padding: 0.5 });

    const markersGroup = L.layerGroup().addTo(map);
    const overlaysGroup = L.layerGroup().addTo(map);
    markersLayerRef.current = markersGroup;
    overlaysLayerRef.current = overlaysGroup;
    mapRef.current = map;

    const emitCamera = () => {
      const cb = callbacksRef.current.onCameraChange;
      if (!cb) return;
      const center = map.getCenter();
      const zoom = map.getZoom();
      const gcj = wgs84ToGcj02(center.lng, center.lat);
      cb({ wgsLng: center.lng, wgsLat: center.lat, gcjLng: gcj.lng, gcjLat: gcj.lat, zoom });
    };

    const updateScale = () => {
      setZoomLevel(map.getZoom());
      callbacksRef.current.onScaleChange?.(computeScale(map));
      emitCamera();
    };
    const updateMotion = () => {
      emitCamera();
      backdropRefresh.move();
    };
    const finishMotion = () => {
      updateScale();
      backdropRefresh.settle();
    };
    map.on('move zoom', updateMotion);
    map.on('zoomend moveend', finishMotion);
    map.on('movestart zoomstart dragstart', backdropRefresh.cancel);
    updateScale();

    // Unified long-press / contextmenu / pick submission with gesture deduplication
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

    map.on('click', (evt: L.LeafletMouseEvent) => {
      if (pickModeRef.current) {
        callbacksRef.current.onMapPick({
          lng: evt.latlng.lng,
          lat: evt.latlng.lat,
          coordinateSystem: 'WGS84',
        });
      } else {
        callbacksRef.current.onClearSelection();
      }
    });

    map.on('contextmenu', (evt: L.LeafletMouseEvent) => {
      evt.originalEvent.preventDefault();
      clearLp();
      if (performance.now() - lastLongPressAt < 700) return;
      lastLongPressAt = performance.now();
      callbacksRef.current.onMapPick({
        lng: evt.latlng.lng,
        lat: evt.latlng.lat,
        coordinateSystem: 'WGS84',
      });
    });

    map.on('movestart zoomstart dragstart', clearLp);

    const onTouchStart = (e: TouchEvent) => {
      clearLp();
      if (e.touches.length !== 1) return;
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
        const pt = L.point(lpStart.x - rect.left, lpStart.y - rect.top);
        const latlng = map.containerPointToLatLng(pt);
        callbacksRef.current.onMapPick({
          lng: latlng.lng,
          lat: latlng.lat,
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
        map.invalidateSize(false);
      } catch {
        // ignore if Leaflet is tearing down
      }
    });
    ro.observe(el);

    return () => {
      clearLp();
      map.off('move zoom', updateMotion);
      map.off('zoomend moveend', finishMotion);
      map.off('movestart zoomstart dragstart', backdropRefresh.cancel);
      for (const layer of tileLayersRef.current) layer.off('load', backdropRefresh.settle);
      backdropRefresh.cancel();
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', clearLp);
      el.removeEventListener('touchcancel', clearLp);
      ro.disconnect();
      mapRef.current = null;
      try {
        map.stop();
        map.remove();
      } catch {
        // ignore Leaflet cleanup race on fast unmount
      }
      markersLayerRef.current = null;
      overlaysLayerRef.current = null;
      djiRendererRef.current = null;
      tileLayersRef.current = [];
    };
  }, [backdropRefresh]);

  // Swap zero-key Esri ArcGIS tile layers cleanly for vector / traffic / satellite & akari / yoru theme
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const layer of tileLayersRef.current) {
      layer.off('load', backdropRefresh.settle);
      map.removeLayer(layer);
    }
    tileLayersRef.current = [];
    const addTileLayer = (url: string, options: L.TileLayerOptions) =>
      L.tileLayer(url, options).on('load', backdropRefresh.settle).addTo(map);

    if (mapLayerMode === 'satellite') {
      const sat = addTileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19, maxNativeZoom: 17, crossOrigin: true },
      );
      const roads = addTileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19, maxNativeZoom: 15, opacity: 0.72, crossOrigin: true },
      );
      const placesRef = addTileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19, maxNativeZoom: 15, opacity: 0.92, crossOrigin: true },
      );
      tileLayersRef.current = [sat, roads, placesRef];
      return;
    }

    if (theme === 'yoru') {
      const darkBase = addTileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19, maxNativeZoom: 16, crossOrigin: true },
      );
      const darkRef = addTileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19, maxNativeZoom: 16, opacity: 0.92, crossOrigin: true },
      );
      tileLayersRef.current = [darkBase, darkRef];
      return;
    }

    const lightBase = addTileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, maxNativeZoom: 16, crossOrigin: true },
    );
    const lightRef = addTileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, maxNativeZoom: 16, opacity: 0.94, crossOrigin: true },
    );
    tileLayersRef.current = [lightBase, lightRef];
  }, [mapLayerMode, theme, backdropRefresh]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !airspaceOverlayEnabled) return;

    const layer = L.tileLayer(`${AIRSPACE_TILE_BASE_URL}/{z}/{x}/{y}.png`, {
      pane: 'airspace',
      minZoom: AIRSPACE_MIN_ZOOM,
      maxZoom: map.getMaxZoom(),
      maxNativeZoom: AIRSPACE_MAX_NATIVE_ZOOM,
    }).on('load', backdropRefresh.settle).addTo(map);

    return () => {
      layer.off('load', backdropRefresh.settle).remove();
    };
  }, [airspaceOverlayEnabled, backdropRefresh]);

  // DJI FlySafe restricted zones, fetched in WGS84 for the current Leaflet bounds.
  useEffect(() => {
    const map = mapRef.current;
    const renderer = djiRendererRef.current;
    if (!map || !renderer || !airspaceOverlayEnabled) return;

    let layers: L.Polygon[] = [];
    let controller: AbortController | null = null;
    let timer: number | null = null;

    const clear = () => {
      layers.forEach((layer) => layer.remove());
      layers = [];
    };

    const refresh = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const visible = map.getBounds();
      const bounds = djiRequestBounds({
        west: visible.getWest(),
        south: visible.getSouth(),
        east: visible.getEast(),
        north: visible.getNorth(),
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
          for (const zone of zones) {
            for (const polygon of zone.polygons) {
              const ring = polygon.map(([lng, lat]) => [lat, lng] as [number, number]);
              layers.push(
                L.polygon(ring, {
                  pane: 'djiZones',
                  renderer,
                  color: zone.color,
                  weight: 1,
                  opacity: 0.8,
                  fillColor: zone.color,
                  fillOpacity: 0.18,
                  interactive: false,
                }).addTo(map),
              );
            }
          }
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

    map.on('moveend zoomend resize', schedule);
    refresh();

    return () => {
      map.off('moveend zoomend resize', schedule);
      if (timer !== null) window.clearTimeout(timer);
      controller?.abort();
      clear();
    };
  }, [airspaceOverlayEnabled, backdropRefresh]);

  // Camera imperative handle (incoming lng/lat from App are GCJ-02 display coords -> convert to WGS84)
  useImperativeHandle(ref, () => ({
    flyTo: (amapLng, amapLat, zoom) => {
      const map = mapRef.current;
      if (!map) return;
      const wgs = gcj02ToWgs84(amapLng, amapLat);
      const targetZoom = zoom ?? Math.max(map.getZoom(), 14);
      const { rightInsetPx: rInset, bottomInsetPx: bInset } = insetRef.current;
      if (rInset > 0 || bInset > 0) {
        const pt = map.project([wgs.lat, wgs.lng], targetZoom);
        const shifted = map.unproject(
          L.point(pt.x + rInset * 0.5, pt.y + bInset * 0.42),
          targetZoom,
        );
        map.flyTo(shifted, targetZoom, { duration: 0.42 });
      } else {
        map.flyTo([wgs.lat, wgs.lng], targetZoom, { duration: 0.42 });
      }
    },
    jumpTo: (amapLng, amapLat, zoom) => {
      const map = mapRef.current;
      if (!map) return;
      const wgs = gcj02ToWgs84(amapLng, amapLat);
      map.setView([wgs.lat, wgs.lng], zoom, { animate: false });
    },
    easeZoomTo: (amapLng, amapLat, zoom, durationMs = 950) => {
      const map = mapRef.current;
      if (!map) return;
      const wgs = gcj02ToWgs84(amapLng, amapLat);
      map.flyTo([wgs.lat, wgs.lng], zoom, {
        duration: Math.max(0.25, durationMs / 1000),
        easeLinearity: 0.22,
      });
    },
    setCamera3d: (options) => {
      const map = mapRef.current;
      if (!map) return;
      if (options.lng !== undefined && options.lat !== undefined && options.zoom !== undefined) {
        const wgs = gcj02ToWgs84(options.lng, options.lat);
        if (options.immediate) {
          map.setView([wgs.lat, wgs.lng], options.zoom, { animate: false });
        } else {
          map.flyTo([wgs.lat, wgs.lng], options.zoom, {
            duration: Math.max(0.25, (options.durationMs ?? 950) / 1000),
            easeLinearity: 0.22,
          });
        }
      }
    },
    zoomIn: () => mapRef.current?.zoomIn(),
    zoomOut: () => mapRef.current?.zoomOut(),
    fitPlaces: (list) => {
      const map = mapRef.current;
      if (!map || list.length === 0) return;
      if (list.length === 1) {
        const p = list[0];
        map.setView([p.coordinate.lat, p.coordinate.lng], 14);
        return;
      }
      const bounds = L.latLngBounds(
        list.map((p) => [p.coordinate.lat, p.coordinate.lng] as [number, number]),
      );
      map.fitBounds(bounds, {
        paddingTopLeft: [48, 64],
        paddingBottomRight: [48 + insetRef.current.rightInsetPx, 86 + insetRef.current.bottomInsetPx],
        maxZoom: 15,
      });
    },
    fitCoordinates: (coords) => {
      const map = mapRef.current;
      if (!map || coords.length === 0) return;
      const wgsPoints = coords.map((c) => {
        const w = gcj02ToWgs84(c.lng, c.lat);
        return [w.lat, w.lng] as [number, number];
      });
      if (wgsPoints.length === 1) {
        map.setView(wgsPoints[0], 14);
        return;
      }
      map.fitBounds(L.latLngBounds(wgsPoints), {
        paddingTopLeft: [48, 64],
        paddingBottomRight: [48 + insetRef.current.rightInsetPx, 86 + insetRef.current.bottomInsetPx],
        maxZoom: 15,
      });
    },
  }));

  // Initial fit to user's places once on mount
  useEffect(() => {
    const map = mapRef.current;
    if (!map || hasFittedRef.current || places.length === 0) return;
    hasFittedRef.current = true;
    if (places.length === 1) {
      map.setView([places[0].coordinate.lat, places[0].coordinate.lng], 14);
    } else {
      const bounds = L.latLngBounds(
        places.map((p) => [p.coordinate.lat, p.coordinate.lng] as [number, number]),
      );
      map.fitBounds(bounds, {
        paddingTopLeft: [44, 60],
        paddingBottomRight: [44, 120],
        maxZoom: 14,
      });
    }
  }, [places]);

  // Render place markers (with clean screen-space clustering when zoomed out)
  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    const shouldCluster = zoomLevel <= 13 && places.length > 1;
    const clusterRadiusPx = 46;
    const clusters: Array<{ places: PlaceSummary[]; x: number; y: number }> = [];

    for (const place of places) {
      if (place.id === selectedPlaceId) continue;
      if (!shouldCluster) {
        clusters.push({ places: [place], x: 0, y: 0 });
        continue;
      }
      const pt = map.latLngToContainerPoint([place.coordinate.lat, place.coordinate.lng]);
      const match = clusters.find(
        (c) => Math.hypot(c.x - pt.x, c.y - pt.y) < clusterRadiusPx,
      );
      if (match) {
        match.places.push(place);
      } else {
        clusters.push({ places: [place], x: pt.x, y: pt.y });
      }
    }

    for (const group of clusters) {
      if (group.places.length === 1) {
        const p = group.places[0];
        const marker = L.marker([p.coordinate.lat, p.coordinate.lng], {
          icon: createPinIcon(p, false, basketIds.has(p.id)),
        });
        marker.on('click', (evt) => {
          L.DomEvent.stopPropagation(evt);
          glassHaptics.selection();
          callbacksRef.current.onSelectPlace(p.id);
        });
        marker.addTo(layer);
      } else {
        const avgLat = group.places.reduce((sum, p) => sum + p.coordinate.lat, 0) / group.places.length;
        const avgLng = group.places.reduce((sum, p) => sum + p.coordinate.lng, 0) / group.places.length;
        const marker = L.marker([avgLat, avgLng], {
          icon: createClusterIcon(group.places.length),
        });
        marker.on('click', (evt) => {
          L.DomEvent.stopPropagation(evt);
          glassHaptics.selection();
          const bounds = L.latLngBounds(
            group.places.map((p) => [p.coordinate.lat, p.coordinate.lng] as [number, number]),
          );
          map.fitBounds(bounds, { padding: [64, 64], maxZoom: Math.min(17, zoomLevel + 3) });
        });
        marker.addTo(layer);
      }
    }

    // Selected place marker always renders on top with title pill
    if (selectedPlaceId) {
      const sel = places.find((p) => p.id === selectedPlaceId);
      if (sel) {
        const marker = L.marker([sel.coordinate.lat, sel.coordinate.lng], {
          icon: createPinIcon(sel, true, basketIds.has(sel.id)),
          zIndexOffset: 500,
        });
        marker.on('click', (evt) => {
          L.DomEvent.stopPropagation(evt);
          glassHaptics.selection();
          callbacksRef.current.onSelectPlace(sel.id);
        });
        marker.addTo(layer);
      }
    }
  }, [places, selectedPlaceId, basketIds, zoomLevel]);

  // Render overlays: draftPin, userLocation, distanceOverlay, routeOverlay
  useEffect(() => {
    const layer = overlaysLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (distanceOverlay) {
      const wgs = gcj02ToWgs84(distanceOverlay.lng, distanceOverlay.lat);
      L.circle([wgs.lat, wgs.lng], {
        radius: distanceOverlay.radiusMeters,
        color: '#4f6ce8',
        weight: 1.5,
        dashArray: '6 5',
        fillColor: '#4f6ce8',
        fillOpacity: 0.1,
      }).addTo(layer);
    }

    if (userLocation) {
      const wgs = gcj02ToWgs84(userLocation.lng, userLocation.lat);
      if (userLocation.accuracy > 0) {
        L.circle([wgs.lat, wgs.lng], {
          radius: userLocation.accuracy,
          color: '#2f6ef7',
          weight: 1,
          fillColor: '#2f6ef7',
          fillOpacity: 0.14,
        }).addTo(layer);
      }
      L.marker([wgs.lat, wgs.lng], {
        icon: L.divIcon({
          className: 'open-leaflet-div-icon',
          html: '<div class="map-user-dot-amap"><span class="map-user-dot-core"></span></div>',
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        }),
        interactive: false,
      }).addTo(layer);
    }

    if (draftPin) {
      const wgs = gcj02ToWgs84(draftPin.lng, draftPin.lat);
      L.marker([wgs.lat, wgs.lng], {
        icon: L.divIcon({
          className: 'open-leaflet-div-icon',
          html: '<div class="map-distance-anchor-amap"><span class="map-distance-anchor-ring"></span><span class="map-distance-anchor-core"></span></div>',
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        }),
        zIndexOffset: 600,
      }).addTo(layer);
    }

    if (routeOverlay && routeOverlay.points.length >= 2) {
      const latlngs = routeOverlay.points.map((pt) => {
        const w = gcj02ToWgs84(pt.lng, pt.lat);
        return [w.lat, w.lng] as [number, number];
      });
      L.polyline(latlngs, {
        color: '#2f6ef7',
        weight: 4.5,
        opacity: 0.88,
        dashArray: '8 6',
      }).addTo(layer);

      routeOverlay.points.forEach((pt, idx) => {
        const w = gcj02ToWgs84(pt.lng, pt.lat);
        const badge =
          pt.kind === 'origin'
            ? '起'
            : pt.kind === 'destination'
              ? '终'
              : String(pt.index ?? idx + 1);
        L.marker([w.lat, w.lng], {
          icon: L.divIcon({
            className: 'open-leaflet-div-icon',
            html: `<div class="route-map-badge ${pt.completed ? 'done' : ''} ${pt.kind === 'origin' ? 'origin' : ''}">${escapeHtml(badge)}</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13],
          }),
          zIndexOffset: 420,
        }).addTo(layer);
      });
    }
  }, [draftPin, userLocation, distanceOverlay, routeOverlay]);

  useEffect(() => {
    if (mapRef.current) backdropRefresh.settle();
  }, [
    backdropRefresh, theme, mapLayerMode, airspaceOverlayEnabled, zoomLevel,
    places, selectedPlaceId, basketIds, draftPin, userLocation, distanceOverlay, routeOverlay,
  ]);

  return (
    <div className={`open-map-host ${pickMode ? 'picking' : ''}`}>
      <div ref={containerRef} className="open-map-canvas" />
      {mapLayerMode === 'traffic' && (
        <div className="am-traffic-notice ya-glass-strong" data-glass-tier="veil">
          <span>默认地图暂不含实时路况</span>
          {onOpenKeyGuide && (
            <button type="button" onClick={onOpenKeyGuide}>
              免费接入高德
            </button>
          )}
        </div>
      )}
    </div>
  );
});
