// SPDX-License-Identifier: AGPL-3.0-only
import type { GeoPosition } from '../../local/geoParsers';
import type { CustomTileSource } from '../../local/overlaySources';
import {
  projectOverlayGeometry,
  SUN_LAYER_STYLES,
  sunOverlayFeatures,
  type MapSunOverlay,
  type VectorMapOverlay,
} from './mapToolGeometry';
import { createTileLoader } from './rasterTiles';

type RenderGeometry = ReturnType<typeof projectOverlayGeometry>[number];

function polygonPath(rings: GeoPosition[][]) {
  return rings.length === 1 ? rings[0] : rings;
}

function createShape(
  AMap: typeof window.AMap,
  geometry: RenderGeometry,
  options: { color: string; opacity: number; weight: number; zIndex: number; shadow?: boolean; sector?: boolean },
) {
  const { color, opacity, weight, zIndex } = options;
  const base = { bubble: true, clickable: false, cursor: 'inherit', zIndex };
  switch (geometry.type) {
    case 'Point':
      return new AMap.CircleMarker({
        ...base, center: geometry.coordinates, radius: weight, fillColor: color, fillOpacity: opacity,
        strokeColor: '#ffffff', strokeOpacity: opacity, strokeWeight: 1,
      });
    case 'LineString':
      return new AMap.Polyline({
        ...base, path: geometry.coordinates, strokeColor: color, strokeOpacity: opacity,
        strokeWeight: weight, lineJoin: 'round', lineCap: 'round',
        ...(options.shadow ? { strokeStyle: 'dashed', strokeDasharray: [6, 5] } : {}),
      });
    case 'Polygon':
      return new AMap.Polygon({
        ...base, path: polygonPath(geometry.coordinates),
        fillColor: color, fillOpacity: options.sector ? opacity : opacity * 0.29,
        strokeColor: color, strokeOpacity: options.sector ? 0 : opacity * 0.9, strokeWeight: weight,
      });
  }
}

export function createAmapToolLayers(
  AMap: typeof window.AMap,
  map: any,
  onTileError: (id: string, message: string | null) => void,
) {
  const vectors = new Map<string, { source: VectorMapOverlay; shapes: any[] }>();
  const rasters = new Map<string, { layer: any; version: string; controller: AbortController }>();
  const sunShapes = new Map<string, any>();
  const sunLabels = new Map<string, any>();
  const removeRaster = (id: string) => {
    const mounted = rasters.get(id);
    if (!mounted) return;
    mounted.controller.abort();
    mounted.layer.setMap(null);
    rasters.delete(id);
  };

  return {
    syncOverlays(tileSources: readonly CustomTileSource[], vectorSources: readonly VectorMapOverlay[]) {
      const tileIds = new Set(tileSources.map(({ id }) => id));
      for (const id of rasters.keys()) {
        if (!tileIds.has(id)) removeRaster(id);
      }
      const vectorIds = new Set(vectorSources.map(({ id }) => id));
      for (const [id, mounted] of vectors) {
        if (!vectorIds.has(id)) {
          map.remove(mounted.shapes);
          vectors.delete(id);
        }
      }

      for (const source of tileSources) {
        if (rasters.get(source.id)?.version === source.updatedAt) continue;
        removeRaster(source.id);
        onTileError(source.id, null);
        const controller = new AbortController();
        const report = (message: string) => onTileError(source.id, message);
        const load = createTileLoader(source, report);
        const layer = new AMap.TileLayer.Flexible({
          zIndex: 14,
          opacity: source.opacity,
          zooms: [source.minZoom, 20],
          dataZooms: [source.minZoom, source.maxZoom],
          createTile(x: number, y: number, z: number, success: (image: HTMLImageElement) => void, fail: () => void) {
            void (async () => {
              try {
                const width = 2 ** z;
                const response = await load({ x: ((x % width) + width) % width, y, z }, controller.signal);
                const imageUrl = URL.createObjectURL(await response.blob());
                try {
                  const image = new Image();
                  image.src = imageUrl;
                  try {
                    await image.decode();
                  } catch {
                    if (!controller.signal.aborted) report('瓦片响应无法解码为图片');
                    fail();
                    return;
                  }
                  controller.signal.throwIfAborted();
                  success(image);
                } finally {
                  URL.revokeObjectURL(imageUrl);
                }
              } catch {
                fail();
              }
            })();
          },
        });
        layer.setMap(map);
        rasters.set(source.id, { layer, version: source.updatedAt, controller });
      }

      for (const source of vectorSources) {
        const previous = vectors.get(source.id);
        if (previous?.source.data === source.data && previous.source.opacity === source.opacity) continue;
        if (previous) map.remove(previous.shapes);
        const shapes = source.data.features.flatMap(({ geometry, properties }) =>
          projectOverlayGeometry(geometry).map((projected) => createShape(AMap, projected, {
            color: properties.color ?? source.color,
            opacity: source.opacity,
            weight: projected.type === 'Point' ? 5 : 2,
            zIndex: 42,
          })),
        );
        if (shapes.length > 0) map.add(shapes);
        vectors.set(source.id, { source, shapes });
      }
    },

    syncSun(overlay: MapSunOverlay | null | undefined) {
      const features = sunOverlayFeatures(overlay);
      const roles = new Set<string>(features.map(({ properties }) => properties.role));
      for (const [role, shape] of sunShapes) {
        if (!roles.has(role)) {
          map.remove(shape);
          sunShapes.delete(role);
        }
      }
      const activeLabelRoles = new Set<string>();
      for (const { geometry, properties: { role } } of features) {
        const [projected] = projectOverlayGeometry(geometry);
        const shape = sunShapes.get(role);
        if (shape) {
          if (projected.type === 'Point') shape.setCenter(projected.coordinates);
          else if (projected.type === 'Polygon') shape.setPath(polygonPath(projected.coordinates));
          else shape.setPath(projected.coordinates);
        } else {
          const { color, opacity, width } = SUN_LAYER_STYLES[role];
          const created = createShape(AMap, projected, {
            color, opacity, weight: width, zIndex: 54,
            shadow: role === 'shadow', sector: role === 'sector',
          });
          map.add(created);
          sunShapes.set(role, created);
        }

        if ((role === 'sunrise' || role === 'sunset') && projected.type === 'LineString' && projected.coordinates.length >= 2) {
          activeLabelRoles.add(role);
          const endpoint = projected.coordinates[projected.coordinates.length - 1];
          const existingLabel = sunLabels.get(role);
          if (existingLabel) {
            existingLabel.setPosition(endpoint);
          } else {
            const labelText = role === 'sunrise' ? '日出' : '日落';
            const marker = new AMap.Marker({
              position: endpoint,
              offset: new AMap.Pixel(-24, -12),
              zIndex: 58,
              bubble: true,
              clickable: false,
              content: `<div class="map-sun-ray-label ${role}"><span class="map-sun-ray-dot"></span><span>${labelText}</span></div>`,
            });
            map.add(marker);
            sunLabels.set(role, marker);
          }
        }
      }

      for (const [role, marker] of sunLabels) {
        if (!activeLabelRoles.has(role)) {
          map.remove(marker);
          sunLabels.delete(role);
        }
      }
    },

    dispose() {
      for (const id of rasters.keys()) removeRaster(id);
      for (const marker of sunLabels.values()) {
        try {
          map.remove(marker);
        } catch {
          // Ignore teardown errors.
        }
      }
      vectors.clear();
      sunShapes.clear();
      sunLabels.clear();
    },
  };
}
