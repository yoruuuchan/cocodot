// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Gcj02,
  RouteDetail,
  RouteDraft,
  RouteEstimate,
  RouteLocation,
  RouteMode,
  RoutePlan,
} from '../api/types';
import { formatDistance } from './format';
import { formatRouteDuration, OFFLINE_ROUTE_LABEL, ROUTE_MODE_LABELS } from './routes';

export interface RouteExportSource {
  name: string;
  mode: RouteMode;
  origin: RouteLocation | null;
  stops: RouteLocation[];
  endKind: RouteDraft['endKind'];
  destination: RouteLocation | null;
  plan?: RoutePlan | null;
}

export interface RouteExportLegEstimate {
  durationSeconds: number;
  distanceMeters: number;
  durationText: string;
  distanceText: string;
  transitLines: string[];
  source?: RouteEstimate['source'];
}

export interface RouteExportPoint {
  kind: 'origin' | 'stop' | 'destination';
  /** 1-based stop index for numbered stops, null for origin/destination. */
  index: number | null;
  name: string;
  isLastStopFinish: boolean;
  isReturnToOrigin: boolean;
  coordinate: Gcj02 | null;
  amapUrl: string | null;
  incomingLeg: RouteExportLegEstimate | null;
}

export interface RouteExportSummary {
  totalDurationSeconds: number;
  totalDistanceMeters: number;
  durationText: string;
  distanceText: string;
  estimatedLegs: number;
  totalLegs: number;
  isPartial: boolean;
  offlineLegs: number;
  sourceLabel: string | null;
}

export interface RouteExportData {
  title: string;
  isUntitled: boolean;
  mode: RouteMode;
  modeLabel: string;
  endKind: RouteDraft['endKind'];
  origin: RouteExportPoint | null;
  stops: RouteExportPoint[];
  destination: RouteExportPoint | null;
  /** Full ordered itinerary nodes: [origin?, ...stops, destination?]. */
  nodes: RouteExportPoint[];
  summary: RouteExportSummary | null;
}

export function amapMarkerUrl(name: string, coordinate: Gcj02): string {
  const link = new URL('https://uri.amap.com/marker');
  link.search = new URLSearchParams({
    position: `${coordinate.lng.toFixed(6)},${coordinate.lat.toFixed(6)}`,
    name,
    src: 'urbex-route',
    callnative: '1',
  }).toString();
  return link.href;
}

export function routeExportSourceFromDetail(
  trip: RouteDetail,
  plan?: RoutePlan | null,
): RouteExportSource {
  return {
    name: trip.name,
    mode: trip.draft.mode,
    origin: trip.origin,
    stops: trip.stops,
    endKind: trip.draft.endKind,
    destination: trip.destination,
    plan: plan ?? null,
  };
}

function sameLocation(point: RouteExportPoint, location: RouteLocation): boolean {
  if (!point.coordinate || !location.amapCoordinate) return false;
  if (point.name !== location.name) return false;
  return (
    Math.abs(point.coordinate.lng - location.amapCoordinate.lng) < 1e-5 &&
    Math.abs(point.coordinate.lat - location.amapCoordinate.lat) < 1e-5
  );
}

function planMatchesNodes(plan: RoutePlan, nodes: RouteExportPoint[]): boolean {
  if (plan.legs.length === 0 || nodes.length < 2) return false;
  const sequence: RouteLocation[] = [plan.legs[0].origin];
  for (const leg of plan.legs) {
    sequence.push(...leg.waypoints, leg.destination);
  }
  if (sequence.length !== nodes.length) return false;
  return nodes.every((node, index) => sameLocation(node, sequence[index]));
}

function estimateSourceLabel(estimates: RouteEstimate[], offlineLegs: number): string | null {
  if (offlineLegs === estimates.length) return '离线估算';
  if (offlineLegs > 0) return '含离线估算';
  if (estimates.every((estimate) => estimate.source === 'amap')) return '高德算路';
  return null;
}

export function formatRouteExportLeg(
  leg: RouteExportLegEstimate,
  omitOfflineLabel = false,
): string {
  const parts = [leg.durationText, leg.distanceText];
  const note = leg.source === 'offline'
    ? omitOfflineLabel ? '' : OFFLINE_ROUTE_LABEL
    : leg.transitLines.slice(0, 2).join(' / ');
  if (note) parts.push(note);
  return parts.join(' · ');
}

/**
 * Build the single canonical export payload shared across text export,
 * PNG/JPG vertical card rendering, desktop web, and mobile/PWA views.
 * Strictly limited to share-safe itinerary fields (no private notes, tags,
 * access statuses, photos, or check-in progress).
 */
