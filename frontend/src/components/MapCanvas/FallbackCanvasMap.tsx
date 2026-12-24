// SPDX-License-Identifier: AGPL-3.0-only
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CoordinateInput, MapLayerMode, PlaceSummary, RouteMode } from '../../api/types';
import { getMarkerVisual } from './markerStyle';
import type { MapToolLayerProps } from './mapToolGeometry';

export interface MapCamera3dOptions {
  lng?: number;
  lat?: number;
  zoom?: number;
  pitch?: number;
  rotation?: number;
  immediate?: boolean;
  durationMs?: number;
}

export interface MapCameraHandle {
  flyTo: (lng: number, lat: number, zoom?: number) => void;
  jumpTo?: (lng: number, lat: number, zoom: number) => void;
  easeZoomTo?: (lng: number, lat: number, zoom: number, durationMs?: number) => void;
  setCamera3d?: (options: MapCamera3dOptions) => void;
  resetNorth?: () => void;
  /** Resolves the WGS-84 coordinate at the visual center of the unobstructed viewport. */
  getVisibleCenterWgs?: (insets: {
    isMobile: boolean;
    rightInsetPx: number;
    bottomInsetPx: number;
    topInsetPx?: number;
  }) => { lng: number; lat: number } | null;
  zoomIn: () => void;
  zoomOut: () => void;
  fitPlaces: (places: PlaceSummary[]) => void;
  fitCoordinates: (coords: Array<{ lng: number; lat: number }>) => void;
}

export interface MapUserLocation {
  lng: number;
  lat: number;
  accuracy: number;
  seq?: number;
  /** When true, updates the blue dot and accuracy circle without moving the map camera. */
  skipCamera?: boolean;
}

export interface MapRoutePoint {
  key: string;
  kind: 'origin' | 'stop' | 'destination';
  index?: number;
  name: string;
  lng: number;
  lat: number;
  completed?: boolean;
  isNext?: boolean;
  placeId?: string;
}

export interface MapRouteOverlay {
  points: MapRoutePoint[];
  mode: RouteMode;
  /** Ephemeral in-memory route geometry (GCJ-02 [lng, lat][]) for live map rendering only; never persisted or exported. */
  ephemeralPathGcj02?: ReadonlyArray<readonly [number, number]>;
}

export interface MapDistanceOverlay {
  lng: number;
  lat: number;
  radiusMeters: number;
}

export interface MapCameraState {
  wgsLng: number;
  wgsLat: number;
  gcjLng: number;
  gcjLat: number;
  zoom: number;
  pitch?: number;
  rotation?: number;
  pitchDeg?: number;
  rotationDeg?: number;
  supports3d?: boolean;
}

export interface MapCanvasCommonProps extends MapToolLayerProps {
  pinnedPlaceIds?: ReadonlySet<string>;
  places: PlaceSummary[];
  selectedPlaceId: string | null;
  basketIds: Set<string>;
  pickMode: boolean;
  draftPin: { lng: number; lat: number } | null;
  userLocation: MapUserLocation | null;
  suppressInitialPlacesFit?: boolean;
  routeOverlay?: MapRouteOverlay | null;
  distanceOverlay?: MapDistanceOverlay | null;
  theme: 'akari' | 'yoru';
  mapLayerMode?: MapLayerMode;
  isMobile: boolean;
  rightInsetPx: number;
  bottomInsetPx: number;
  onSelectPlace: (placeId: string) => void;
  onClearSelection: () => void;
  onMapPick: (coord: CoordinateInput) => void;
  /** Fires on a plain empty-map tap outside pick mode (e.g. relocating Sun Compass). */
  onMapTap?: (coord: CoordinateInput) => void;
  onScaleChange?: (label: string) => void;
  onCameraChange?: (camera: MapCameraState) => void;
  /** Fires on genuine user pan/zoom gestures so pending startup auto-locate never steals the camera. */
  onUserMapInteraction?: () => void;
}

// Web Mercator helpers (world width = 256 * 2^zoom)
function lngToWorldX(lng: number, zoom: number): number {
  const scale = 256 * Math.pow(2, zoom);
  return ((lng + 180) / 360) * scale;
}

function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  const scale = 256 * Math.pow(2, zoom);
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
}

function worldXToLng(x: number, zoom: number): number {
  const scale = 256 * Math.pow(2, zoom);
  return (x / scale) * 360 - 180;
}

