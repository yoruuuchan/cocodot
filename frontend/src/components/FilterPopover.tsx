// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { Crosshair, MapPin, RotateCcw, X } from 'lucide-react';
import {
  ACCESS_STATUS_DETAIL_LABELS,
  ACCESS_STATUS_ORDER,
  PLACE_STATUS_LABELS,
  PLACE_STATUS_ORDER,
  type AccessStatus,
  type CoordinateInput,
  type PlaceCollection,
  type PlaceFilters,
  type PlaceStatus,
} from '../api/types';
import { getFriendlyErrorMessage } from '../api/client';
import { formatCoordPair } from '../utils/format';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import { getPreciseLocation } from '../utils/location';
import { PRESET_SCENE_TAGS } from './PlaceFormSheet';
import { useDismissibleSheet } from './mobile/useDismissibleSheet';
import '../styles/v13-intake.css';
import '../styles/v14-apple-sheets.css';

export function mergeFilterTags(
  libraryTags: readonly string[],
  selectedTags: readonly string[] = [],
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of [...libraryTags, ...PRESET_SCENE_TAGS, ...selectedTags]) {
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    merged.push(clean);
  }
  return merged;
}

export interface ActiveFilters {
  status: PlaceStatus[];
  category: string[];
  tag: string[];
  accessStatus: AccessStatus[];
  city: string[];
  district: string[];
  collectionId: string | null;
  updatedWithinDays: number | null;
  radiusMeters: number | null;
  distanceCenter: CoordinateInput | null;
}

export function countActiveFilters(value: ActiveFilters): number {
  return (
    value.status.length +
    value.category.length +
    value.tag.length +
    value.accessStatus.length +
    value.city.length +
    value.district.length +
    Number(Boolean(value.collectionId)) +
    Number(Boolean(value.updatedWithinDays)) +
    Number(Boolean(value.radiusMeters && value.distanceCenter))
  );
}

interface FilterPopoverProps {
  isMobile: boolean;
  filters: PlaceFilters;
  collections: PlaceCollection[];
  value: ActiveFilters;
  matchedCount: number;
  onChange: (next: ActiveFilters) => void;
  onReset: () => void;
  onClose: () => void;
  onChooseMapCenter: () => void;
}

const UPDATED_OPTIONS: Array<{ days: number | null; label: string }> = [
  { days: null, label: '不限' },
  { days: 7, label: '7 天内' },
  { days: 30, label: '30 天内' },
  { days: 90, label: '90 天内' },
  { days: 365, label: '1 年内' },
];

const RADIUS_OPTIONS: Array<{ meters: number | null; label: string }> = [
  { meters: null, label: '不限' },
  { meters: 1000, label: '1 km' },
  { meters: 3000, label: '3 km' },
  { meters: 5000, label: '5 km' },
  { meters: 10000, label: '10 km' },
  { meters: 30000, label: '30 km' },
];

function toggleItem<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

