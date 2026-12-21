// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  BookmarkPlus,
  Car,
  Check,
  ChevronRight,
  Compass,
  FolderOpen,
  Footprints,
  MapPin,
  Pencil,
  Plus,
  Route,
  Search,
  TrainFront,
  Trash2,
  X,
} from 'lucide-react';
import { api, getFriendlyErrorMessage } from '../api/client';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import {
  PLACE_STATUS_LABELS,
  type CoordinateInput,
  type DeparturePoint,
  type PlaceCollection,
  type PlaceSummary,
  type RouteLocation,
  type RouteMode,
  type SavedRoute,
} from '../api/types';
import { formatCoordPair, formatTimestamp, wgs84ToGcj02Display } from '../utils/format';
import { pinRouteLocation, ROUTE_MODE_LABELS } from '../utils/routes';
import { AppleEmptyState } from './AppleEmptyState';
import { CategoryBadge } from './CategoryBadge';
import { GlassConfirmDialog } from './glass/GlassConfirmDialog';
import {
  LiquidGlassSegmented,
  type LiquidGlassSegmentedOption,
} from './glass/LiquidGlassSegmented';
import { useDismissibleSheet } from './mobile/useDismissibleSheet';
import { RoutePointPicker } from './routes/RoutePointPicker';
import '../styles/v13-cards-polish.css';
import '../styles/v14-apple-sheets.css';

export type LibrarySection = 'places' | 'collections' | 'departures' | 'routes';

type DesktopLibraryTab = 'places' | 'collections' | 'routes';

const DESKTOP_LIBRARY_TABS: Array<LiquidGlassSegmentedOption<DesktopLibraryTab>> = [
  { value: 'places', label: '全部地点' },
  { value: 'collections', label: '合集与出发点' },
  { value: 'routes', label: '保存的路线' },
];

function RouteModeGlyph({ mode, size = 17 }: { mode: RouteMode; size?: number }) {
  if (mode === 'walking') return <Footprints size={size} strokeWidth={1.9} />;
  if (mode === 'driving') return <Car size={size} strokeWidth={1.9} />;
  return <TrainFront size={size} strokeWidth={1.9} />;
}

type MapPicker = (accept: (coordinate: CoordinateInput) => void) => void;

interface Props {
  section: LibrarySection;
  isMobile: boolean;
  pickingOnMap: boolean;
  allowPoiSearch?: boolean;
  places?: PlaceSummary[];
  basketIds?: ReadonlySet<string>;
  savedRoutes?: SavedRoute[];
  collections: PlaceCollection[];
  onSectionChange: (section: LibrarySection) => void;
  onCollectionsChange: (collections: PlaceCollection[]) => void;
  onBrowseCollection: (id: string) => void;
  onPlanCollection?: (collection: PlaceCollection) => void;
  /** LOOP-04: pushes a whole collection into the pending queue. */
  onAddCollectionToBasket?: (placeIds: string[]) => Promise<void>;
  onSelectPlace?: (placeId: string) => void;
  onToggleBasket?: (placeId: string) => void;
  onOpenAddPlace?: () => void;
  onOpenSavedRoute?: (routeId: string) => void;
  onStartNewRoute?: () => void;
  onFocusCoordinate?: (lng: number, lat: number) => void;
  onPickOnMap: MapPicker;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

/**
 * Unified Place Library (图5 / 图6):
 * - Merges 「地点合集」 and 「常用出发点」 onto ONE clean scrollable page (no redundant tabs)
 * - Full 92dvh system-style sheet on mobile with zero nested rounded containers
 */
export function LibraryPanel({
  section,
  isMobile,
  pickingOnMap,
  allowPoiSearch = true,
  places = [],
  basketIds,
  savedRoutes = [],
  collections,
  onSectionChange,
  onCollectionsChange,
  onBrowseCollection,
  onPlanCollection,
  onAddCollectionToBasket,
  onSelectPlace,
  onToggleBasket,
  onOpenAddPlace,
  onOpenSavedRoute,
  onStartNewRoute,
  onFocusCoordinate,
  onPickOnMap,
  onNotify,
  onClose,
}: Props) {
  // A collection saved from another panel must show up here without an app restart.
  const collectionsRef = useRef(collections);
  collectionsRef.current = collections;
  const onCollectionsChangeRef = useRef(onCollectionsChange);
  onCollectionsChangeRef.current = onCollectionsChange;
  const reduceMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dismiss = useDismissibleSheet({
    enabled: isMobile && !pickingOnMap,
    onClose,
    scrollRef,
  });

  useEffect(() => {
    const controller = new AbortController();
    api
      .listCollections(controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        const current = collectionsRef.current;
        const unchanged =
          next.length === current.length &&
          next.every(
            (item, index) =>
              item.id === current[index]?.id && item.updatedAt === current[index]?.updatedAt,
          );
        if (!unchanged) onCollectionsChangeRef.current(next);
      })
      .catch(() => {
        // Keep the shell-owned list when the refresh fails.
      });
    return () => controller.abort();
  }, []);