export function buildRouteExportData(source: RouteExportSource): RouteExportData {
  const trimmedName = source.name.trim();
  const title = trimmedName || '未命名路线';

  const origin: RouteExportPoint | null = source.origin?.amapCoordinate
    ? {
        kind: 'origin',
        index: null,
        name: source.origin.name,
        isLastStopFinish: false,
        isReturnToOrigin: false,
        coordinate: source.origin.amapCoordinate,
        amapUrl: amapMarkerUrl(source.origin.name, source.origin.amapCoordinate),
        incomingLeg: null,
      }
    : null;

  const validStops = source.stops.filter(
    (stop): stop is RouteLocation & { amapCoordinate: Gcj02 } => stop.amapCoordinate !== null,
  );

  const stops: RouteExportPoint[] = validStops.map((stop, idx) => ({
    kind: 'stop',
    index: idx + 1,
    name: stop.name,
    isLastStopFinish: source.endKind === 'last_stop' && idx === validStops.length - 1,
    isReturnToOrigin: false,
    coordinate: stop.amapCoordinate,
    amapUrl: amapMarkerUrl(stop.name, stop.amapCoordinate),
    incomingLeg: null,
  }));

  let destination: RouteExportPoint | null = null;
  if (source.endKind === 'custom' && source.destination?.amapCoordinate) {
    destination = {
      kind: 'destination',
      index: null,
      name: source.destination.name,
      isLastStopFinish: false,
      isReturnToOrigin: false,
      coordinate: source.destination.amapCoordinate,
      amapUrl: amapMarkerUrl(source.destination.name, source.destination.amapCoordinate),
      incomingLeg: null,
    };
  } else if (source.endKind === 'return_to_origin') {
    const returnLoc = source.destination?.amapCoordinate
      ? source.destination
      : source.origin?.amapCoordinate
        ? source.origin
        : null;
    if (returnLoc?.amapCoordinate) {
      destination = {
        kind: 'destination',
        index: null,
        name: returnLoc.name,
        isLastStopFinish: false,
        isReturnToOrigin: true,
        coordinate: returnLoc.amapCoordinate,
        amapUrl: amapMarkerUrl(returnLoc.name, returnLoc.amapCoordinate),
        incomingLeg: null,
      };
    }
  }

  const nodes: RouteExportPoint[] = [
    ...(origin ? [origin] : []),
    ...stops,
    ...(destination ? [destination] : []),
  ];

  let summary: RouteExportSummary | null = null;
  const plan = source.plan ?? null;
  if (plan && planMatchesNodes(plan, nodes)) {
    const validEstimates = plan.legs.flatMap((leg) => (leg.estimate ? [leg.estimate] : []));
    if (validEstimates.length > 0) {
      const totalDurationSeconds = validEstimates.reduce(
        (sum, estimate) => sum + estimate.durationSeconds,
        0,
      );
      const totalDistanceMeters = validEstimates.reduce(
        (sum, estimate) => sum + estimate.distanceMeters,
        0,
      );
      const offlineLegs = validEstimates.filter((estimate) => estimate.source === 'offline').length;
      summary = {
        totalDurationSeconds,
        totalDistanceMeters,
        durationText: formatRouteDuration(totalDurationSeconds),
        distanceText: formatDistance(totalDistanceMeters),
        estimatedLegs: validEstimates.length,
        totalLegs: plan.legs.length,
        isPartial: validEstimates.length < plan.legs.length,
        offlineLegs,
        sourceLabel: estimateSourceLabel(validEstimates, offlineLegs),
      };

      const isStepByStep =
        plan.legs.length === nodes.length - 1 &&
        plan.legs.every((leg) => leg.waypoints.length === 0);
      if (isStepByStep) {
        plan.legs.forEach((leg, legIndex) => {
          if (!leg.estimate) return;
          nodes[legIndex + 1].incomingLeg = {
            durationSeconds: leg.estimate.durationSeconds,
            distanceMeters: leg.estimate.distanceMeters,
            durationText: formatRouteDuration(leg.estimate.durationSeconds),
            distanceText: formatDistance(leg.estimate.distanceMeters),
            transitLines: leg.estimate.transitLines,
            source: leg.estimate.source,
          };
        });
      }
    }
  }

  return {
    title,
    isUntitled: !trimmedName,
    mode: source.mode,
    modeLabel: ROUTE_MODE_LABELS[source.mode],
    endKind: source.endKind,
    origin,
    stops,
    destination,
    nodes,
    summary,
  };
}

export function canExportRoute(data: RouteExportData): boolean {
  return data.stops.length > 0 || data.origin !== null || data.destination !== null;
}

export function formatRouteExportText(data: RouteExportData): string {
  const lines: string[] = [data.title];
  lines.push(`出行方式：${data.modeLabel} · 共 ${data.stops.length} 站`);

  if (data.summary) {
    const label = data.summary.isPartial ? '已知路段预计' : '预计用时';
    const partial = data.summary.isPartial
      ? `（已算 ${data.summary.estimatedLegs} / ${data.summary.totalLegs} 段）`
      : '';
    const source = data.summary.sourceLabel ? ` · ${data.summary.sourceLabel}` : '';
    lines.push(
      `${label}：${data.summary.durationText} · 距离 ${data.summary.distanceText}${partial}${source}`,
    );
  }

  const omitOfflinePerLeg = Boolean(
    data.summary && data.summary.offlineLegs === data.summary.estimatedLegs,
  );
  for (const node of data.nodes) {
    lines.push('');
    if (node.incomingLeg) {
      lines.push(`↓ ${formatRouteExportLeg(node.incomingLeg, omitOfflinePerLeg)}`);
    }

    if (node.kind === 'origin') {
      lines.push(`起点：${node.name}`);
    } else if (node.kind === 'stop') {
      const suffix = node.isLastStopFinish ? '（终点）' : '';
      lines.push(`${node.index}. ${node.name}${suffix}`);
    } else {
      const prefix = node.isReturnToOrigin ? '终点（返回起点）' : '终点';
      lines.push(`${prefix}：${node.name}`);
    }

    if (node.amapUrl) {
      lines.push(node.amapUrl);
    }
  }

  return lines.join('\n');
}

export function buildRouteExportFileName(
  data: RouteExportData,
  ext: 'png' | 'jpg' | 'txt',
): string {
  const cleaned = data.title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 42);
  const base = cleaned || '路线行程';
  return `${base}-行程卡.${ext}`;
}
