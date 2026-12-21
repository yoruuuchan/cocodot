// SPDX-License-Identifier: AGPL-3.0-only
import type { AirspaceBoundsWgs84 } from '../../local/officialAirspace';
import { gcj02ToWgs84, isValidWgs84, wgs84ToGcj02 } from '../../local/coords';
import type { GeoGeometry, GeoJsonFeatureCollection, GeoPosition } from '../../local/geoParsers';
import type { CustomTileSource } from '../../local/overlaySources';
import type { SunOverlayGeometry } from '../../utils/sunCompass';
import type { MapRouteOverlay } from './FallbackCanvasMap';

export interface MapViewport {
  bounds: AirspaceBoundsWgs84;
  zoom: number;
  center: { lng: number; lat: number };
}

export interface VectorMapOverlay {
  id: string;
  data: GeoJsonFeatureCollection;
  opacity: number;
  color: string;
}

export interface MapSunOverlay {
  geometry: SunOverlayGeometry;
  isDaylight: boolean;
}

export interface MapToolLayerProps {
  vectorOverlays?: readonly VectorMapOverlay[];
  rasterOverlays?: readonly CustomTileSource[];
  overlayAttributions?: readonly string[];
  sunOverlay?: MapSunOverlay | null;
  onViewportChange?: (viewport: MapViewport) => void;
  onTileError?: (id: string, message: string | null) => void;
}

export function gcjToSafeWgs84(lng: number, lat: number): { lng: number; lat: number } | null {
  if (!isValidWgs84(lng, lat)) return null;
  const wgs = gcj02ToWgs84(lng, lat);
  return isValidWgs84(wgs.lng, wgs.lat) ? wgs : null;
}

function toGcjPosition([lng, lat]: GeoPosition): GeoPosition {
  const gcj = wgs84ToGcj02(lng, lat);
  return [gcj.lng, gcj.lat];
}

type AmapGeometry = Extract<GeoGeometry, { type: 'Point' | 'LineString' | 'Polygon' }>;

export function projectOverlayGeometry(geometry: GeoGeometry): AmapGeometry[] {
  switch (geometry.type) {
    case 'Point':
      return [{ type: 'Point', coordinates: toGcjPosition(geometry.coordinates) }];
    case 'MultiPoint':
      return geometry.coordinates.map((point) => ({ type: 'Point', coordinates: toGcjPosition(point) }));
    case 'LineString':
      return [{ type: 'LineString', coordinates: geometry.coordinates.map(toGcjPosition) }];
    case 'MultiLineString':
      return geometry.coordinates.map((line) => ({ type: 'LineString', coordinates: line.map(toGcjPosition) }));
    case 'Polygon':
      return [{ type: 'Polygon', coordinates: geometry.coordinates.map((ring) => ring.map(toGcjPosition)) }];
    case 'MultiPolygon':
      return geometry.coordinates.map((polygon) => ({
        type: 'Polygon',
        coordinates: polygon.map((ring) => ring.map(toGcjPosition)),
      }));
  }
}

export function resolveRoutePath(
  route: MapRouteOverlay | null | undefined,
  coordinateSystem: 'GCJ02' | 'WGS84',
): GeoPosition[] {
  if (!route) return [];
  const convert = ([lng, lat]: readonly [number, number]): GeoPosition[] => {
    if (coordinateSystem === 'GCJ02') return isValidWgs84(lng, lat) ? [[lng, lat]] : [];
    const point = gcjToSafeWgs84(lng, lat);
    return point ? [[point.lng, point.lat]] : [];
  };
  if (route.ephemeralPathGcj02 && route.ephemeralPathGcj02.length >= 2) {
    const path = route.ephemeralPathGcj02.flatMap(convert);
    if (path.length >= 2) return path;
  }
  return route.points.flatMap(({ lng, lat }) => convert([lng, lat]));
}

export const SUN_LAYER_STYLES = {
  sector: { color: '#edb45a', opacity: 0.17, width: 0 },
  arc: { color: '#e4a84a', opacity: 0.72, width: 1.5 },
  sunrise: { color: '#f0942e', opacity: 0.94, width: 2.4 },
  sunset: { color: '#e25c53', opacity: 0.94, width: 2.4 },
  sun: { color: '#f1b83e', opacity: 0.96, width: 3 },
  shadow: { color: '#5875ba', opacity: 0.84, width: 2.5 },
  anchor: { color: '#e4a84a', opacity: 1, width: 4 },
} as const;

type SunFeature = {
  type: 'Feature';
  properties: { role: keyof typeof SUN_LAYER_STYLES };
  geometry: AmapGeometry;
};

export function sunOverlayFeatures(overlay: MapSunOverlay | null | undefined): SunFeature[] {
  if (!overlay) return [];
  const { geometry, isDaylight } = overlay;
  const { center, daylightSector, daylightArc, sunriseRay, sunsetRay, sunRay, shadowRay } = geometry;
  // Keep each ray on the same rendered world as its anchor at the antimeridian.
  const unwrap = ([lng, lat]: GeoPosition): GeoPosition =>
    [center[0] + ((lng - center[0] + 540) % 360) - 180, lat];
  const features: SunFeature[] = [];
  if (daylightSector) {
    features.push({
      type: 'Feature',
      properties: { role: 'sector' },
      geometry: { type: 'Polygon', coordinates: [daylightSector.map(unwrap)] },
    });
  }
  const line = (role: SunFeature['properties']['role'], path: GeoPosition[] | null) => {
    if (path) features.push({
      type: 'Feature',
      properties: { role },
      geometry: { type: 'LineString', coordinates: path.map(unwrap) },
    });
  };
  line('arc', daylightArc);
  line('sunrise', sunriseRay);
  line('sunset', sunsetRay);
  if (isDaylight) {
    line('sun', sunRay);
    line('shadow', shadowRay);
  }
  features.push({
    type: 'Feature',
    properties: { role: 'anchor' },
    geometry: { type: 'Point', coordinates: center },
  });
  return features;
}
