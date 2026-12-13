// SPDX-License-Identifier: AGPL-3.0-only
import type { CoordinateInput, PlaceSummary, RouteLocation, RouteMode } from '../api/types';
import { gcj02ToWgs84 } from '../local/coords';
import type { NavAppPreference } from './appPreferences';
import { wgs84ToGcj02Display } from './format';
import { getPreciseLocation } from './location';

export const ROUTE_STOP_LIMIT = 16;
export const OFFLINE_ROUTE_LABEL = '离线直线估算';

export const ROUTE_MODE_LABELS: Record<RouteMode, string> = {
  transit: '公交 / 地铁',
  walking: '步行',
  driving: '驾车 / 打车',
};

const AMAP_TRAVEL_MODES: Record<RouteMode, string> = {
  transit: 'bus',
  walking: 'walk',
  driving: 'car',
};

export function placeRouteLocation(place: PlaceSummary): RouteLocation {
  return {
    endpoint: { kind: 'place', placeId: place.id },
    name: place.name,
    amapCoordinate: place.amapCoordinate,
  };
}

export function pinRouteLocation(name: string, coordinate: CoordinateInput): RouteLocation {
  const [lng, lat] = coordinate.coordinateSystem === 'WGS84'
    ? wgs84ToGcj02Display(coordinate.lng, coordinate.lat)
    : [coordinate.lng, coordinate.lat];
  return {
    endpoint: { kind: 'pin', name, coordinate },
    name,
    amapCoordinate: { lng, lat, coordinateSystem: 'GCJ02' },
  };
}

export async function getCurrentRouteLocation(): Promise<RouteLocation> {
  const { coordinate } = await getPreciseLocation();
  return pinRouteLocation('当前位置', coordinate);
}

export function formatRouteDuration(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (!hours) return `${minutes} 分钟`;
  return minutes % 60 ? `${hours} 小时 ${minutes % 60} 分钟` : `${hours} 小时`;
}

function distanceOrder(a: NonNullable<RouteLocation['amapCoordinate']>, b: NonNullable<RouteLocation['amapCoordinate']>) {
  const rad = Math.PI / 180;
  const lat = Math.sin((a.lat - b.lat) * rad / 2);
  const lng = Math.sin((a.lng - b.lng) * rad / 2);
  return lat * lat + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * lng * lng;
}

export function suggestStopOrder(origin: RouteLocation, stops: RouteLocation[]): RouteLocation[] {
  let nextFrom = origin.amapCoordinate;
  if (!nextFrom) return stops;
  const available = stops.flatMap((stop) => stop.amapCoordinate
    ? [{ stop, position: stop.amapCoordinate }]
    : []);
  const suggestion: RouteLocation[] = [];
  while (available.length) {
    let closest = 0;
    for (let index = 1; index < available.length; index += 1) {
      if (distanceOrder(nextFrom, available[index].position) <
        distanceOrder(nextFrom, available[closest].position)) closest = index;
    }
    const [next] = available.splice(closest, 1);
    suggestion.push(next.stop);
    nextFrom = next.position;
  }
  let index = 0;
  return stops.map((stop) => stop.amapCoordinate ? suggestion[index++] : stop);
}

export const NAV_APP_LABELS: Record<NavAppPreference, string> = {
  amap: '高德',
  baidu: '百度',
  google: 'Google 地图',
  tencent: '腾讯地图',
  apple: 'Apple 地图',
};

const BAIDU_TRAVEL_MODES: Record<RouteMode, string> = {
  transit: 'transit',
  walking: 'walking',
  driving: 'driving',
};

const GOOGLE_TRAVEL_MODES: Record<RouteMode, string> = {
  transit: 'transit',
  walking: 'walking',
  driving: 'driving',
};

const TENCENT_TRAVEL_MODES: Record<RouteMode, string> = {
  transit: 'bus',
  walking: 'walk',
  driving: 'drive',
};

const APPLE_TRAVEL_MODES: Record<RouteMode, string> = {
  transit: 'r',
  walking: 'w',
  driving: 'd',
};

export function amapNavigationUrl(
  origin: RouteLocation,
  destination: RouteLocation,
  mode: RouteMode,
): string | null {
  return buildExternalNavUrl('amap', destination, mode, origin);
}