function worldYToLat(y: number, zoom: number): number {
  const scale = 256 * Math.pow(2, zoom);
  const n = Math.PI - (2 * Math.PI * y) / scale;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function computeScaleLabel(lat: number, zoom: number): string {
  const metersPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  const rawMeters = metersPerPx * 84;
  const niceSteps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
  let best = niceSteps[0];
  for (const step of niceSteps) {
    if (step <= rawMeters * 1.25) best = step;
  }
  return best >= 1000 ? `${best / 1000} km` : `${best} m`;
}

// Stylized Chongqing river, contour & arterial reference geometry (GCJ02 approximate)
// Gives the mock/fallback map real spatial familiarity without pretending to be live tiles.
const YANGTZE_PATH: Array<[number, number]> = [
  [106.46, 29.455],
  [106.495, 29.485],
  [106.518, 29.512],
  [106.535, 29.532],
  [106.556, 29.545],
  [106.578, 29.555],
  [106.591, 29.566],
  [106.597, 29.583],
  [106.612, 29.599],
  [106.645, 29.618],
];

const JIALING_PATH: Array<[number, number]> = [
  [106.435, 29.615],
  [106.462, 29.595],
  [106.486, 29.578],
  [106.514, 29.569],
  [106.544, 29.567],
  [106.571, 29.571],
  [106.591, 29.566],
];

const ARTERIAL_ROADS: Array<Array<[number, number]>> = [
  [
    [106.45, 29.62],
    [106.50, 29.592],
    [106.536, 29.572],
    [106.564, 29.555],
    [106.588, 29.541],
    [106.645, 29.512],
  ],
  [
    [106.49, 29.495],
    [106.526, 29.524],
    [106.556, 29.548],
    [106.584, 29.568],
    [106.615, 29.588],
    [106.66, 29.612],
  ],
  [
    [106.535, 29.63],
    [106.556, 29.592],
    [106.572, 29.566],
    [106.586, 29.544],
    [106.605, 29.495],
  ],
  [
    [106.46, 29.552],
    [106.518, 29.558],
    [106.556, 29.559],
    [106.592, 29.551],
    [106.655, 29.562],
  ],
  [
    [106.48, 29.532],
    [106.535, 29.545],
    [106.572, 29.547],
    [106.615, 29.536],
    [106.66, 29.528],
  ],
];

const SECONDARY_STREETS: Array<Array<[number, number]>> = [
  [
    [106.495, 29.588],
    [106.532, 29.57],
    [106.562, 29.562],
    [106.605, 29.568],
  ],
  [
    [106.53, 29.512],
    [106.558, 29.536],
    [106.576, 29.552],
    [106.618, 29.578],
  ],
  [
    [106.512, 29.592],
    [106.538, 29.562],
    [106.556, 29.538],
    [106.582, 29.508],
  ],
];

const GREEN_PATCHES: Array<{ lng: number; lat: number; rx: number; ry: number; rot: number; inner?: boolean }> = [
  { lng: 106.614, lat: 29.546, rx: 0.028, ry: 0.018, rot: -18 },
  { lng: 106.615, lat: 29.547, rx: 0.017, ry: 0.011, rot: -16, inner: true },
  { lng: 106.512, lat: 29.556, rx: 0.016, ry: 0.011, rot: 22 },
  { lng: 106.586, lat: 29.552, rx: 0.011, ry: 0.0085, rot: -10 },
  { lng: 106.609, lat: 29.583, rx: 0.018, ry: 0.012, rot: 14 },
  { lng: 106.609, lat: 29.583, rx: 0.01, ry: 0.007, rot: 14, inner: true },
  { lng: 106.542, lat: 29.588, rx: 0.017, ry: 0.01, rot: -25 },
  { lng: 106.564, lat: 29.531, rx: 0.015, ry: 0.009, rot: 12 },
];

const DISTRICT_LABELS: Array<{ name: string; lng: number; lat: number; major?: boolean; river?: boolean }> = [
  { name: '重庆市', lng: 106.554, lat: 29.562, major: true },
  { name: '渝中区', lng: 106.565, lat: 29.557 },
  { name: '南岸区', lng: 106.584, lat: 29.537, major: true },
  { name: '江北区', lng: 106.575, lat: 29.585, major: true },
  { name: '沙坪坝区', lng: 106.494, lat: 29.567 },
  { name: '南山', lng: 106.618, lat: 29.548 },
  { name: '长江', lng: 106.566, lat: 29.549, river: true },
  { name: '嘉陵江', lng: 106.545, lat: 29.567, river: true },
];

interface ClusterNode {
  id: string;
  x: number;
  y: number;
  lng: number;
  lat: number;
  places: PlaceSummary[];
}

export const FallbackCanvasMap = forwardRef<MapCameraHandle, MapCanvasCommonProps>(
  function FallbackCanvasMap(
    {
      places,
      selectedPlaceId,
      basketIds,
      pickMode,
      draftPin,
      userLocation,
      routeOverlay,
      distanceOverlay,
      theme,
      mapLayerMode = 'vector',
      isMobile,
      rightInsetPx,
      bottomInsetPx,
      onSelectPlace,
      onClearSelection,
      onMapPick,
      onScaleChange,
      onCameraChange,
      onUserMapInteraction,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [viewport, setViewport] = useState({ width: 1200, height: 800 });
    const [camera, setCamera] = useState({ lng: 106.574, lat: 29.559, zoom: 13.2 });
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [draggingDraft, setDraggingDraft] = useState(false);

    const hasAutoFittedRef = useRef(false);
    const pointerStateRef = useRef<{
      active: boolean;
      moved: boolean;
      startX: number;
      startY: number;
      startLng: number;
      startLat: number;
      longPressTimer: number | null;
      pointers: Map<number, { x: number; y: number }>;
      pinchStartDist: number;
      pinchStartZoom: number;
    }>({
      active: false,
      moved: false,
      startX: 0,
      startY: 0,
      startLng: 106.574,
      startLat: 29.559,
      longPressTimer: null,
      pointers: new Map(),
      pinchStartDist: 0,
      pinchStartZoom: 13.2,
    });

    // Resize observer
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const updateSize = () => {
        setViewport({ width: el.clientWidth || 1200, height: el.clientHeight || 800 });
      };
      updateSize();
      const observer = new ResizeObserver(updateSize);
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    // Effective visual center shifted slightly away from open side panel or bottom sheet
    const visualCenterOffset = useMemo(() => {
      return {
        dx: isMobile ? 0 : -rightInsetPx / 2,
        dy: isMobile ? -bottomInsetPx / 2 : 0,
      };
    }, [isMobile, rightInsetPx, bottomInsetPx]);

    const project = useCallback(
      (lng: number, lat: number, cam = camera) => {
        const cx = viewport.width / 2 + visualCenterOffset.dx;
        const cy = viewport.height / 2 + visualCenterOffset.dy;
        const x = lngToWorldX(lng, cam.zoom) - lngToWorldX(cam.lng, cam.zoom) + cx;
        const y = latToWorldY(lat, cam.zoom) - latToWorldY(cam.lat, cam.zoom) + cy;
        return { x, y };
      },
      [camera, viewport, visualCenterOffset],
    );

    const unproject = useCallback(
      (screenX: number, screenY: number, cam = camera) => {
        const cx = viewport.width / 2 + visualCenterOffset.dx;
        const cy = viewport.height / 2 + visualCenterOffset.dy;
        const wx = lngToWorldX(cam.lng, cam.zoom) + (screenX - cx);
        const wy = latToWorldY(cam.lat, cam.zoom) + (screenY - cy);
        return {
          lng: worldXToLng(wx, cam.zoom),
          lat: worldYToLat(wy, cam.zoom),
        };
      },
      [camera, viewport, visualCenterOffset],
    );

    const fitCoordinates = useCallback(
      (coords: Array<{ lng: number; lat: number }>) => {
        if (coords.length === 0) return;
        if (coords.length === 1) {
          setCamera({ lng: coords[0].lng, lat: coords[0].lat, zoom: 14.5 });
          return;
        }
        let minLng = Infinity;
        let maxLng = -Infinity;
        let minLat = Infinity;
        let maxLat = -Infinity;
        for (const item of coords) {
          if (item.lng < minLng) minLng = item.lng;
          if (item.lng > maxLng) maxLng = item.lng;
          if (item.lat < minLat) minLat = item.lat;
          if (item.lat > maxLat) maxLat = item.lat;
        }
        const centerLng = (minLng + maxLng) / 2;
        const centerLat = (minLat + maxLat) / 2;
        const availW = Math.max(240, viewport.width - (isMobile ? 64 : rightInsetPx + 140));
        const availH = Math.max(240, viewport.height - (isMobile ? bottomInsetPx + 180 : 180));
        let targetZoom = 15;
        for (let z = 15; z >= 4; z -= 0.25) {
          const spanX = Math.abs(lngToWorldX(maxLng, z) - lngToWorldX(minLng, z));
          const spanY = Math.abs(latToWorldY(minLat, z) - latToWorldY(maxLat, z));
          if (spanX <= availW * 0.72 && spanY <= availH * 0.68) {
            targetZoom = z;
            break;
          }
        }
        setCamera({ lng: centerLng, lat: centerLat, zoom: Math.max(5, Math.min(15.2, targetZoom)) });
      },
      [viewport, isMobile, rightInsetPx, bottomInsetPx],
    );

    const fitPlaces = useCallback(
      (list: PlaceSummary[]) => {
        fitCoordinates(list.map((item) => item.amapCoordinate));
      },
      [fitCoordinates],
    );

    // Auto fit once when places first load
    useEffect(() => {
      if (!hasAutoFittedRef.current && places.length > 0 && viewport.width > 100) {
        hasAutoFittedRef.current = true;
        fitPlaces(places);
      }
    }, [places, viewport.width, fitPlaces]);

    useImperativeHandle(
      ref,
      () => ({
        flyTo: (lng: number, lat: number, zoom?: number) => {
          setCamera((prev) => ({
            lng,
            lat,
            zoom: zoom ?? Math.max(prev.zoom, 13.3),
          }));
        },
        resetNorth: () => {
          // 2D fallback canvas is always north-up
        },
        zoomIn: () => {
          setCamera((prev) => ({ ...prev, zoom: Math.min(18, prev.zoom + 1) }));
        },
        zoomOut: () => {
          setCamera((prev) => ({ ...prev, zoom: Math.max(4, prev.zoom - 1) }));
        },
        fitPlaces,
        fitCoordinates,
      }),
      [fitPlaces, fitCoordinates],
    );

    useEffect(() => {
      if (!userLocation) return;
      const { lng, lat } = userLocation;
      setCamera((previous) => ({ lng, lat, zoom: Math.max(previous.zoom, 16) }));
    }, [userLocation]);

    // Notify parent of dynamic scale bar and camera pose
    useEffect(() => {
      onScaleChange?.(computeScaleLabel(camera.lat, camera.zoom));
      onCameraChange?.({
        wgsLng: camera.lng,
        wgsLat: camera.lat,
        gcjLng: camera.lng,
        gcjLat: camera.lat,
        zoom: camera.zoom,
        pitch: 0,
        rotation: 0,
        pitchDeg: 0,
        rotationDeg: 0,
        supports3d: false,
      });
    }, [camera.lng, camera.lat, camera.zoom, onScaleChange, onCameraChange]);

    // Render vector cartography on canvas
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(viewport.width * dpr);
      canvas.height = Math.round(viewport.height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      const isDark = theme === 'yoru';
      const isSat = mapLayerMode === 'satellite';
      const isTraffic = mapLayerMode === 'traffic';
      const palette = isSat
        ? {
            land: '#243127',
            grid: 'rgba(255, 255, 255, 0.04)',
            park: 'rgba(54, 84, 52, 0.52)',
            parkInner: 'rgba(42, 70, 40, 0.56)',
            parkEdge: 'rgba(130, 168, 118, 0.18)',
            water: '#163147',
            waterEdge: 'rgba(92, 164, 210, 0.28)',
            roadMajor: 'rgba(235, 232, 220, 0.72)',
            roadMajorCasing: 'rgba(15, 22, 18, 0.55)',
            roadMinor: 'rgba(218, 222, 212, 0.24)',
            labelMajor: 'rgba(244, 248, 244, 0.78)',
            labelMinor: 'rgba(218, 228, 220, 0.58)',
            labelRiver: 'rgba(156, 206, 245, 0.72)',
          }
        : isDark
          ? {
              land: '#101727',
              grid: 'rgba(130, 152, 205, 0.055)',
              park: 'rgba(42, 92, 74, 0.28)',
              parkInner: 'rgba(46, 114, 88, 0.24)',
              parkEdge: 'rgba(63, 203, 148, 0.12)',
              water: '#162848',
              waterEdge: 'rgba(122, 149, 250, 0.22)',
              roadMajor: 'rgba(206, 218, 245, 0.16)',
              roadMajorCasing: 'rgba(122, 149, 250, 0.08)',
              roadMinor: 'rgba(148, 165, 205, 0.09)',
              labelMajor: 'rgba(222, 228, 246, 0.56)',
              labelMinor: 'rgba(168, 178, 204, 0.42)',
              labelRiver: 'rgba(146, 178, 248, 0.52)',
            }
          : {
              land: '#ECF0EA',
              grid: 'rgba(79, 108, 232, 0.04)',
              park: '#DCE8D6',
              parkInner: '#CFE1C7',
              parkEdge: 'rgba(43, 147, 101, 0.14)',
              water: '#BDD5EE',
              waterEdge: 'rgba(92, 138, 198, 0.36)',
              roadMajor: '#FCFBF8',
              roadMajorCasing: 'rgba(196, 190, 175, 0.55)',
              roadMinor: 'rgba(255, 255, 255, 0.66)',
              labelMajor: 'rgba(57, 69, 96, 0.62)',
              labelMinor: 'rgba(107, 119, 147, 0.56)',
              labelRiver: 'rgba(66, 104, 154, 0.62)',
            };

      // Base land fill
      ctx.fillStyle = palette.land;
      ctx.fillRect(0, 0, viewport.width, viewport.height);

      // Subtle topographic coordinate grid
      const gridStepDeg = camera.zoom >= 14 ? 0.008 : camera.zoom >= 11.5 ? 0.02 : 0.08;
      const topLeft = unproject(0, 0);
      const bottomRight = unproject(viewport.width, viewport.height);
      const startLng = Math.floor(Math.min(topLeft.lng, bottomRight.lng) / gridStepDeg) * gridStepDeg;
      const endLng = Math.ceil(Math.max(topLeft.lng, bottomRight.lng) / gridStepDeg) * gridStepDeg;
      const startLat = Math.floor(Math.min(topLeft.lat, bottomRight.lat) / gridStepDeg) * gridStepDeg;
      const endLat = Math.ceil(Math.max(topLeft.lat, bottomRight.lat) / gridStepDeg) * gridStepDeg;

      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let lng = startLng; lng <= endLng; lng += gridStepDeg) {
        const pt = project(lng, camera.lat);
        ctx.moveTo(pt.x, 0);
        ctx.lineTo(pt.x, viewport.height);
      }
      for (let lat = startLat; lat <= endLat; lat += gridStepDeg) {
        const pt = project(camera.lng, lat);
        ctx.moveTo(0, pt.y);
        ctx.lineTo(viewport.width, pt.y);
      }
      ctx.stroke();

      // Secondary neighborhood road web
      const subStep = gridStepDeg / 2;
      ctx.strokeStyle = palette.roadMinor;
      ctx.lineWidth = Math.max(1, (camera.zoom - 10) * 0.45);
      ctx.beginPath();
      for (let lng = startLng; lng <= endLng; lng += subStep) {
        const p1 = project(lng, startLat);
        const p2 = project(lng + subStep * 0.18, endLat);
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
      }
      for (let lat = startLat; lat <= endLat; lat += subStep) {
        const p1 = project(startLng, lat);
        const p2 = project(endLng, lat - subStep * 0.12);
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();

      // Green hills & layered contour patches
      for (const patch of GREEN_PATCHES) {
        const c = project(patch.lng, patch.lat);
        const edgeX = project(patch.lng + patch.rx, patch.lat);
        const edgeY = project(patch.lng, patch.lat + patch.ry);
        const rx = Math.abs(edgeX.x - c.x);
        const ry = Math.abs(edgeY.y - c.y);
        if (rx < 4 || ry < 4) continue;
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate((patch.rot * Math.PI) / 180);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fillStyle = patch.inner ? palette.parkInner : palette.park;
        ctx.fill();
        ctx.strokeStyle = palette.parkEdge;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }

      // Smooth curve helper
      const drawSmoothPath = (pts: Array<[number, number]>, widthPx: number, color: string) => {
        if (pts.length < 2) return;
        const projected = pts.map(([lng, lat]) => project(lng, lat));
        ctx.beginPath();
        ctx.moveTo(projected[0].x, projected[0].y);
        for (let i = 1; i < projected.length - 1; i++) {
          const midX = (projected[i].x + projected[i + 1].x) / 2;
          const midY = (projected[i].y + projected[i + 1].y) / 2;
          ctx.quadraticCurveTo(projected[i].x, projected[i].y, midX, midY);
        }
        const last = projected[projected.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = widthPx;
        ctx.strokeStyle = color;
        ctx.stroke();
      };

      const riverScale = Math.pow(2, camera.zoom - 13);
      const yangtzeWidth = Math.max(8, Math.min(64, 24 * riverScale));
      const jialingWidth = Math.max(6, Math.min(48, 17 * riverScale));

      // Draw all river casings first, then fills so the confluence blends seamlessly
      drawSmoothPath(YANGTZE_PATH, yangtzeWidth + 3, palette.waterEdge);
      drawSmoothPath(JIALING_PATH, jialingWidth + 3, palette.waterEdge);
      drawSmoothPath(YANGTZE_PATH, yangtzeWidth, palette.water);
      drawSmoothPath(JIALING_PATH, jialingWidth, palette.water);

      // Secondary streets (subtler, continuous across view)
      const minorRoadW = Math.max(1.4, Math.min(3.6, 1.8 * riverScale));
      for (const road of SECONDARY_STREETS) {
        drawSmoothPath(road, minorRoadW, palette.roadMinor);
      }

      // Major arterial roads: draw all casings first, then white cores so intersections merge cleanly
      const roadW = Math.max(2.4, Math.min(6.4, 3.2 * riverScale));
      for (const road of ARTERIAL_ROADS) {
        drawSmoothPath(road, roadW + 1.8, palette.roadMajorCasing);
      }
      const trafficColors = ['#22c55e', '#f59e0b', '#ef4444', '#22c55e', '#f59e0b'];
      ARTERIAL_ROADS.forEach((road, idx) => {
        drawSmoothPath(road, roadW, isTraffic ? trafficColors[idx % trafficColors.length] : palette.roadMajor);
      });

      // Subtle district & river labels
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const district of DISTRICT_LABELS) {
        const pt = project(district.lng, district.lat);
        if (pt.x < -80 || pt.x > viewport.width + 80 || pt.y < -40 || pt.y > viewport.height + 40) {
          continue;
        }
        if (district.river) {
          ctx.font = '500 11px "Geist", "Noto Sans SC", sans-serif';
          ctx.fillStyle = palette.labelRiver;
        } else if (district.major) {
          ctx.font = '600 13px "Geist", "Noto Sans SC", sans-serif';
          ctx.fillStyle = palette.labelMajor;
        } else {
          ctx.font = '500 11px "Geist", "Noto Sans SC", sans-serif';
          ctx.fillStyle = palette.labelMinor;
        }
        ctx.fillText(district.name, pt.x, pt.y);
      }

      // Distance filter radius overlay
      if (distanceOverlay) {
        const center = project(distanceOverlay.lng, distanceOverlay.lat);
        const metersPerPx =
          (156543.03392 * Math.max(0.087, Math.cos((distanceOverlay.lat * Math.PI) / 180))) /
          Math.pow(2, camera.zoom);
        const radiusPx = distanceOverlay.radiusMeters / metersPerPx;
        if (radiusPx > 4 && radiusPx < 6000) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(center.x, center.y, radiusPx, 0, Math.PI * 2);
          ctx.fillStyle = isDark ? 'rgba(56, 200, 192, 0.12)' : 'rgba(30, 168, 160, 0.11)';
          ctx.fill();
          ctx.setLineDash([6, 6]);
          ctx.lineWidth = 1.75;
          ctx.strokeStyle = isDark ? 'rgba(120, 224, 216, 0.7)' : 'rgba(24, 128, 120, 0.68)';
          ctx.stroke();
          ctx.restore();
        }
      }

      // Route preview polyline overlay
      if (routeOverlay && routeOverlay.points.length >= 2) {
        const projected = routeOverlay.points.map((pt) => project(pt.lng, pt.lat));
        const tracePath = () => {
          ctx.beginPath();
          ctx.moveTo(projected[0].x, projected[0].y);
          for (let i = 1; i < projected.length; i += 1) {
            ctx.lineTo(projected[i].x, projected[i].y);
          }
        };
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // Soft casing so the route pops over roads and rivers
        tracePath();
        ctx.lineWidth = 7.5;
        ctx.strokeStyle = isDark ? 'rgba(11, 16, 32, 0.72)' : 'rgba(255, 255, 255, 0.86)';
        ctx.stroke();

        // Main stroke
        tracePath();
        ctx.lineWidth = 3.5;
        if (routeOverlay.mode === 'walking') {
          ctx.setLineDash([7, 7]);
        } else if (routeOverlay.mode === 'transit') {
          ctx.setLineDash([12, 6]);
        }
        ctx.strokeStyle = isDark ? '#7a95fa' : '#4f6ce8';
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }, [camera, viewport, theme, mapLayerMode, project, unproject, routeOverlay, distanceOverlay]);

    // Screen-space clustering (selected place never gets swallowed into a cluster)
    const clusters = useMemo<ClusterNode[]>(() => {
      const clusterRadius = camera.zoom >= 15.8 ? 0 : 52;
      const result: ClusterNode[] = [];

      const ordered = [...places].sort((a, b) => {
        if (a.id === selectedPlaceId) return -1;
        if (b.id === selectedPlaceId) return 1;
        return 0;
      });

      for (const place of ordered) {
        const { lng, lat } = place.amapCoordinate;
        const pt = project(lng, lat);
        if (
          pt.x < -64 ||
          pt.x > viewport.width + 64 ||
          pt.y < -64 ||
          pt.y > viewport.height + 64
        ) {
          continue;
        }

        const isSelected = place.id === selectedPlaceId;
        let merged = false;

        if (clusterRadius > 0 && !isSelected) {
          for (const node of result) {
            // Never merge into a node that holds the currently selected place
            if (node.places.some((p) => p.id === selectedPlaceId)) continue;
            const dist = Math.hypot(node.x - pt.x, node.y - pt.y);
            if (dist <= clusterRadius) {
              const count = node.places.length;
              node.places.push(place);
              node.x = (node.x * count + pt.x) / (count + 1);
              node.y = (node.y * count + pt.y) / (count + 1);
              node.lng = (node.lng * count + lng) / (count + 1);
              node.lat = (node.lat * count + lat) / (count + 1);
              merged = true;
              break;
            }
          }
        }

        if (!merged) {
          result.push({
            id: place.id,
            x: pt.x,
            y: pt.y,
            lng,
            lat,
            places: [place],
          });
        }
      }

      return result;
    }, [places, selectedPlaceId, camera.zoom, project, viewport]);

    // Wheel zoom centered at cursor
    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      onUserMapInteraction?.();
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const delta = e.deltaY < 0 ? 0.65 : -0.65;

      setCamera((prev) => {
        const nextZoom = Math.max(4, Math.min(18, prev.zoom + delta));
        if (nextZoom === prev.zoom) return prev;
        const anchor = unproject(sx, sy, prev);
        const cx = viewport.width / 2 + visualCenterOffset.dx;
        const cy = viewport.height / 2 + visualCenterOffset.dy;
        const nextWorldX = lngToWorldX(anchor.lng, nextZoom) - (sx - cx);
        const nextWorldY = latToWorldY(anchor.lat, nextZoom) - (sy - cy);
        return {
          lng: worldXToLng(nextWorldX, nextZoom),
          lat: worldYToLat(nextWorldY, nextZoom),
          zoom: nextZoom,
        };
      });
    };

    const clearLongPress = () => {
      if (pointerStateRef.current.longPressTimer !== null) {
        window.clearTimeout(pointerStateRef.current.longPressTimer);
        pointerStateRef.current.longPressTimer = null;
      }
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('[data-map-interactive="true"]')) {
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      const st = pointerStateRef.current;
      st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (st.pointers.size === 2) {
        clearLongPress();
        const pts = Array.from(st.pointers.values());
        st.pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        st.pinchStartZoom = camera.zoom;
        st.moved = true;
        return;
      }

      st.active = true;
      st.moved = false;
      st.startX = e.clientX;
      st.startY = e.clientY;
      st.startLng = camera.lng;
      st.startLat = camera.lat;

      // Long-press anywhere on the map creates a pin even outside explicit pick mode
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect && !pickMode) {
        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;
        clearLongPress();
        st.longPressTimer = window.setTimeout(() => {
          if (!st.moved && st.active) {
            st.moved = true;
            const picked = unproject(localX, localY);
            onMapPick({ lng: picked.lng, lat: picked.lat, coordinateSystem: 'GCJ02' });
          }
        }, 520);
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const st = pointerStateRef.current;
      if (draggingDraft) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          const pos = unproject(e.clientX - rect.left, e.clientY - rect.top);
          onMapPick({ lng: pos.lng, lat: pos.lat, coordinateSystem: 'GCJ02' });
        }
        return;
      }

      if (st.pointers.has(e.pointerId)) {
        st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (st.pointers.size === 2) {
        const pts = Array.from(st.pointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (st.pinchStartDist > 10) {
          const zoomDelta = Math.log2(dist / st.pinchStartDist);
          setCamera((prev) => ({
            ...prev,
            zoom: Math.max(4, Math.min(18, st.pinchStartZoom + zoomDelta)),
          }));
        }
        return;
      }

      if (!st.active) return;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (Math.hypot(dx, dy) > 5) {
        st.moved = true;
        clearLongPress();
      }
      if (st.moved) {
        const nextWx = lngToWorldX(st.startLng, camera.zoom) - dx;
        const nextWy = latToWorldY(st.startLat, camera.zoom) - dy;
        setCamera((prev) => ({
          ...prev,
          lng: worldXToLng(nextWx, prev.zoom),
          lat: worldYToLat(nextWy, prev.zoom),
        }));
      }
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      const st = pointerStateRef.current;
      clearLongPress();
      st.pointers.delete(e.pointerId);

      if (draggingDraft) {
        setDraggingDraft(false);
        return;
      }

      if (st.active && !st.moved && st.pointers.size === 0) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          if (pickMode) {
            const picked = unproject(sx, sy);
            onMapPick({ lng: picked.lng, lat: picked.lat, coordinateSystem: 'GCJ02' });
          } else {
            onClearSelection();
          }
        }
      }
      st.active = false;
    };

    const draftProjected = draftPin ? project(draftPin.lng, draftPin.lat) : null;
    const distanceCenterProjected = distanceOverlay
      ? project(distanceOverlay.lng, distanceOverlay.lat)
      : null;
    const routeNodesProjected = useMemo(() => {
      if (!routeOverlay?.points.length) return [];
      const seen = new Set<string>();
      return routeOverlay.points
        .filter((pt) => {
          if (seen.has(pt.key)) return false;
          seen.add(pt.key);
          return true;
        })
        .map((pt) => ({
          ...pt,
          pos: project(pt.lng, pt.lat),
        }));
    }, [routeOverlay, project]);
    const userDotProjected = userLocation ? project(userLocation.lng, userLocation.lat) : null;
    const accuracyDiameter = userLocation
      ? 2 * userLocation.accuracy * 2 ** camera.zoom /
        (156543.03392 * Math.max(0.087, Math.cos(userLocation.lat * Math.PI / 180)))
      : 0;

    return (
      <div
        ref={containerRef}
        className={`map-surface ${pickMode ? 'pick-cursor' : ''}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="application"
        aria-label="私人地点交互地图"
      >
        <canvas ref={canvasRef} className="map-canvas" />

        {/* User location dot */}
        {userDotProjected && userLocation && (
          <div
            className="map-user-dot"
            style={{
              transform: `translate(${userDotProjected.x}px, ${userDotProjected.y}px)`,
            }}
            aria-label={`当前位置，精度约 ${Math.ceil(userLocation.accuracy)} 米`}
          >
            <span className="map-user-accuracy" style={{ width: accuracyDiameter, height: accuracyDiameter }} />
            <span className="map-user-dot-core" />
          </div>
        )}

        {/* Place markers & clusters */}
        {clusters.map((node) => {
          if (node.places.length > 1) {
            const count = node.places.length;
            return (
              <button
                key={`cluster-${node.id}-${count}`}
                type="button"
                data-map-interactive="true"
                className="map-cluster-btn"
                style={{
                  transform: `translate(${node.x}px, ${node.y}px)`,
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setCamera((prev) => ({
                    lng: node.lng,
                    lat: node.lat,
                    zoom: Math.min(17.5, prev.zoom + 1.8),
                  }));
                }}
                title={`${count} 个收藏地点，点击展开`}
              >
                <span>{count}</span>
              </button>
            );
          }

          const place = node.places[0];
          const isSelected = place.id === selectedPlaceId;
          const isHovered = place.id === hoveredId;
          const inBasket = basketIds.has(place.id);
          const visual = getMarkerVisual(place.category, place.status);
          const showLabel = isSelected || isHovered;

          return (
            <button
              key={place.id}
              type="button"
              data-map-interactive="true"
              className={`map-pin-wrap ${isSelected ? 'selected' : ''} ${inBasket ? 'in-basket' : ''}`}
              style={{
                transform: `translate(${node.x}px, ${node.y}px)`,
                zIndex: isSelected ? 24 : isHovered ? 20 : 10,
              }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectPlace(place.id);
              }}
              onMouseEnter={() => setHoveredId(place.id)}
              onMouseLeave={() => setHoveredId((prev) => (prev === place.id ? null : prev))}
              aria-label={place.name}
            >
              {isSelected && <span className="map-pin-pulse" style={{ background: visual.color }} />}
              <span
                className="map-pin-head"
                style={{
                  background: isSelected ? 'var(--ember-500)' : visual.color,
                }}
              >
                <svg
                  width={isSelected ? 16 : 14}
                  height={isSelected ? 16 : 14}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  dangerouslySetInnerHTML={{ __html: visual.svgPath }}
                />
                {inBasket && <span className="map-pin-basket-pip" title="已在待规划" />}
              </span>
              <span
                className="map-pin-tip"
                style={{
                  borderTopColor: isSelected ? 'var(--ember-500)' : visual.color,
                }}
              />
              {showLabel && (
                <span className={`map-pin-label ${isSelected ? 'selected' : ''}`}>
                  {place.name}
                </span>
              )}
            </button>
          );
        })}

        {/* Distance filter center marker */}
        {distanceCenterProjected && distanceOverlay && (
          <div
            className="map-distance-anchor"
            style={{
              transform: `translate(${distanceCenterProjected.x}px, ${distanceCenterProjected.y}px)`,
            }}
            aria-label={`距离筛选中心，半径 ${Math.round(distanceOverlay.radiusMeters / 1000)} 公里`}
          >
            <span className="map-distance-anchor-ring" />
            <span className="map-distance-anchor-core" />
          </div>
        )}

        {/* Route ordered stop markers */}
        {routeNodesProjected.map((node) => {
          const badge =
            node.kind === 'origin'
              ? '起'
              : node.kind === 'destination'
                ? '终'
                : String(node.index ?? '');
          const stateClass = node.completed
            ? 'done'
            : node.isNext
              ? 'next'
              : node.kind;
          return (
            <button
              key={node.key}
              type="button"
              data-map-interactive="true"
              className={`map-route-pin ${stateClass}`}
              style={{
                transform: `translate(${node.pos.x}px, ${node.pos.y}px)`,
                zIndex: node.isNext ? 34 : node.kind === 'stop' ? 32 : 30,
              }}
              onClick={(e) => {
                e.stopPropagation();
                setCamera((prev) => ({
                  lng: node.lng,
                  lat: node.lat,
                  zoom: Math.max(prev.zoom, 14),
                }));
              }}
              aria-label={`路线节点：${node.name}`}
            >
              {node.isNext && <span className="map-route-pin-pulse" />}
              <span className="map-route-pin-dot ya-mono">{badge}</span>
              <span className="map-route-pin-label">{node.name}</span>
            </button>
          );
        })}

        {/* Draft pin for adding / relocating */}
        {draftProjected && (
          <div
            data-map-interactive="true"
            className="map-draft-pin"
            style={{
              transform: `translate(${draftProjected.x}px, ${draftProjected.y}px)`,
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              setDraggingDraft(true);
            }}
            title="拖动调整落针位置"
          >
            <span className="map-draft-ring" />
            <span className="map-draft-head">
              <span className="map-draft-dot" />
            </span>
            <span className="map-draft-tip" />
            <span className="map-draft-tag">新位置 · 可拖动</span>
          </div>
        )}
      </div>
    );
  },
);
