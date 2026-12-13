// SPDX-License-Identifier: AGPL-3.0-only
import { isValidWgs84 } from '../../local/coords';

export interface WgsPoint {
  lng: number;
  lat: number;
}

export interface CameraPadding {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface CameraBounds {
  extend(point: [number, number]): void;
}

/**
 * The slice of a MapLibre map the guarded camera moves below need, so the regression tests can
 * hand in a stub that rejects coordinates exactly like MapLibre does. `TBounds` lets the real
 * `LngLatBounds` pass through without this module importing the map library.
 */
export interface SafeCamera<TBounds extends CameraBounds = CameraBounds> {
  easeTo(options: {
    center: [number, number];
    zoom?: number;
    duration?: number;
    padding?: CameraPadding | number;
  }): unknown;
  fitBounds(bounds: TBounds, options: Record<string, unknown>): unknown;
}

export interface FitCameraOptions {
  duration: number;
  singleZoom: number;
  padding: CameraPadding | number;
  maxZoom?: number;
}

/** Drop every point MapLibre would reject (`Invalid LngLat`) or that is not a finite number. */
export function validWgsPoints<T extends WgsPoint>(points: readonly T[]): T[] {
  return points.filter((point) => isValidWgs84(point.lng, point.lat));
}

/**
 * Ease or fit the camera to WGS-84 points after dropping anything that is not a usable
 * coordinate. A legacy row with `lng: 181, lat: 91` must never reach `fitBounds`/`easeTo`:
 * one bad record used to throw and take the whole screen into the error boundary.
 * Returns false when nothing usable was left and the camera was not moved.
 */
export function fitCameraToPoints<TBounds extends CameraBounds>(
  camera: SafeCamera<TBounds>,
  createBounds: () => TBounds,
  points: readonly WgsPoint[],
  options: FitCameraOptions,
): boolean {
  const valid = validWgsPoints(points);
  if (valid.length === 0) return false;
  if (valid.length === 1) {
    camera.easeTo({
      center: [valid[0].lng, valid[0].lat],
      zoom: options.singleZoom,
      duration: options.duration,
      padding: options.padding,
    });
    return true;
  }
  const bounds = createBounds();
  for (const point of valid) bounds.extend([point.lng, point.lat]);
  camera.fitBounds(bounds, {
    padding: options.padding,
    maxZoom: options.maxZoom,
    duration: options.duration,
  });
  return true;
}
