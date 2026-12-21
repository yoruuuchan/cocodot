// SPDX-License-Identifier: AGPL-3.0-only
import {
  addProtocol,
  Marker,
  type ExpressionSpecification,
  type GeoJSONSource,
  type Map as LibreMap,
} from 'maplibre-gl';
import type { CustomTileSource } from '../../local/overlaySources';
import {
  SUN_LAYER_STYLES,
  sunOverlayFeatures,
  type MapSunOverlay,
  type VectorMapOverlay,
} from './mapToolGeometry';
import { createTileLoader } from './rasterTiles';

const TILE_SCHEME = 'cocodot-tiles';
const SUN_SOURCE = 'cocodot-sun-compass';
const tileLoaders = new Map<string, ReturnType<typeof createTileLoader>>();
let nextTileLoaderId = 0;

addProtocol(TILE_SCHEME, async ({ url }, controller) => {
  const [id, z, x, y] = url.slice(TILE_SCHEME.length + 3).split('/');
  const load = tileLoaders.get(id);
  if (!load) throw new DOMException('瓦片图层已关闭', 'AbortError');
  const response = await load({ z: Number(z), x: Number(x), y: Number(y) }, controller.signal);
  return { data: await response.arrayBuffer() };
});

export function createOpenMapToolLayers(
  map: LibreMap,
  onTileError: (id: string, message: string | null) => void,
) {
  const rasters = new Map<string, { loaderId: string; version: string }>();
  const vectors = new Map<string, VectorMapOverlay>();
  const sunLabels = new Map<string, Marker>();
  const clearSunLabels = () => {
    for (const marker of sunLabels.values()) marker.remove();
    sunLabels.clear();
  };
  const removeRaster = (id: string) => {
    const raster = rasters.get(id);
    if (!raster) return;
    const mapId = 'cocodot-raster-' + id;
    if (map.getLayer(mapId)) map.removeLayer(mapId);
    if (map.getSource(mapId)) map.removeSource(mapId);
    tileLoaders.delete(raster.loaderId);
    rasters.delete(id);
  };

  const vectorRoles = ['fill', 'line', 'point'] as const;
  const removeVector = (id: string) => {
    const mapId = 'cocodot-vector-' + id;
    for (const role of vectorRoles) {
      if (map.getLayer(mapId + '-' + role)) map.removeLayer(mapId + '-' + role);
    }
    if (map.getSource(mapId)) map.removeSource(mapId);
    vectors.delete(id);
  };

  return {
    syncOverlays(tileSources: readonly CustomTileSource[], vectorSources: readonly VectorMapOverlay[]) {
      const tileIds = new Set(tileSources.map(({ id }) => id));
      for (const id of rasters.keys()) {
        if (!tileIds.has(id)) removeRaster(id);
      }
      const vectorIds = new Set(vectorSources.map(({ id }) => id));
      for (const id of vectors.keys()) {
        if (!vectorIds.has(id)) removeVector(id);
      }

      const firstLabel = map.getStyle().layers.find(({ type }) => type === 'symbol')?.id;
      for (const source of tileSources) {
        const id = 'cocodot-raster-' + source.id;
        const version = source.updatedAt;
        const mounted = rasters.get(source.id);
        if (mounted?.version === version && map.getLayer(id)) continue;
        removeRaster(source.id);
        onTileError(source.id, null);
        const loaderId = 'tile-' + ++nextTileLoaderId;
        tileLoaders.set(loaderId, createTileLoader(source, (message) => onTileError(source.id, message)));
        rasters.set(source.id, { loaderId, version });
        map.addSource(id, {
          type: 'raster',
          tiles: [TILE_SCHEME + '://' + loaderId + '/{z}/{x}/{y}'],
          tileSize: 256,
          minzoom: source.minZoom,
          maxzoom: source.maxZoom,
        });
        map.addLayer({
          id,
          source: id,
          type: 'raster',
          minzoom: source.minZoom,
          paint: { 'raster-opacity': source.opacity, 'raster-fade-duration': 0 },
        }, firstLabel);
      }

      const beforeOverlay = map.getLayer('cocodot-distance-fill')?.id ?? map.getLayer(SUN_SOURCE + '-sector')?.id;
      for (const source of vectorSources) {
        const id = 'cocodot-vector-' + source.id;
        const existing = map.getSource(id) as GeoJSONSource | undefined;
        const previous = vectors.get(source.id);
        if (existing) {
          if (previous?.data !== source.data) void existing.setData(source.data);
          if (previous?.opacity !== source.opacity) {
            map.setPaintProperty(id + '-fill', 'fill-opacity', source.opacity * 0.29);
            map.setPaintProperty(id + '-line', 'line-opacity', source.opacity * 0.9);
            map.setPaintProperty(id + '-point', 'circle-opacity', source.opacity);
            map.setPaintProperty(id + '-point', 'circle-stroke-opacity', source.opacity);
          }
        } else {
          map.addSource(id, { type: 'geojson', data: source.data });
          const color: ExpressionSpecification = ['coalesce', ['get', 'color'], source.color];
          map.addLayer({
            id: id + '-fill',
            source: id,
            type: 'fill',
            filter: ['==', '$type', 'Polygon'],
            paint: { 'fill-color': color, 'fill-opacity': source.opacity * 0.29 },
          }, beforeOverlay);
          map.addLayer({
            id: id + '-line',
            source: id,
            type: 'line',
            filter: ['!=', '$type', 'Point'],
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': color, 'line-opacity': source.opacity * 0.9, 'line-width': 2 },
          }, beforeOverlay);
          map.addLayer({
            id: id + '-point',
            source: id,
            type: 'circle',
            filter: ['==', '$type', 'Point'],
            paint: {
              'circle-color': color,
              'circle-radius': 5,
              'circle-opacity': source.opacity,
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 1,
              'circle-stroke-opacity': source.opacity,
            },
          }, beforeOverlay);
        }
        vectors.set(source.id, source);
      }
    },

    syncSun(overlay: MapSunOverlay | null | undefined) {
      const existing = map.getSource(SUN_SOURCE) as GeoJSONSource | undefined;
      if (!overlay) {
        clearSunLabels();
        if (!existing) return;
        for (const role of Object.keys(SUN_LAYER_STYLES)) map.removeLayer(SUN_SOURCE + '-' + role);
        map.removeSource(SUN_SOURCE);
        return;
      }
      const features = sunOverlayFeatures(overlay);
      const data = { type: 'FeatureCollection' as const, features };
      const activeLabelRoles = new Set<string>();
      for (const feature of features) {
        const role = feature.properties.role;
        if (
          (role === 'sunrise' || role === 'sunset') &&
          feature.geometry.type === 'LineString' &&
          feature.geometry.coordinates.length >= 2
        ) {
          activeLabelRoles.add(role);
          const endpoint = feature.geometry.coordinates[feature.geometry.coordinates.length - 1];
          const existingMarker = sunLabels.get(role);
          if (existingMarker) {
            existingMarker.setLngLat(endpoint as [number, number]);
          } else {
            const el = document.createElement('div');
            el.className = `map-sun-ray-label ${role}`;
            el.innerHTML = `<span class="map-sun-ray-dot"></span><span>${role === 'sunrise' ? '日出' : '日落'}</span>`;
            const marker = new Marker({ element: el, anchor: 'center' })
              .setLngLat(endpoint as [number, number])
              .addTo(map);
            sunLabels.set(role, marker);
          }
        }
      }
      for (const [role, marker] of sunLabels) {
        if (!activeLabelRoles.has(role)) {
          marker.remove();
          sunLabels.delete(role);
        }
      }

      if (existing) {
        void existing.setData(data);
        return;
      }
      const before = map.getLayer('cocodot-route-casing')?.id;
      map.addSource(SUN_SOURCE, { type: 'geojson', data });
      for (const [role, style] of Object.entries(SUN_LAYER_STYLES)) {
        const id = SUN_SOURCE + '-' + role;
        const filter: ['==', string, string] = ['==', 'role', role];
        if (role === 'sector') {
          map.addLayer({
            id, source: SUN_SOURCE, filter, type: 'fill',
            paint: { 'fill-color': style.color, 'fill-opacity': style.opacity },
          }, before);
        } else if (role === 'anchor') {
          map.addLayer({
            id, source: SUN_SOURCE, filter, type: 'circle',
            paint: {
              'circle-color': style.color, 'circle-opacity': style.opacity, 'circle-radius': style.width,
              'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.2,
            },
          }, before);
        } else {
          map.addLayer({
            id, source: SUN_SOURCE, filter, type: 'line',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': style.color, 'line-opacity': style.opacity, 'line-width': style.width,
              ...(role === 'shadow' ? { 'line-dasharray': [2, 1.5] } : {}),
            },
          }, before);
        }
      }
    },

    dispose() {
      for (const { loaderId } of rasters.values()) tileLoaders.delete(loaderId);
      clearSunLabels();
      rasters.clear();
      vectors.clear();
    },
  };
}