export function FilterPopover({
  isMobile,
  filters,
  collections,
  value,
  matchedCount,
  onChange,
  onReset,
  onClose,
  onChooseMapCenter,
}: FilterPopoverProps) {
  const totalSelected = countActiveFilters(value);
  const reduceMotion = useReducedMotion();
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const attempt = useRef(0);
  const latest = useRef(value);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dismiss = useDismissibleSheet({
    enabled: isMobile,
    onClose,
    scrollRef,
  });
  latest.current = value;
  useEffect(() => () => { attempt.current += 1; }, []);

  const cities = [...new Set((filters.areas ?? []).flatMap((area) => (area.city ? [area.city] : [])))];
  const districts = [
    ...new Set((filters.areas ?? []).flatMap((area) => (area.district ? [area.district] : []))),
  ];
  const filterTags = mergeFilterTags(filters.tags ?? [], value.tag);

  const selectFilterChange = (next: ActiveFilters) => {
    glassHaptics.selection();
    onChange(next);
  };

  async function useDeviceCenter() {
    const id = ++attempt.current;
    setLocating(true);
    setLocationError('');
    try {
      const { coordinate } = await getPreciseLocation();
      if (id !== attempt.current) return;
      glassHaptics.snap();
      onChange({
        ...latest.current,
        radiusMeters: latest.current.radiusMeters ?? 5000,
        distanceCenter: coordinate,
      });
    } catch (error) {
      if (id === attempt.current) {
        glassHaptics.reject();
        setLocationError(getFriendlyErrorMessage(error, '设备定位失败'));
      }
    } finally {
      if (id === attempt.current) setLocating(false);
    }
  }

  const handleReset = () => {
    attempt.current += 1;
    setLocating(false);
    setLocationError('');
    glassHaptics.snap();
    onReset();
  };

  // ==================== MOBILE FULL-HEIGHT FILTER SHEET ====================
  if (isMobile) {
    const hasRegionOrCollection = collections.length > 0 || cities.length > 0 || districts.length > 0;
    return (
      <motion.div
        className="modal-scrim bottom v14-dismissible-scrim"
        style={dismiss.scrimStyle}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
        onClick={onClose}
      >
        <motion.section
          className="am-sheet-full am-motion-sheet am-filter-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="筛选收藏"
          style={dismiss.sheetStyle}
          transformTemplate={dismiss.sheetTransformTemplate}
          initial={reduceMotion ? { opacity: 0 } : { y: 64, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { y: 56, opacity: 0 }}
          transition={GLASS_SPRING}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="am-full-sheet-head v14-sheet-drag-header" {...dismiss.headerProps}>
            <button
              className="v14-sheet-grabber"
              aria-label="收起筛选收藏"
              {...dismiss.grabberProps}
            >
              <span className="am-grabber-bar" aria-hidden="true" />
            </button>
            <div className="am-subview-header">
              <h2>筛选收藏</h2>
              <div className="am-head-right-group">
                {totalSelected > 0 && (
                  <button type="button" className="am-link-blue-btn" onClick={handleReset}>
                    重置
                  </button>
                )}
                <button
                  type="button"
                  className="am-circle-close"
                  data-glass-tier="dew"
                  onClick={onClose}
                  aria-label="关闭筛选"
                >
                  <X size={18} strokeWidth={2.2} />
                </button>
              </div>
            </div>
          </div>

          <div ref={scrollRef} className="am-full-sheet-scroll">
            {/* Group 1: Status & Access */}
            <div className="am-filter-section-wrap">
              <div className="am-card am-filter-card">
                <div className="am-filter-block">
                  <div className="am-filter-block-title">个人状态</div>
                  <div className="am-chip-flow">
                    {PLACE_STATUS_ORDER.map((st) => (
                      <button
                        key={st}
                        type="button"
                        aria-pressed={value.status.includes(st)}
                        className={`am-chip ${value.status.includes(st) ? 'selected' : ''}`}
                        onClick={() => selectFilterChange({ ...value, status: toggleItem(value.status, st) })}
                      >
                        {PLACE_STATUS_LABELS[st]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="am-filter-block">
                  <div className="am-filter-block-title">通行状态</div>
                  <div className="am-chip-flow">
                    {ACCESS_STATUS_ORDER.map((acc) => (
                      <button
                        key={acc}
                        type="button"
                        aria-pressed={value.accessStatus.includes(acc)}
                        className={`am-chip ${value.accessStatus.includes(acc) ? 'selected' : ''}`}
                        onClick={() =>
                          selectFilterChange({ ...value, accessStatus: toggleItem(value.accessStatus, acc) })
                        }
                      >
                        {acc === 'unknown' ? '不确定' : ACCESS_STATUS_DETAIL_LABELS[acc]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Group 2: Categories & Scene Tags */}
            <div className="am-filter-section-wrap">
              <div className="am-card am-filter-card">
                <div className="am-filter-block">
                  <div className="am-filter-block-title">地点类型</div>
                  <div className="am-chip-flow">
                    {filters.categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        aria-pressed={value.category.includes(cat)}
                        className={`am-chip ${value.category.includes(cat) ? 'selected' : ''}`}
                        onClick={() => selectFilterChange({ ...value, category: toggleItem(value.category, cat) })}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                {filterTags.length > 0 && (
                  <div className="am-filter-block">
                    <div className="am-filter-block-title">场景标签</div>
                    <div className="am-chip-flow" role="group" aria-label="场景标签筛选">
                      {filterTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={value.tag.includes(tag)}
                          className={`am-chip ${value.tag.includes(tag) ? 'selected' : ''}`}
                          onClick={() => selectFilterChange({ ...value, tag: toggleItem(value.tag, tag) })}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Group 3: Collections & Areas */}
            {hasRegionOrCollection && (
              <div className="am-filter-section-wrap">
                <div className="am-card am-filter-card">
                  {collections.length > 0 && (
                    <div className="am-filter-block">
                      <div className="am-filter-block-title">地点合集</div>
                      <div className="am-chip-flow">
                        {collections.map((collection) => (
                          <button
                            type="button"
                            key={collection.id}
                            className={`am-chip ${value.collectionId === collection.id ? 'selected' : ''}`}
                            aria-pressed={value.collectionId === collection.id}
                            onClick={() =>
                              selectFilterChange({
                                ...value,
                                collectionId:
                                  value.collectionId === collection.id ? null : collection.id,
                              })
                            }
                          >
                            {collection.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {cities.length > 0 && (
                    <div className="am-filter-block">
                      <div className="am-filter-block-title">城市</div>
                      <div className="am-chip-flow">
                        {cities.map((name) => (
                          <button
                            type="button"
                            key={name}
                            aria-pressed={value.city.includes(name)}
                            className={`am-chip ${value.city.includes(name) ? 'selected' : ''}`}
                            onClick={() => selectFilterChange({ ...value, city: toggleItem(value.city, name) })}
                          >
                            {name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {districts.length > 0 && (
                    <div className="am-filter-block">
                      <div className="am-filter-block-title">行政区</div>
                      <div className="am-chip-flow">
                        {districts.map((name) => (
                          <button
                            type="button"
                            key={name}
                            aria-pressed={value.district.includes(name)}
                            className={`am-chip ${value.district.includes(name) ? 'selected' : ''}`}
                            onClick={() =>
                              selectFilterChange({ ...value, district: toggleItem(value.district, name) })
                            }
                          >
                            {name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Group 4: Time & Distance (zero nested boxes!) */}
            <div className="am-filter-section-wrap">
              <div className="am-card am-filter-card">
                <div className="am-filter-block">
                  <div className="am-filter-block-title">更新时间</div>
                  <div className="am-chip-flow" role="group" aria-label="更新时间">
                    {UPDATED_OPTIONS.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        aria-pressed={value.updatedWithinDays === opt.days}
                        className={`am-chip ${value.updatedWithinDays === opt.days ? 'selected' : ''}`}
                        onClick={() => {
                          if (value.updatedWithinDays === opt.days) return;
                          selectFilterChange({ ...value, updatedWithinDays: opt.days });
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="am-filter-block">
                  <div className="am-filter-block-head">
                    <span className="am-filter-block-title">距离</span>
                    {(value.radiusMeters || value.distanceCenter) && (
                      <button
                        type="button"
                        className="am-link-blue-btn"
                        onClick={() => {
                          setLocationError('');
                          onChange({ ...value, radiusMeters: null, distanceCenter: null });
                        }}
                      >
                        清除
                      </button>
                    )}
                  </div>
                  <div className="am-chip-flow" role="group" aria-label="距离范围">
                    {RADIUS_OPTIONS.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        aria-pressed={value.radiusMeters === opt.meters}
                        className={`am-chip ${value.radiusMeters === opt.meters ? 'selected' : ''}`}
                        onClick={() => {
                          if (value.radiusMeters === opt.meters) return;
                          selectFilterChange({
                            ...value,
                            radiusMeters: opt.meters,
                            distanceCenter: opt.meters ? value.distanceCenter : null,
                          });
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Flat two-column soft-blue pills — zero nested rounded container */}
                  <div className="am-split-pill-row" style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="am-soft-pill-btn half compact"
                      disabled={locating}
                      onClick={() => void useDeviceCenter()}
                    >
                      {locating ? <span className="ya-breathe" /> : <Crosshair size={15} strokeWidth={2} />}
                      <span>{locating ? '定位中…' : '当前位置'}</span>
                    </button>
                    <button
                      type="button"
                      className="am-soft-pill-btn half compact"
                      disabled={locating}
                      onClick={onChooseMapCenter}
                    >
                      <MapPin size={15} strokeWidth={2} />
                      <span>地图选点</span>
                    </button>
                  </div>

                  {value.distanceCenter ? (
                    <div className="filter-distance-status" style={{ marginTop: 10 }}>
                      <span className="ya-dot frost" />
                      <span className="ya-mono">
                        中心 {formatCoordPair(value.distanceCenter.lng, value.distanceCenter.lat)}
                      </span>
                      {value.radiusMeters && (
                        <span className="route-muted">· {value.radiusMeters / 1000} km 内</span>
                      )}
                    </div>
                  ) : (
                    value.radiusMeters && (
                      <p className="am-muted-caption" style={{ marginTop: 8 }}>
                        需先选定中心点
                      </p>
                    )
                  )}
                  {locationError && (
                    <p className="form-error-banner" role="alert" style={{ marginTop: 8 }}>
                      {locationError}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="am-full-sheet-footer">
            <button type="button" className="am-detail-primary-cta compact" onClick={onClose}>
              <span>查看</span>
              <span className="am-inline-num ya-mono">{matchedCount}</span>
              <span>个结果</span>
            </button>
          </div>
        </motion.section>
      </motion.div>
    );
  }

  // ==================== DESKTOP POPOVER (unchanged) ====================
  const content = (
    <div className="filter-panel ya-glass-strong" data-glass-tier="veil">
      <div className="filter-header">
        <div>
          <h3 className="filter-title">筛选收藏</h3>
          <p className="filter-sub">
            命中 <NumberFlow value={matchedCount} className="ya-mono" /> 个
          </p>
        </div>
        <div className="filter-head-actions">
          {totalSelected > 0 && (
            <button
              type="button"
              className="ya-btn ya-btn-ghost ya-btn-sm"
              onClick={handleReset}
            >
              <RotateCcw size={13} strokeWidth={1.75} />
              <span>重置</span>
            </button>
          )}
          <button type="button" className="ya-icon-btn" onClick={onClose} aria-label="关闭筛选">
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="filter-scroll">
        <section className="filter-group">
          <div className="filter-group-label">个人状态</div>
          <div className="filter-chips">
            {PLACE_STATUS_ORDER.map((st) => (
              <button
                key={st}
                type="button"
                aria-pressed={value.status.includes(st)}
                className={`ya-chip ${value.status.includes(st) ? 'selected' : ''}`}
                onClick={() => selectFilterChange({ ...value, status: toggleItem(value.status, st) })}
              >
                {PLACE_STATUS_LABELS[st]}
              </button>
            ))}
          </div>
        </section>

        <section className="filter-group">
          <div className="filter-group-label">通行状态</div>
          <div className="filter-chips">
            {ACCESS_STATUS_ORDER.map((acc) => (
              <button
                key={acc}
                type="button"
                aria-pressed={value.accessStatus.includes(acc)}
                className={`ya-chip ${value.accessStatus.includes(acc) ? 'selected' : ''}`}
                onClick={() =>
                  selectFilterChange({ ...value, accessStatus: toggleItem(value.accessStatus, acc) })
                }
              >
                {acc === 'unknown' ? '不确定' : ACCESS_STATUS_DETAIL_LABELS[acc]}
              </button>
            ))}
          </div>
        </section>

        <section className="filter-group">
          <div className="filter-group-label">类型</div>
          <div className="filter-chips">
            {filters.categories.map((cat) => (
              <button
                key={cat}
                type="button"
                aria-pressed={value.category.includes(cat)}
                className={`ya-chip ${value.category.includes(cat) ? 'selected' : ''}`}
                onClick={() => selectFilterChange({ ...value, category: toggleItem(value.category, cat) })}
              >
                {cat}
              </button>
            ))}
          </div>
        </section>

        {filterTags.length > 0 && (
          <section className="filter-group">
            <div className="filter-group-label">场景标签</div>
            <div className="filter-chips" role="group" aria-label="场景标签筛选">
              {filterTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={value.tag.includes(tag)}
                  className={`ya-chip ${value.tag.includes(tag) ? 'selected' : ''}`}
                  onClick={() => selectFilterChange({ ...value, tag: toggleItem(value.tag, tag) })}
                >
                  {tag}
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="filter-divider" />

        {collections.length > 0 && (
          <section className="filter-group">
            <div className="filter-group-label">地点合集</div>
            <div className="filter-chips">
              {collections.map((collection) => (
                <button
                  type="button"
                  key={collection.id}
                  className={`ya-chip ${value.collectionId === collection.id ? 'selected' : ''}`}
                  aria-pressed={value.collectionId === collection.id}
                  onClick={() =>
                    selectFilterChange({
                      ...value,
                      collectionId: value.collectionId === collection.id ? null : collection.id,
                    })
                  }
                >
                  {collection.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {(
          [
            ['city', '城市', cities],
            ['district', '行政区', districts],
          ] as const
        )
          .filter(([, , names]) => names.length > 0)
          .map(([key, label, names]) => (
            <section className="filter-group" key={key}>
              <div className="filter-group-label">{label}</div>
              <div className="filter-chips">
                {names.map((name) => (
                  <button
                    type="button"
                    key={name}
                    aria-pressed={value[key].includes(name)}
                    className={`ya-chip ${value[key].includes(name) ? 'selected' : ''}`}
                    onClick={() => selectFilterChange({ ...value, [key]: toggleItem(value[key], name) })}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </section>
          ))}

        <section className="filter-group">
          <div className="filter-group-label">最近更新时间</div>
          <div className="filter-chips" role="group" aria-label="最近更新时间">
            {UPDATED_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                aria-pressed={value.updatedWithinDays === opt.days}
                className={`ya-chip ${value.updatedWithinDays === opt.days ? 'selected' : ''}`}
                onClick={() => {
                  if (value.updatedWithinDays === opt.days) return;
                  selectFilterChange({ ...value, updatedWithinDays: opt.days });
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        <section className="filter-group">
          <div className="filter-group-head-inline">
            <span className="filter-group-label">距离</span>
            {(value.radiusMeters || value.distanceCenter) && (
              <button
                type="button"
                className="text-act-btn"
                onClick={() => {
                  setLocationError('');
                  onChange({ ...value, radiusMeters: null, distanceCenter: null });
                }}
              >
                清除
              </button>
            )}
          </div>
          <div className="filter-chips" role="group" aria-label="距离范围">
            {RADIUS_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                aria-pressed={value.radiusMeters === opt.meters}
                className={`ya-chip ${value.radiusMeters === opt.meters ? 'selected' : ''}`}
                onClick={() => {
                  if (value.radiusMeters === opt.meters) return;
                  selectFilterChange({
                    ...value,
                    radiusMeters: opt.meters,
                    distanceCenter: opt.meters ? value.distanceCenter : null,
                  });
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="filter-distance-box ya-sunken">
            <div className="route-toolbar">
              <button
                type="button"
                className="ya-btn ya-btn-secondary ya-btn-sm"
                disabled={locating}
                onClick={() => void useDeviceCenter()}
              >
                {locating ? <span className="ya-breathe" /> : <Crosshair size={13} strokeWidth={1.85} />}
                <span>{locating ? '定位中…' : '当前位置'}</span>
              </button>
              <button
                type="button"
                className="ya-btn ya-btn-secondary ya-btn-sm"
                disabled={locating}
                onClick={onChooseMapCenter}
              >
                <MapPin size={13} strokeWidth={1.85} />
                <span>地图选点</span>
              </button>
            </div>
            {value.distanceCenter ? (
              <div className="filter-distance-status">
                <span className="ya-dot frost" />
                <span className="ya-mono">
                  中心 {formatCoordPair(value.distanceCenter.lng, value.distanceCenter.lat)}
                </span>
                {value.radiusMeters && (
                  <span className="route-muted">· {value.radiusMeters / 1000} km 内</span>
                )}
              </div>
            ) : (
              value.radiusMeters && (
                <p className="route-muted">需先选定中心点</p>
              )
            )}
            {locationError && (
              <p className="form-error-banner" role="alert">
                {locationError}
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );

  return (
    <motion.div
      className="filter-popover-anchor"
      style={{ transformOrigin: 'top left' }}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={
        reduceMotion
          ? { opacity: 0, transition: { duration: 0.08 } }
          : {
              opacity: 0,
              scale: 0.96,
              y: -4,
              transition: { ...GLASS_SPRING, opacity: { duration: 0.14 } },
            }
      }
      transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
    >
      {content}
    </motion.div>
  );
}
