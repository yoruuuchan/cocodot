// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, Pin, Plus, Search, X } from 'lucide-react';
import type { PlaceSummary } from '../../api/types';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { CategoryBadge } from '../CategoryBadge';

interface PinPlacesSheetProps {
  open: boolean;
  places: PlaceSummary[];
  pinnedIds: string[];
  onTogglePin: (place: PlaceSummary) => void;
  onOpenAddNewPlace: () => void;
  onClose: () => void;
}

export function PinPlacesSheet({
  open,
  places,
  pinnedIds,
  onTogglePin,
  onOpenAddNewPlace,
  onClose,
}: PinPlacesSheetProps) {
  const [query, setQuery] = useState('');
  const [initialPinnedSnapshot, setInitialPinnedSnapshot] = useState<Set<string>>(new Set());
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (open) {
      setQuery('');
      setInitialPinnedSnapshot(new Set(pinnedIds));
    }
    // Intentionally snapshot pinned order only on open so tapping rows never causes list jumps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const orderedPlaces = useMemo(() => {
    const unpinnedFirst: PlaceSummary[] = [];
    const alreadyPinned: PlaceSummary[] = [];
    for (const place of places) {
      if (initialPinnedSnapshot.has(place.id)) {
        alreadyPinned.push(place);
      } else {
        unpinnedFirst.push(place);
      }
    }
    return [...unpinnedFirst, ...alreadyPinned];
  }, [places, initialPinnedSnapshot]);

  const filteredPlaces = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return orderedPlaces;
    return orderedPlaces.filter((place) => {
      const haystack = [place.name, place.address, place.category, ...(place.tags ?? [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }, [orderedPlaces, query]);

  const unpinnedCount = useMemo(
    () => places.filter((place) => !pinnedSet.has(place.id)).length,
    [places, pinnedSet],
  );

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-scrim bottom am-pin-sheet-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={onClose}
        >
          <motion.section
            className="am-add-sheet am-sheet-full am-pin-sheet"
            aria-label="添加置顶"
            initial={reduceMotion ? { opacity: 0 } : { y: 64, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { y: 56, opacity: 0 }}
            transition={GLASS_SPRING}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="am-grabber-bar am-pin-sheet-grabber" aria-hidden="true" />

            <div className="am-pin-sheet-head">
              <span className="am-pin-head-spacer" aria-hidden="true" />
              <h3>添加置顶</h3>
              <button
                type="button"
                className="am-circle-confirm am-pin-done-btn"
                onClick={onClose}
                aria-label="完成添加置顶"
              >
                <Check size={20} strokeWidth={2.6} />
              </button>
            </div>

            <div className="am-add-input-box">
              <div className="am-add-search-pill">
                <Search size={17} strokeWidth={2.2} className="am-search-ico" />
                <input
                  type="text"
                  className="am-add-search-input"
                  placeholder="搜索地点"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label="搜索可置顶的收藏地点"
                />
                {query && (
                  <button
                    type="button"
                    className="am-input-clear"
                    onClick={() => setQuery('')}
                    aria-label="清空搜索"
                  >
                    <X size={13} strokeWidth={2.2} />
                  </button>
                )}
              </div>
            </div>

            <div className="am-add-scroll">
              {(query.trim() || (places.length > 0 && unpinnedCount === 0)) && (
                <div className="am-pin-section-head">
                  {query.trim() ? (
                    <span className="am-section-kicker">{filteredPlaces.length} 个结果</span>
                  ) : (
                    <span className="am-muted-caption">已全部置顶</span>
                  )}
                </div>
              )}

              {places.length === 0 ? (
                <div className="am-card am-empty-card">
                  <p>暂无收藏地点</p>
                  <button
                    type="button"
                    className="am-pin-empty-cta"
                    onClick={() => {
                      onClose();
                      onOpenAddNewPlace();
                    }}
                  >
                    <Plus size={15} strokeWidth={2.3} />
                    <span>添加地点</span>
                  </button>
                </div>
              ) : filteredPlaces.length === 0 ? (
                <div className="am-card am-empty-card">
                  <p>无匹配地点</p>
                </div>
              ) : (
                <div className="am-card am-grouped-list">
                  {filteredPlaces.map((place) => {
                    const isPinned = pinnedSet.has(place.id);
                    const subtitle = [place.category || '未分类', place.address]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <div key={place.id} className="am-list-row-wrap am-pin-pick-row">
                        <button
                          type="button"
                          className="am-list-row"
                          onClick={() => onTogglePin(place)}
                        >
                          <CategoryBadge
                            category={place.category}
                            status={place.status}
                            size={40}
                          />
                          <span className="am-list-main">
                            <span className="am-list-title">{place.name}</span>
                            <span className="am-list-sub">{subtitle}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className={`am-pin-pick-btn ${isPinned ? 'is-pinned' : ''}`}
                          aria-label={isPinned ? `取消置顶「${place.name}」` : `置顶「${place.name}」`}
                          aria-pressed={isPinned}
                          onClick={() => onTogglePin(place)}
                        >
                          <Pin
                            size={20}
                            strokeWidth={2}
                            fill={isPinned ? 'currentColor' : 'none'}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
