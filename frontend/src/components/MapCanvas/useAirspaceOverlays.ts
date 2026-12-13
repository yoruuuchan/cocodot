// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MAX_GEO_FILE_BYTES,
  readGeoFile,
  toGeoJsonFeatureCollection,
  type ParsedGeoDocument,
} from '../../local/geoParsers';
import {
  airspaceFeaturesToGeoFeatures,
  createEd269Provider,
  createFaaUasfmProvider,
  FAA_ATTRIBUTION,
  OPENAIP_TILE_TEMPLATE,
  parseEd269Json,
  toOpenAipCustomTileDraft,
  type AirspaceBoundsWgs84,
  type AirspaceFeature,
  type NaAEndpointEntry,
} from '../../local/officialAirspace';
import {
  clearCustomTileSourceAuth,
  createCustomTileSource,
  createLocalFileSourceFromDocument,
  deleteCustomTileSource,
  deleteLocalFileSource,
  listCustomTileSources,
  listLocalFileSources,
  MAX_OVERLAY_NAME_LENGTH,
  setCustomTileSourceAuth,
  updateCustomTileSource,
  updateLocalFileSource,
  type CustomTileSecret,
  type CustomTileSource,
  type CustomTileSourceDraft,
  type LocalFileSource,
  type LocalFileSourcePatch,
} from '../../local/overlaySources';
import type { MapViewport, VectorMapOverlay } from './mapToolGeometry';
import { tileTemplateOrigin, validateMapTileTemplate } from './rasterTiles';

const FAA = createFaaUasfmProvider();
const EU_BOUNDS: AirspaceBoundsWgs84 = { west: -90, south: 0, east: 90, north: 90 };
const LOCAL_COLOR = '#297fca';
const OFFICIAL_COLOR = '#b96a39';

interface OfficialProviderSource extends VectorMapOverlay {
  name: string;
  visible: boolean;
  attribution: string;
  featureCount: number;
  truncated: boolean;
}

interface FaaResult {
  query: MapViewport;
  layer?: OfficialProviderSource;
  error?: string;
}

function asOfficialOverlay(
  id: string, name: string, attribution: string, features: readonly AirspaceFeature[], truncated: boolean,
): OfficialProviderSource {
  return {
    id, name, attribution, truncated, visible: true,
    data: toGeoJsonFeatureCollection(airspaceFeaturesToGeoFeatures(features)),
    color: OFFICIAL_COLOR,
    opacity: 0.78,
    featureCount: features.length,
  };
}

export function faaViewportHint(viewport: MapViewport | null): string | null {
  if (!viewport) return '正在读取地图视口';
  const { bounds: { west, south, east, north }, zoom } = viewport;
  if (zoom < FAA.minZoom) return '放大至 ' + FAA.minZoom + ' 级可加载 FAA 图层';
  if (east - west > FAA.maxBoundsSpanDegrees || north - south > FAA.maxBoundsSpanDegrees) {
    return '请继续放大，使视口宽和高都在 ' + FAA.maxBoundsSpanDegrees + '° 以内';
  }
  if (![west, south, east, north, zoom].every(Number.isFinite)
      || west < -180 || east > 180 || south < -90 || north > 90 || east <= west || north <= south) {
    return '请移动到经纬度范围内的美国空域';
  }
  return null;
}

