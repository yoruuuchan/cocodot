import type { components } from '../../../contracts/api';

export type AccessStatus = components['schemas']['AccessStatus'];
export type PlaceStatus = components['schemas']['PlaceStatus'];
export type AmapSdk = components['schemas']['AmapSdk'];
export type BackupSummary = components['schemas']['BackupSummary'];
export type Basket = components['schemas']['Basket'];
export type CoordinateInput = components['schemas']['CoordinateInput'];
/** @deprecated Temporary bridge shim until W2-B removes legacy DJI airspace overlays. */
export interface DjiAirspaceZone {
  id: string;
  name: string;
  type: number | null;
  level: number | null;
  color: string;
  polygons: Array<Array<[number, number]>>;
}
/** @deprecated Temporary bridge shim until W2-B removes legacy DJI airspace overlays. */
export interface DjiAirspaceZones {
  zones: DjiAirspaceZone[];
}
export type ErrorCode = components['schemas']['ErrorCode'];
export type ErrorDetail = components['schemas']['ErrorDetail'];
export type ErrorField = components['schemas']['ErrorField'];
export type ErrorResponse = components['schemas']['ErrorResponse'];
export type Gcj02 = components['schemas']['Gcj02'];
export type Wgs84 = components['schemas']['Wgs84'];
export type LinkItem = components['schemas']['Link'];
export type LinkExtractResult = components['schemas']['LinkExtractResult'];
export type MapConfig = components['schemas']['MapConfig'];
export type MapLayer = components['schemas']['MapLayer'];
export type NearbyPlace = components['schemas']['NearbyPlace'];
export type NearbyPlaces = components['schemas']['NearbyPlaces'];
export type PlaceDetail = components['schemas']['PlaceDetail'];
export type PlaceFilters = components['schemas']['PlaceFilters'];
export type PlaceImage = components['schemas']['PlaceImage'];
export type PlaceList = components['schemas']['PlaceList'];
export type PlaceSummary = components['schemas']['PlaceSummary'];
export type Poi = components['schemas']['Poi'];
export type PoiPage = components['schemas']['PoiPage'];
export type ReverseGeocode = components['schemas']['ReverseGeocode'];
export type Session = components['schemas']['Session'];
export type RouteMode = components['schemas']['RouteMode'];
export type RouteDraft = components['schemas']['RouteDraft'];
export type RouteLocation = components['schemas']['RouteLocation'];
export type RouteLegRequest = components['schemas']['RouteLegRequest'];
export type RouteEstimate = components['schemas']['RouteEstimate'] & {
  source?: 'amap' | 'offline';
};
export type RouteLeg = Omit<components['schemas']['RouteLeg'], 'estimate'> & {
  estimate: RouteEstimate | null;
};
export type RoutePlan = Omit<components['schemas']['RoutePlan'], 'legs'> & { legs: RouteLeg[] };
export type RouteWrite = components['schemas']['RouteWrite'];
export type RouteDetail = components['schemas']['RouteDetail'];
export type SavedRoute = components['schemas']['SavedRoute'];
export type PlaceCollection = components['schemas']['PlaceCollection'];
export type CollectionDraft = components['schemas']['CollectionDraft'];
export type DeparturePoint = components['schemas']['DeparturePoint'];
export type DepartureDraft = components['schemas']['DepartureDraft'];
export type GeoJsonImportResult = components['schemas']['GeoJsonImportResult'];

export type PlaceCreatePayload = components['schemas']['PlaceCreate'];
export type PlacePatchPayload = components['schemas']['PlacePatch'];

export interface PlaceQueryParams {
  q?: string;
  status?: PlaceStatus[];
  category?: string[];
  tag?: string[];
  accessStatus?: AccessStatus[];
  city?: string[];
  district?: string[];
  collectionId?: string | null;
  updatedWithinDays?: number | null;
  radiusMeters?: number | null;
  distanceCenter?: CoordinateInput | null;
}

export const PLACE_STATUS_LABELS: Record<PlaceStatus, string> = {
  want_to_go: '想去',
  visited: '去过',
  on_hold: '暂时不去',
};

export const ACCESS_STATUS_LABELS: Record<AccessStatus, string> = {
  allowed: '能',
  blocked: '不能',
  unknown: '不确定',
};

export const ACCESS_STATUS_DETAIL_LABELS: Record<AccessStatus, string> = {
  allowed: '能进入',
  blocked: '不能进入',
  unknown: '不确定能否进入',
};

export const DEFAULT_CATEGORIES = [
  '废墟',
  '工业遗址',
  '建筑',
  '自然景观',
  '城市景观',
  '公园',
  '博物馆',
  '展览',
  '店铺',
  '摄影点',
  '其他',
] as const;

export const PLACE_STATUS_ORDER: PlaceStatus[] = ['want_to_go', 'visited', 'on_hold'];
export const ACCESS_STATUS_ORDER: AccessStatus[] = ['allowed', 'blocked', 'unknown'];

export type MapLayerMode = 'vector' | 'traffic' | 'satellite';

export interface MapBoundsWgs84 {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface FeedbackPayload {
  email: string;
  message: string;
  _trap?: string;
}

export interface FeedbackResponse {
  ok: boolean;
}

export interface LinkParseResult {
  url: string | null;
  title: string | null;
  suggestedName: string | null;
  suggestedAddress: string | null;
  suggestedCategory: string | null;
  suggestedTags: string[];
  suggestedNote: string | null;
  aiEnhanced?: boolean;
}

export const APP_NAME = 'CocoDot';
export const APP_VERSION = '1.0.0';
export const GITHUB_REPO_URL = 'https://github.com/yoruuuchan/urbex-route';
export const GITHUB_RELEASES_API =
  'https://api.github.com/repos/yoruuuchan/urbex-route/releases/latest';
