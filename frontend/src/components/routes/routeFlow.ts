// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Basket,
  CollectionDraft,
  PlaceCollection,
  PlaceSummary,
  RouteDetail,
  RouteLocation,
  RoutePlan,
} from '../../api/types';
import { EPHEMERAL_ROUTE_FIELDS, stripEphemeralRoutePlan, type EphemeralRouteEstimate } from '../../local/amapDirect';
import { placeRouteLocation, ROUTE_STOP_LIMIT } from '../../utils/routes';

const EPHEMERAL_KEYS: ReadonlySet<string> = new Set<string>(EPHEMERAL_ROUTE_FIELDS);

/** GCJ-02 polyline vertices shared by every live map overlay render path. */
export type RoutePolyline = ReadonlyArray<readonly [number, number]>;

function sameVertex(a: readonly [number, number], b: readonly [number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

function legPolyline(estimate: unknown): RoutePolyline | null {
  const path = (estimate as EphemeralRouteEstimate | null | undefined)?.ephemeralPathGcj02;
  return Array.isArray(path) && path.length > 0 ? path : null;
}

/**
 * Stitch the per-leg AMap polylines of a live plan into one continuous session-only path.
 * Consecutive legs repeat their junction vertex, so a repeated point is emitted once.
 * Returns `null` when the plan carries no real geometry (offline straight-line estimates).
 *
 * COMPLIANCE BOUNDARY (AMap Terms of Service §3.5 / §7.3): the returned path is ephemeral
 * render state for the active session only. Never persist or export it.
 */
export function mergeEphemeralRoutePath(plan: RoutePlan | null | undefined): RoutePolyline | null {
  if (!plan) return null;
  const merged: Array<[number, number]> = [];
  for (const leg of plan.legs) {
    const path = legPolyline(leg.estimate);
    if (!path) continue;
    for (const vertex of path) {
      const last = merged[merged.length - 1];
      if (last && sameVertex(last, vertex)) continue;
      merged.push([vertex[0], vertex[1]]);
    }
  }
  return merged.length >= 2 ? merged : null;
}

/**
 * Strip every ephemeral AMap field from a live plan before it reaches a persistence or
 * export boundary (local IndexedDB, SQLite, ZIP backups, GeoJSON / KML / GPX, route cards).
 */
export function stripPlanGeometry(plan: RoutePlan | null | undefined): RoutePlan | null {
  if (!plan) return null;
  return stripEphemeralRoutePlan(plan) as RoutePlan;
}

/**
 * Deep-copy a payload while dropping every ephemeral AMap field, wherever it is nested.
 * Use on anything about to be written to local storage, the backend, or an exported file.
 */
export function stripEphemeralFieldsDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripEphemeralFieldsDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (EPHEMERAL_KEYS.has(key)) continue;
      copy[key] = stripEphemeralFieldsDeep(item);
    }
    return copy as T;
  }
  return value;
}

/** Places of one collection, in collection order, as route stops. */
export function collectionRouteStops(
  collection: PlaceCollection,
  places: ReadonlyArray<PlaceSummary>,
): RouteLocation[] {
  const byId = new Map(places.map((place) => [place.id, place]));
  const stops: RouteLocation[] = [];
  for (const placeId of collection.placeIds) {
    const place = byId.get(placeId);
    if (place) stops.push(placeRouteLocation(place));
    if (stops.length >= ROUTE_STOP_LIMIT) break;
  }
  return stops;
}

/** Basket place ids that a collection would still add, so "全部加入待规划" never duplicates. */
export function missingBasketPlaceIds(
  collection: PlaceCollection,
  basketIds: ReadonlySet<string>,
): string[] {
  return collection.placeIds.filter((placeId) => !basketIds.has(placeId));
}

/** Turn the pending basket queue into a saved collection draft. */
export function basketCollectionDraft(name: string, basket: Basket): CollectionDraft {
  return {
    name: name.trim(),
    placeIds: basket.items.map((item) => item.id),
  };
}

/**
 * Turn a saved route into a collection draft, keeping the itinerary order of its
 * place stops. Route-only endpoints (map pins, a start point without a saved place)
 * are skipped because a collection can only hold places.
 */
export function routeCollectionDraft(name: string, route: RouteDetail): CollectionDraft {
  const placeIds = route.stops.flatMap((stop) =>
    stop.endpoint.kind === 'place' ? [stop.endpoint.placeId] : [],
  );
  return {
    name: name.trim() || route.name,
    placeIds: [...new Set(placeIds)],
  };
}

/** True once every stop of a saved route that still has a place is checked in. */
export function isRouteFullyCheckedIn(
  route: Pick<RouteDetail, 'stops' | 'completedStopIds'> | null | undefined,
): boolean {
  if (!route) return false;
  const placeStops = route.stops.filter(
    (stop) => stop.endpoint.kind === 'place' && Boolean(stop.amapCoordinate),
  );
  if (placeStops.length === 0) return false;
  const completed = new Set(route.completedStopIds);
  return placeStops.every((stop) => stop.endpoint.kind === 'place' && completed.has(stop.endpoint.placeId));
}