export function geoImportNotices(document: ParsedGeoDocument): string[] {
  const notices = [];
  if (document.skippedNetworkLinks > 0) {
    notices.push('已拦截 ' + document.skippedNetworkLinks + ' 条 KML 网络链接，图层只读取文件里的离线几何');
  }
  if (document.skippedVertexCount > 0) {
    notices.push('已忽略 ' + document.skippedVertexCount + ' 个无效坐标（包括经纬度越界的点）');
  }
  if (document.skippedFeatureCount > 0) notices.push('已跳过 ' + document.skippedFeatureCount + ' 个无效要素');
  return [...new Set([...notices, ...document.warnings])];
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

type TileDetails = Pick<CustomTileSourceDraft, 'name' | 'urlTemplate' | 'attribution'>;

export function useAirspaceOverlays(viewport: MapViewport | null) {
  const [local, setLocal] = useState<LocalFileSource[]>([]);
  const [tiles, setTiles] = useState<CustomTileSource[]>([]);
  const [storageStatus, setStorageStatus] = useState<{ loading: boolean; error?: string }>({ loading: true });
  const [tileErrors, setTileErrors] = useState<Record<string, string>>({});
  const [faaEnabled, setFaaEnabled] = useState(false);
  const [faaRetry, setFaaRetry] = useState(0);
  const [faaResult, setFaaResult] = useState<FaaResult | null>(null);
  const [ed269, setEd269] = useState<OfficialProviderSource[]>([]);

  useEffect(() => {
    let canceled = false;
    void Promise.all([listLocalFileSources(), listCustomTileSources()]).then(([files, sources]) => {
      if (canceled) return;
      setLocal(files);
      setTiles(sources);
      setStorageStatus({ loading: false });
    }, (error: unknown) => {
      if (!canceled) setStorageStatus({ loading: false, error: errorMessage(error, '读取本地图层失败') });
    });
    return () => { canceled = true; };
  }, []);

  const faaHint = faaEnabled ? faaViewportHint(viewport) : null;
  const faaQuery = faaEnabled && !faaHint ? viewport : null;
  useEffect(() => {
    if (!faaQuery) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void FAA.fetchGeoJson(faaQuery.bounds, { zoom: faaQuery.zoom, signal: controller.signal })
        .then((result) => {
          if (controller.signal.aborted) return;
          setFaaResult({
            query: faaQuery,
            layer: asOfficialOverlay(FAA.id, FAA.name, FAA.attribution, result.geojson.features, result.truncated),
          });
        }, (error: unknown) => {
          if (!controller.signal.aborted) {
            setFaaResult({ query: faaQuery, error: errorMessage(error, 'FAA 数据加载失败') });
          }
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [faaQuery, faaRetry]);

  const activeFaa = faaResult?.query === faaQuery ? faaResult?.layer : undefined;
  const faaError = faaResult?.query === faaQuery ? faaResult?.error : undefined;

  const rasterOverlays = useMemo(
    () => tiles.filter((source) => source.visible && source.tileType === 'raster'),
    [tiles],
  );
  const vectorOverlays = useMemo<VectorMapOverlay[]>(() => [
    ...local.filter((source) => source.visible).map(({ id, geojson, opacity }) => ({
      id, data: geojson, opacity, color: LOCAL_COLOR,
    })),
    ...ed269.filter((source) => source.visible),
    ...(activeFaa ? [activeFaa] : []),
  ], [local, ed269, activeFaa]);
  const overlayAttributions = useMemo(() => [
    ...rasterOverlays.map(({ attribution }) => attribution),
    ...(faaEnabled ? [FAA_ATTRIBUTION] : []),
    ...ed269.filter((source) => source.visible).map(({ attribution }) => attribution),
  ], [rasterOverlays, faaEnabled, ed269]);

  const onTileError = useCallback((id: string, message: string | null) => {
    setTileErrors((previous) => {
      if (previous[id] === (message ?? undefined)) return previous;
      if (message) return { ...previous, [id]: message };
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }, []);

  const putTile = (source: CustomTileSource) => setTiles((previous) =>
    previous.some(({ id }) => id === source.id)
      ? previous.map((entry) => entry.id === source.id ? source : entry)
      : [...previous, source],
  );

  const putEd269 = (source: OfficialProviderSource) => setEd269((previous) =>
    [...previous.filter(({ id }) => id !== source.id), source],
  );

  return {
    local,
    customTiles: tiles.filter(({ urlTemplate }) => urlTemplate !== OPENAIP_TILE_TEMPLATE),
    openAip: tiles.find(({ urlTemplate }) => urlTemplate === OPENAIP_TILE_TEMPLATE),
    storageStatus,
    tileErrors,
    faaEnabled,
    faaHint,
    faaError,
    faaLoading: Boolean(faaQuery && faaResult?.query !== faaQuery),
    activeFaa,
    ed269,
    rasterOverlays,
    vectorOverlays,
    overlayAttributions,
    onTileError,
    setFaaEnabled(enabled: boolean) {
      setFaaResult(null);
      setFaaEnabled(enabled);
    },
    retryFaa() {
      setFaaResult(null);
      setFaaRetry((version) => version + 1);
    },
    async importLocal(file: File) {
      const document = await readGeoFile(file);
      if (document.format === 'gpx') throw new Error('请选择 GeoJSON 或 KML 文件');
      const notices = geoImportNotices(document);
      if (document.features.length === 0) {
        throw new Error(['文件中没有可用的几何要素', ...notices].join('。'));
      }
      const name = (document.name || file.name.replace(/\.[^.]+$/, '')).slice(0, MAX_OVERLAY_NAME_LENGTH);
      const created = await createLocalFileSourceFromDocument(document, { name });
      setLocal((previous) => [...previous, created]);
      return ['已导入 ' + created.featureCount + ' 个要素', ...notices].join('。');
    },
    async patchLocal(id: string, patch: LocalFileSourcePatch) {
      const updated = await updateLocalFileSource(id, patch);
      setLocal((previous) => previous.map((source) =>
        source.id === id ? { ...updated, geojson: source.geojson } : source,
      ));
    },
    async removeLocal(id: string) {
      await deleteLocalFileSource(id);
      setLocal((previous) => previous.filter((source) => source.id !== id));
    },
    async saveTile(details: TileDetails, existing?: CustomTileSource, auth?: CustomTileSecret) {
      const urlTemplate = validateMapTileTemplate(details.urlTemplate);
      if (urlTemplate === OPENAIP_TILE_TEMPLATE) {
        throw new Error('请在「海外参考」里配置 OpenAIP 图层与 Key');
      }
      if (existing) {
        const originChanged = tileTemplateOrigin(urlTemplate) !== tileTemplateOrigin(existing.urlTemplate);
        putTile(await updateCustomTileSource(existing.id, {
          ...details, urlTemplate, tileType: 'raster',
          ...(originChanged ? { token: null, headers: null } : {}),
        }));
        return originChanged && existing.requiresToken ? '瓦片地址已更新，请为新域名填写认证' : '已保存瓦片图层';
      }
      putTile(await createCustomTileSource({ ...details, urlTemplate, ...auth, tileType: 'raster' }));
      return '已添加瓦片图层';
    },
    async patchTile(id: string, patch: { visible?: boolean; opacity?: number }) {
      putTile(await updateCustomTileSource(id, patch));
    },
    async saveTileAuth(id: string, auth: Parameters<typeof setCustomTileSourceAuth>[1]) {
      putTile(await setCustomTileSourceAuth(id, auth));
    },
    async clearTileAuth(id: string) {
      await clearCustomTileSourceAuth(id);
      setTiles((previous) => previous.map((source) => source.id === id
        ? { ...source, requiresToken: false, updatedAt: new Date().toISOString() }
        : source,
      ));
    },
    async removeTile(id: string) {
      await deleteCustomTileSource(id);
      setTiles((previous) => previous.filter((source) => source.id !== id));
      onTileError(id, null);
    },
    async saveOpenAip(key: string) {
      const draft = toOpenAipCustomTileDraft(key);
      const current = tiles.find(({ urlTemplate }) => urlTemplate === OPENAIP_TILE_TEMPLATE);
      if (current) {
        putTile(await setCustomTileSourceAuth(current.id, { token: draft.token }));
      } else {
        putTile(await createCustomTileSource(draft));
      }
    },
    async loadEd269(entry: NaAEndpointEntry, endpointUrl: string) {
      const provider = createEd269Provider({
        id: 'ed269-online-' + entry.country,
        name: entry.name,
        country: entry.country,
        endpointUrl,
        portalUrl: entry.officialPortalUrl,
      });
      const result = await provider.fetchGeoJson(EU_BOUNDS);
      putEd269(asOfficialOverlay(
        provider.id, entry.name, provider.attribution, result.geojson.features, result.truncated,
      ));
      return '已加载 ' + result.featureCount + ' 个欧洲范围内的分区';
    },
    async importEd269(entry: NaAEndpointEntry, file: File) {
      if (file.size > MAX_GEO_FILE_BYTES) throw new Error('ED-269 文件大小不能超过 8 MiB');
      const { features, truncated } = parseEd269Json(await file.text());
      if (features.length === 0) throw new Error('ED-269 文件中没有可用的空域分区');
      putEd269(asOfficialOverlay(
        'ed269-offline-' + entry.country, entry.name + '（离线文件）',
        entry.name + ' · EUROCAE ED-269（用户导入）', features, truncated,
      ));
      return '已导入 ' + features.length + ' 个分区';
    },
    toggleEd269(id: string) {
      setEd269((previous) => previous.map((source) => source.id === id
        ? { ...source, visible: !source.visible }
        : source,
      ));
    },
    removeEd269(id: string) {
      setEd269((previous) => previous.filter((source) => source.id !== id));
    },
  };
}

export type AirspaceOverlays = ReturnType<typeof useAirspaceOverlays>;