/**
 * Build a direct navigation link for the user's preferred external map app
 * (Amap / Baidu / Apple Maps). All three accept GCJ-02 coordinates cleanly in China.
 */
export function buildExternalNavUrl(
  app: NavAppPreference,
  destination: { name: string; amapCoordinate?: { lng: number; lat: number } | null },
  mode: RouteMode = 'transit',
  origin?: { name: string; amapCoordinate?: { lng: number; lat: number } | null } | null,
): string | null {
  const destCoord = destination.amapCoordinate;
  if (!destCoord) return null;
  const destName = destination.name.replaceAll(',', '，');

  if (app === 'baidu') {
    const uri = new URL('https://api.map.baidu.com/direction');
    const params = new URLSearchParams({
      destination: `latlng:${destCoord.lat.toFixed(6)},${destCoord.lng.toFixed(6)}|name:${destName}`,
      mode: BAIDU_TRAVEL_MODES[mode],
      coord_type: 'gcj02',
      output: 'html',
      src: 'webapp.urbex.route',
    });
    if (origin?.amapCoordinate) {
      params.set(
        'origin',
        `latlng:${origin.amapCoordinate.lat.toFixed(6)},${origin.amapCoordinate.lng.toFixed(6)}|name:${origin.name.replaceAll(',', '，')}`,
      );
    }
    uri.search = params.toString();
    return uri.href;
  }

  if (app === 'google') {
    const destWgs = gcj02ToWgs84(destCoord.lng, destCoord.lat);
    const uri = new URL('https://www.google.com/maps/dir/');
    const params = new URLSearchParams({
      api: '1',
      destination: `${destWgs.lat.toFixed(6)},${destWgs.lng.toFixed(6)}`,
      travelmode: GOOGLE_TRAVEL_MODES[mode],
    });
    if (origin?.amapCoordinate) {
      const originWgs = gcj02ToWgs84(origin.amapCoordinate.lng, origin.amapCoordinate.lat);
      params.set('origin', `${originWgs.lat.toFixed(6)},${originWgs.lng.toFixed(6)}`);
    }
    uri.search = params.toString();
    return uri.href;
  }

  if (app === 'tencent') {
    const uri = new URL('https://apis.map.qq.com/uri/v1/routeplan');
    const params = new URLSearchParams({
      type: TENCENT_TRAVEL_MODES[mode],
      to: destName,
      tocoord: `${destCoord.lat.toFixed(6)},${destCoord.lng.toFixed(6)}`,
      policy: '0',
      referer: 'CocoDot',
    });
    if (origin?.amapCoordinate) {
      params.set('from', origin.name.replaceAll(',', '，'));
      params.set(
        'fromcoord',
        `${origin.amapCoordinate.lat.toFixed(6)},${origin.amapCoordinate.lng.toFixed(6)}`,
      );
    }
    uri.search = params.toString();
    return uri.href;
  }

  if (app === 'apple') {
    const uri = new URL('https://maps.apple.com/');
    const params = new URLSearchParams({
      daddr: `${destCoord.lat.toFixed(6)},${destCoord.lng.toFixed(6)}`,
      q: destName,
      dirflg: APPLE_TRAVEL_MODES[mode],
    });
    if (origin?.amapCoordinate) {
      params.set(
        'saddr',
        `${origin.amapCoordinate.lat.toFixed(6)},${origin.amapCoordinate.lng.toFixed(6)}`,
      );
    }
    uri.search = params.toString();
    return uri.href;
  }

  const point = ({ lng, lat }: { lng: number; lat: number }, label: string) =>
    `${lng.toFixed(6)},${lat.toFixed(6)},${label.replaceAll(',', '，')}`;
  const uri = new URL('https://uri.amap.com/navigation');
  const params = new URLSearchParams({
    to: point(destCoord, destination.name),
    mode: AMAP_TRAVEL_MODES[mode],
    src: 'urbex-route',
    callnative: '1',
  });
  if (origin?.amapCoordinate) {
    params.set('from', point(origin.amapCoordinate, origin.name));
  }
  uri.search = params.toString();
  return uri.href;
}
