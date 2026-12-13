// SPDX-License-Identifier: AGPL-3.0-only
import type { CoordinateInput, Gcj02, Wgs84 } from '../api/types';
import { wgs84ToGcj02Display } from '../utils/format';

/**
 * Whether a pair of numbers is a WGS-84 position a map library can accept.
 * MapLibre throws `Invalid LngLat` for anything outside these ranges, and a stored legacy
 * record with e.g. `lng: 181, lat: 91` used to take the whole screen into the error boundary.
 */
export function isValidWgs84(lng: number, lat: number): boolean {
  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

/** Narrow a `{ lng, lat }` pair to a usable WGS-84 point, or `null` when it is not one. */
export function asValidWgs84<T extends { lng: number; lat: number }>(point: T): T | null {
  return isValidWgs84(point.lng, point.lat) ? point : null;
}

export function wgs84ToGcj02(lng: number, lat: number): Gcj02 {
  const [gLng, gLat] = wgs84ToGcj02Display(lng, lat);
  return { lng: gLng, lat: gLat, coordinateSystem: 'GCJ02' };
}

/**
 * Iterative inverse transform from GCJ-02 to WGS84 (sub-meter accuracy).
 */
export function gcj02ToWgs84(gcjLng: number, gcjLat: number): Wgs84 {
  if (gcjLng < 72.004 || gcjLng > 137.8347 || gcjLat < 0.8293 || gcjLat > 55.8271) {
    return { lng: gcjLng, lat: gcjLat, coordinateSystem: 'WGS84' };
  }
  let wLng = gcjLng;
  let wLat = gcjLat;
  for (let i = 0; i < 6; i += 1) {
    const [estLng, estLat] = wgs84ToGcj02Display(wLng, wLat);
    const dLng = estLng - gcjLng;
    const dLat = estLat - gcjLat;
    wLng -= dLng;
    wLat -= dLat;
    if (Math.abs(dLng) < 1e-8 && Math.abs(dLat) < 1e-8) break;
  }
  return { lng: wLng, lat: wLat, coordinateSystem: 'WGS84' };
}

export function toWgs84(coord: CoordinateInput): Wgs84 {
  if (coord.coordinateSystem === 'WGS84') {
    return { lng: coord.lng, lat: coord.lat, coordinateSystem: 'WGS84' };
  }
  return gcj02ToWgs84(coord.lng, coord.lat);
}

export function toAmapGcj02(coord: CoordinateInput): Gcj02 {
  if (coord.coordinateSystem === 'GCJ02') {
    return { lng: coord.lng, lat: coord.lat, coordinateSystem: 'GCJ02' };
  }
  return wgs84ToGcj02(coord.lng, coord.lat);
}

export function haversineMeters(
  a: { lng: number; lat: number },
  b: { lng: number; lat: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * sinLng * sinLng;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const tpl = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx';
  return tpl.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