  const collectionsAndDeparturesBody = (
    <div className="am-library-sections">
      <CollectionsSection
        collections={collections}
        onChange={onCollectionsChange}
        onBrowse={onBrowseCollection}
        onPlan={onPlanCollection}
        onAddToBasket={onAddCollectionToBasket}
        onNotify={onNotify}
      />
      <DeparturePointsSection
        allowPoiSearch={allowPoiSearch}
        onPickOnMap={onPickOnMap}
        onFocusCoordinate={onFocusCoordinate}
        onNotify={onNotify}
      />
    </div>
  );

  if (isMobile) {
    return (
      <motion.div
        hidden={pickingOnMap}
        className="modal-scrim bottom v14-dismissible-scrim"
        style={dismiss.scrimStyle}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
        onClick={onClose}
      >
        <motion.section
          className="am-sheet-full am-library-sheet"
          role="dialog"
          aria-label="地点合集"
          aria-modal="true"
          style={dismiss.sheetStyle}
          transformTemplate={dismiss.sheetTransformTemplate}
          initial={reduceMotion ? { opacity: 0 } : { y: 64, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { y: 56, opacity: 0 }}
          transition={GLASS_SPRING}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="am-full-sheet-head v14-sheet-drag-header" {...dismiss.headerProps}>
            <button
              className="v14-sheet-grabber"
              aria-label="收起地点合集"
              {...dismiss.grabberProps}
            >
              <span className="am-grabber-bar" aria-hidden="true" />
            </button>
            <div className="am-subview-header">
              <h2>地点合集</h2>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={onClose}
                aria-label="关闭地点合集"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="am-full-sheet-scroll">{collectionsAndDeparturesBody}</div>
        </motion.section>
      </motion.div>
    );
  }

  const desktopTab: DesktopLibraryTab = section === 'departures' ? 'collections' : section;

  return (
    <div hidden={pickingOnMap}>
      <aside
        className="basket-panel route-panel desktop-side-panel am-library-desktop"
        aria-label="地点库"
      >
        <div className="am-library-desktop-head">
          <div className="am-library-desktop-title-row">
            <h2 className="basket-title">地点库</h2>
            <button
              type="button"
              className="ya-icon-btn"
              onClick={onClose}
              aria-label="关闭地点库"
            >
              <X size={18} strokeWidth={1.75} />
            </button>
          </div>
          <LiquidGlassSegmented<DesktopLibraryTab>
            options={DESKTOP_LIBRARY_TABS}
            value={desktopTab}
            onChange={(next) => onSectionChange(next)}
            ariaLabel="地点库标签页"
            className="am-library-desktop-tabs"
          />
        </div>

        <div className="basket-scroll am-library-desktop-scroll">
          {desktopTab === 'places' ? (
            <DesktopPlacesSection
              places={places}
              basketIds={basketIds}
              onSelectPlace={onSelectPlace}
              onToggleBasket={onToggleBasket}
              onOpenAddPlace={onOpenAddPlace}
            />
          ) : desktopTab === 'routes' ? (
            <DesktopSavedRoutesSection
              places={places}
              savedRoutes={savedRoutes}
              onOpenSavedRoute={onOpenSavedRoute}
              onStartNewRoute={onStartNewRoute}
            />
          ) : (
            collectionsAndDeparturesBody
          )}
        </div>
      </aside>
    </div>
  );
}

function DesktopPlacesSection({
  places,
  basketIds,
  onSelectPlace,
  onToggleBasket,
  onOpenAddPlace,
}: {
  places: PlaceSummary[];
  basketIds?: ReadonlySet<string>;
  onSelectPlace?: (placeId: string) => void;
  onToggleBasket?: (placeId: string) => void;
  onOpenAddPlace?: () => void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();

  const visiblePlaces = useMemo(() => {
    if (!term) return places;
    return places.filter((place) =>
      [place.name, place.address, place.category, ...place.tags].some((value) =>
        value?.toLocaleLowerCase().includes(term),
      ),
    );
  }, [places, term]);

  return (
    <section className="am-section am-library-places-sec" aria-label="全部地点">
      <div className="am-flat-search-pill am-library-search-pill">
        <Search size={15} strokeWidth={2} className="am-search-ico" aria-hidden="true" />
        <input
          type="text"
          className="am-search-input"
          placeholder="搜索地点名称、分类、标签或地址…"
          aria-label="在地点库中搜索"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <button
            type="button"
            className="am-library-search-clear"
            onClick={() => setQuery('')}
            aria-label="清空地点库搜索"
          >
            <X size={13} strokeWidth={2.2} />
          </button>
        )}
      </div>

      <div className="am-detail-sec-head am-library-places-meta">
        <span className="am-detail-sec-meta ya-mono">
          {term ? `匹配 ${visiblePlaces.length} / ${places.length} 个地点` : `共 ${places.length} 个地点`}
        </span>
        {onOpenAddPlace && (
          <button
            type="button"
            className="am-link-blue-btn am-inline-add-btn"
            onClick={onOpenAddPlace}
          >
            <Plus size={15} strokeWidth={2.2} />
            <span>添加地点</span>
          </button>
        )}
      </div>

      {places.length === 0 ? (
        <div className="am-card">
          <AppleEmptyState
            compact
            icon={<MapPin size={40} strokeWidth={1.45} />}
            title="暂无收藏地点"
            description="还没有收藏任何地点，先去地图上添加第一个吧。"
            actionLabel={onOpenAddPlace ? '添加地点' : undefined}
            actionIcon={<Plus size={15} strokeWidth={2.2} />}
            actionVariant="primary"
            onAction={onOpenAddPlace}
          />
        </div>
      ) : visiblePlaces.length === 0 ? (
        <div className="am-card">
          <AppleEmptyState
            compact
            icon={<Search size={40} strokeWidth={1.45} />}
            title="没有匹配的地点"
            description="换个关键词试试，或清空搜索查看全部地点。"
            actionLabel="清空筛选"
            actionVariant="secondary"
            onAction={() => setQuery('')}
          />
        </div>
      ) : (
        <div className="am-card am-grouped-list">
          {visiblePlaces.map((place) => {
            const inBasket = Boolean(basketIds?.has(place.id));
            return (
              <div className="am-list-row-wrap am-library-place-row" key={place.id}>
                <button
                  type="button"
                  className="am-list-row"
                  onClick={() => onSelectPlace?.(place.id)}
                >
                  <CategoryBadge category={place.category} status={place.status} size={34} />
                  <span className="am-list-main">
                    <span className="am-list-title">{place.name}</span>
                    <span className="am-list-sub">
                      {place.category || '未分类'} · {PLACE_STATUS_LABELS[place.status]}
                      {place.address ? ` · ${place.address}` : ''}
                    </span>
                  </span>
                </button>
                {onToggleBasket && (
                  <div className="am-row-icon-actions">
                    <button
                      type="button"
                      className={`am-library-basket-btn${inBasket ? ' is-added' : ''}`}
                      aria-pressed={inBasket}
                      aria-label={
                        inBasket
                          ? `将「${place.name}」移出待规划`
                          : `将「${place.name}」加入待规划`
                      }
                      title={inBasket ? '已在待规划，点击移出' : '加入待规划'}
                      onClick={(event) => {
                        event.stopPropagation();
                        onToggleBasket(place.id);
                      }}
                    >
                      {inBasket ? (
                        <Check size={14} strokeWidth={2.4} />
                      ) : (
                        <Plus size={14} strokeWidth={2.2} />
                      )}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function DesktopSavedRoutesSection({
  places,
  savedRoutes,
  onOpenSavedRoute,
  onStartNewRoute,
}: {
  places: PlaceSummary[];
  savedRoutes: SavedRoute[];
  onOpenSavedRoute?: (routeId: string) => void;
  onStartNewRoute?: () => void;
}) {
  const [routes, setRoutes] = useState<SavedRoute[]>(savedRoutes);

  useEffect(() => {
    setRoutes(savedRoutes);
  }, [savedRoutes]);

  useEffect(() => {
    const controller = new AbortController();
    api
      .listSavedRoutes(controller.signal)
      .then((fresh) => {
        if (!controller.signal.aborted) setRoutes(fresh);
      })
      .catch(() => {
        // Keep shell-owned savedRoutes on refresh failure.
      });
    return () => controller.abort();
  }, []);

  const placeIdSet = useMemo(() => new Set(places.map((item) => item.id)), [places]);

  return (
    <section className="am-section" aria-label="保存的路线">
      <div className="am-detail-sec-head">
        <h3>保存的路线 ({routes.length})</h3>
        {onStartNewRoute && (
          <button
            type="button"
            className="am-link-blue-btn am-inline-add-btn"
            onClick={onStartNewRoute}
          >
            <Plus size={15} strokeWidth={2.2} />
            <span>新建路线</span>
          </button>
        )}
      </div>

      {routes.length === 0 ? (
        <div className="am-card">
          <AppleEmptyState
            compact
            icon={<Route size={40} strokeWidth={1.45} />}
            title="暂无保存的路线"
            description="挑几个想去的地方排一条顺路行程吧。"
            actionLabel={onStartNewRoute ? '新建路线' : undefined}
            actionIcon={<Route size={15} strokeWidth={2} />}
            actionVariant="primary"
            onAction={onStartNewRoute}
          />
        </div>
      ) : (
        <div className="am-card am-grouped-list">
          {routes.map((route) => {
            const rawStopIds = route.draft.stopIds ?? [];
            const activeStopIds =
              placeIdSet.size > 0
                ? rawStopIds.filter((id) => placeIdSet.has(id))
                : rawStopIds;
            const activeSet = new Set(activeStopIds);
            const doneCount = (route.completedStopIds ?? []).filter((id) =>
              activeSet.has(id),
            ).length;
            return (
              <div className="am-list-row-wrap" key={route.id}>
                <button
                  type="button"
                  className="am-list-row"
                  onClick={() => onOpenSavedRoute?.(route.id)}
                >
                  <span className="am-action-icon-circle">
                    <RouteModeGlyph mode={route.draft.mode} size={17} />
                  </span>
                  <span className="am-list-main">
                    <span className="am-list-title">{route.name}</span>
                    <span className="am-list-sub">
                      {ROUTE_MODE_LABELS[route.draft.mode]} · {activeStopIds.length} 站
                      {doneCount > 0 ? ` · 已打卡 ${doneCount}` : ''} ·{' '}
                      {formatTimestamp(route.updatedAt)}
                    </span>
                  </span>
                  <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function CollectionsSection({
  collections,
  onChange,
  onBrowse,
  onPlan,
  onAddToBasket,
  onNotify,
}: {
  collections: PlaceCollection[];
  onChange: (collections: PlaceCollection[]) => void;
  onBrowse: (id: string) => void;
  onPlan?: (collection: PlaceCollection) => void;
  onAddToBasket?: (placeIds: string[]) => Promise<void>;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
}) {
  const [draft, setDraft] = useState<{ id?: string; name: string; placeIds: string[] } | null>(null);
  const [places, setPlaces] = useState<PlaceSummary[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [queueingId, setQueueingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<PlaceCollection | null>(null);
  const editing = draft !== null;

  async function addCollectionToBasket(collection: PlaceCollection) {
    if (!onAddToBasket || queueingId) return;
    setQueueingId(collection.id);
    try {
      await onAddToBasket(collection.placeIds);
      glassHaptics.confirm();
      onNotify?.(`已把「${collection.name}」全部加入待规划`, 'ok');
    } catch (failure) {
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(failure, '无法加入待规划'));
    } finally {
      setQueueingId(null);
    }
  }

  useEffect(() => {
    if (!editing) return;
    const controller = new AbortController();
    setLoading(true);
    api
      .listPlaces({}, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPlaces(result.items);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setError(getFriendlyErrorMessage(failure, '无法读取收藏地点'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [editing]);

  function begin(collection?: PlaceCollection) {
    setError('');
    setQuery('');
    setDraft(
      collection
        ? { id: collection.id, name: collection.name, placeIds: collection.placeIds }
        : { name: '', placeIds: [] },
    );
  }

  async function save() {
    if (!draft?.name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const saved = await api.saveCollection(
        { name: draft.name, placeIds: draft.placeIds },
        draft.id,
      );
      onChange([saved, ...collections.filter((item) => item.id !== saved.id)]);
      setDraft(null);
      glassHaptics.confirm();
      onNotify?.(`已保存合集「${saved.name}」`, 'ok');
    } catch (failure) {
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(failure, '无法保存合集'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove() {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setBusy(true);
    setError('');
    try {
      await api.deleteCollection(target.id);
      onChange(collections.filter((collection) => collection.id !== target.id));
      setConfirmDelete(null);
      glassHaptics.confirm();
      onNotify?.(`已删除合集「${target.name}」`, 'info');
    } catch (failure) {
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(failure, '无法删除合集'));
    } finally {
      setBusy(false);
    }
  }

  const term = query.trim().toLocaleLowerCase();
  const visible = places
    .filter((place) =>
      [place.name, place.address, place.category, ...place.tags].some((value) =>
        value?.toLocaleLowerCase().includes(term),
      ),
    )
    .slice(0, 60);
  const placeNames = new Map(places.map((place) => [place.id, place.name]));

  return (
    <section className="am-section">
      <div className="am-detail-sec-head">
        <h3>地点合集 ({collections.length})</h3>
        {!draft && (
          <button
            type="button"
            className="am-link-blue-btn am-inline-add-btn"
            disabled={busy}
            onClick={() => begin()}
          >
            <Plus size={15} strokeWidth={2.2} />
            <span>新建</span>
          </button>
        )}
      </div>

      {error && (
        <p className="form-error-banner" role="alert">
          <AlertTriangle size={14} strokeWidth={2} />
          <span>{error}</span>
        </p>
      )}

      {draft ? (
        <fieldset className="am-card am-flat-editor" disabled={busy}>
          <div className="am-feedback-field">
            <span>合集名称</span>
            <input
              id="collection-name-input"
              className="am-flat-input"
              value={draft.name}
              maxLength={160}
              placeholder="如：重庆废墟清单、海边摄影点"
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </div>

          <div className="am-filter-block-head">
            <span className="am-filter-block-title">选择收藏地点</span>
            <span className="am-detail-sec-meta ya-mono">已选 {draft.placeIds.length} 个</span>
          </div>

          {draft.placeIds.length > 0 && (
            <div className="am-chip-flow" aria-label="已加入的地点">
              {draft.placeIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="am-chip selected"
                  aria-label={`移出${placeNames.get(id) ?? '已删除的地点'}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      placeIds: draft.placeIds.filter((value) => value !== id),
                    })
                  }
                >
                  <span>{placeNames.get(id) ?? '已删除的地点'}</span>
                  <X size={12} strokeWidth={2.2} />
                </button>
              ))}
            </div>
          )}

          <div className="am-flat-search-pill">
            <Search size={15} strokeWidth={2} className="am-search-ico" />
            <input
              className="am-search-input"
              placeholder="按名称、类型或地址筛选收藏…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          {loading && (
            <div className="route-status-row" role="status">
              <span className="ya-breathe" />
              <span>正在读取地点…</span>
            </div>
          )}

          {visible.length > 0 && (
            <div className="am-flat-check-list" role="group" aria-label="选择合集地点">
              {visible.map((place) => {
                const checked = draft.placeIds.includes(place.id);
                return (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    className="am-flat-check-row v14-apple-check-row"
                    key={place.id}
                    onClick={() => {
                      glassHaptics.selection();
                      const placeIds = checked
                        ? draft.placeIds.filter((id) => id !== place.id)
                        : [...draft.placeIds, place.id];
                      setDraft({ ...draft, placeIds });
                    }}
                  >
                    <span
                      className={`v14-apple-check-circle${checked ? ' is-checked' : ''}`}
                      aria-hidden="true"
                    >
                      {checked && <Check size={13} strokeWidth={3} />}
                    </span>
                    <span className="am-list-main">
                      <span className="am-list-title">{place.name}</span>
                      <span className="am-list-sub">
                        {place.category || '未分类'} · {PLACE_STATUS_LABELS[place.status]}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {!loading && !visible.length && <p className="am-muted-caption">没有匹配的收藏地点</p>}

          <div className="am-split-pill-row">
            <button
              type="button"
              className="am-soft-pill-btn half compact"
              onClick={() => setDraft(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="am-detail-primary-cta compact"
              disabled={!draft.name.trim()}
              onClick={() => void save()}
            >
              {busy ? (
                <>
                  <span className="ya-breathe" />
                  <span>保存中…</span>
                </>
              ) : (
                '保存合集'
              )}
            </button>
          </div>
        </fieldset>
      ) : collections.length === 0 ? (
        <div className="am-card">
          <AppleEmptyState
            compact
            icon={<FolderOpen size={40} strokeWidth={1.45} />}
            title="暂无地点合集"
            description="把同主题或同城市的地点整理进合集，方便一键筛选与排路线。"
            actionLabel="新建合集"
            actionIcon={<Plus size={15} strokeWidth={2.2} />}
            actionVariant="pill"
            onAction={() => begin()}
          />
        </div>
      ) : (
        <div className="am-card am-grouped-list">
          {collections.map((item) => (
            <div className="am-list-row-wrap am-collection-row" key={item.id}>
              <button
                type="button"
                className="am-list-row"
                onClick={() => onBrowse(item.id)}
              >
                <span className="am-action-icon-circle">
                  <FolderOpen size={18} strokeWidth={1.9} />
                </span>
                <span className="am-list-main">
                  <span className="am-list-title">{item.name}</span>
                  <span className="am-list-sub ya-mono">{item.placeIds.length} 个地点</span>
                </span>
                <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
              </button>
              <div className="am-collection-actions-bar">
                <div className="am-collection-primary-actions">
                  {onPlan && (
                    <button
                      type="button"
                      className="am-collection-plan-btn"
                      aria-label={`用合集「${item.name}」规划路线`}
                      title="用此合集规划路线"
                      disabled={busy || item.placeIds.length === 0}
                      onClick={() => onPlan(item)}
                    >
                      <Route size={13} strokeWidth={2.1} aria-hidden="true" />
                      <span>规划</span>
                    </button>
                  )}
                  {onAddToBasket && (
                    <button
                      type="button"
                      className="am-collection-queue-btn"
                      aria-label={`把合集「${item.name}」全部加入待规划`}
                      title="全部加入待规划"
                      disabled={busy || queueingId === item.id || item.placeIds.length === 0}
                      onClick={() => void addCollectionToBasket(item)}
                    >
                      {queueingId === item.id ? (
                        <span className="ya-breathe" />
                      ) : (
                        <BookmarkPlus size={13} strokeWidth={2.1} aria-hidden="true" />
                      )}
                      <span>待规划</span>
                    </button>
                  )}
                </div>
                <div className="am-collection-secondary-actions">
                  <button
                    type="button"
                    className="am-row-more-btn"
                    aria-label={`编辑合集「${item.name}」`}
                    disabled={busy}
                    onClick={() => begin(item)}
                  >
                    <Pencil size={16} strokeWidth={1.9} />
                  </button>
                  <button
                    type="button"
                    className="am-row-more-btn danger"
                    aria-label={`删除合集「${item.name}」`}
                    disabled={busy}
                    onClick={() => setConfirmDelete(item)}
                  >
                    <Trash2 size={16} strokeWidth={1.9} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <GlassConfirmDialog
        open={Boolean(confirmDelete)}
        title={confirmDelete ? `删除合集「${confirmDelete.name}」？` : '删除合集？'}
        description="仅删除合集分组本身，里面的收藏地点和图片都会保留。"
        confirmLabel="确认删除"
        tone="danger"
        busy={busy}
        onConfirm={confirmRemove}
        onCancel={() => {
          if (!busy) setConfirmDelete(null);
        }}
      />
    </section>
  );
}

function DeparturePointsSection({
  allowPoiSearch,
  onPickOnMap,
  onFocusCoordinate,
  onNotify,
}: {
  allowPoiSearch: boolean;
  onPickOnMap: MapPicker;
  onFocusCoordinate?: (lng: number, lat: number) => void;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
}) {
  const [points, setPoints] = useState<DeparturePoint[]>([]);
  const [draft, setDraft] = useState<{
    id?: string;
    name: string;
    coordinate: CoordinateInput | null;
  } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<DeparturePoint | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .listDeparturePoints(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPoints(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setError(getFriendlyErrorMessage(failure, '无法读取常用出发点'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  function select(point: RouteLocation) {
    const coordinate =
      point.endpoint.kind === 'pin' ? point.endpoint.coordinate : point.amapCoordinate;
    if (coordinate) {
      setDraft((current) => current && { ...current, name: current.name || point.name, coordinate });
      if (point.amapCoordinate) {
        onFocusCoordinate?.(point.amapCoordinate.lng, point.amapCoordinate.lat);
      }
    }
    setChoosing(false);
  }

  async function save() {
    if (!draft?.name.trim() || !draft.coordinate) return;
    setBusy(true);
    setError('');
    try {
      const point = await api.saveDeparturePoint(
        { name: draft.name, coordinate: draft.coordinate },
        draft.id,
      );
      setPoints((current) => [point, ...current.filter((item) => item.id !== point.id)]);
      setDraft(null);
      glassHaptics.confirm();
      onNotify?.(`已保存常用出发点「${point.name}」`, 'ok');
    } catch (failure) {
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(failure, '无法保存出发点'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove() {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setBusy(true);
    setError('');
    try {
      await api.deleteDeparturePoint(target.id);
      setPoints((current) => current.filter((item) => item.id !== target.id));
      setConfirmDelete(null);
      glassHaptics.confirm();
      onNotify?.(`已删除出发点「${target.name}」`, 'info');
    } catch (failure) {
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(failure, '无法删除出发点'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="am-section">
      <div className="am-detail-sec-head">
        <h3>常用出发点 ({points.length})</h3>
        {!draft && (
          <button
            type="button"
            className="am-link-blue-btn am-inline-add-btn"
            disabled={busy}
            onClick={() => {
              setError('');
              setDraft({ name: '', coordinate: null });
            }}
          >
            <Plus size={15} strokeWidth={2.2} />
            <span>新建</span>
          </button>
        )}
      </div>

      {error && (
        <p className="form-error-banner" role="alert">
          <AlertTriangle size={14} strokeWidth={2} />
          <span>{error}</span>
        </p>
      )}

      {draft ? (
        choosing ? (
          <RoutePointPicker
            label="选择出发点位置"
            stopOnly={false}
            allowSavedDepartures={false}
            allowPoiSearch={allowPoiSearch}
            onChoose={select}
            onCancel={() => setChoosing(false)}
            onMap={() =>
              onPickOnMap((coordinate) => select(pinRouteLocation('地图选点', coordinate)))
            }
          />
        ) : (
          <fieldset className="am-card am-flat-editor" disabled={busy}>
            <div className="am-feedback-field">
              <span>出发点名称</span>
              <input
                id="departure-name-input"
                className="am-flat-input"
                value={draft.name}
                maxLength={160}
                placeholder="如：家、公司、茶园地铁站、酒店"
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </div>

            <div className="am-feedback-field">
              <span>坐标位置</span>
              <button
                type="button"
                className="am-flat-select-row"
                onClick={() => setChoosing(true)}
              >
                <MapPin size={17} strokeWidth={1.9} className="am-dir-icon" />
                <span className="am-flat-select-val">
                  {draft.coordinate
                    ? formatCoordPair(draft.coordinate.lng, draft.coordinate.lat)
                    : '选择位置'}
                </span>
                <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
              </button>
            </div>

            <div className="am-split-pill-row">
              <button
                type="button"
                className="am-soft-pill-btn half compact"
                onClick={() => setDraft(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="am-detail-primary-cta compact"
                disabled={!draft.name.trim() || !draft.coordinate}
                onClick={() => void save()}
              >
                {busy ? (
                <>
                  <span className="ya-breathe" />
                  <span>保存中…</span>
                </>
              ) : (
                '保存出发点'
              )}
              </button>
            </div>
          </fieldset>
        )
      ) : loading ? (
        <div className="am-card am-empty-card is-loading" role="status">
          <span className="ya-breathe" />
          <span>正在读取常用出发点…</span>
        </div>
      ) : points.length === 0 ? (
        <div className="am-card">
          <AppleEmptyState
            compact
            icon={<Compass size={40} strokeWidth={1.45} />}
            title="暂无常用出发点"
            description="把家、公司或常住酒店存下来，排路线选起点时不用每次重复找。"
            actionLabel="添加出发点"
            actionIcon={<Plus size={15} strokeWidth={2.2} />}
            actionVariant="pill"
            onAction={() => {
              setError('');
              setDraft({ name: '', coordinate: null });
            }}
          />
        </div>
      ) : (
        <div className="am-card am-grouped-list">
          {points.map((point) => (
            <div className="am-list-row-wrap" key={point.id}>
              <button
                type="button"
                className="am-list-row"
                onClick={() => {
                  const [lng, lat] = wgs84ToGcj02Display(
                    point.coordinate.lng,
                    point.coordinate.lat,
                  );
                  onFocusCoordinate?.(lng, lat);
                }}
              >
                <span className="am-action-icon-circle">
                  <Compass size={18} strokeWidth={1.9} />
                </span>
                <span className="am-list-main">
                  <span className="am-list-title">{point.name}</span>
                  <span className="am-list-sub ya-mono">
                    {formatCoordPair(point.coordinate.lng, point.coordinate.lat)}
                  </span>
                </span>
              </button>
              <div className="am-row-icon-actions">
                <button
                  type="button"
                  className="am-row-more-btn"
                  aria-label={`编辑出发点「${point.name}」`}
                  disabled={busy}
                  onClick={() => setDraft(point)}
                >
                  <Pencil size={16} strokeWidth={1.9} />
                </button>
                <button
                  type="button"
                  className="am-row-more-btn danger"
                  aria-label={`删除出发点「${point.name}」`}
                  disabled={busy}
                  onClick={() => setConfirmDelete(point)}
                >
                  <Trash2 size={16} strokeWidth={1.9} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <GlassConfirmDialog
        open={Boolean(confirmDelete)}
        title={confirmDelete ? `删除常用出发点「${confirmDelete.name}」？` : '删除常用出发点？'}
        description="已保存的路线里使用的出发点快照不受影响。"
        confirmLabel="确认删除"
        tone="danger"
        busy={busy}
        onConfirm={confirmRemove}
        onCancel={() => {
          if (!busy) setConfirmDelete(null);
        }}
      />
    </section>
  );
}
