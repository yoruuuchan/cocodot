// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check } from 'lucide-react';
import type { PlaceSummary } from '../../api/types';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { CategoryBadge } from '../CategoryBadge';

interface EditablePlacesListProps {
  places: PlaceSummary[];
  collectionNamesByPlaceId: Map<string, string[]>;
  multiSelect: boolean;
  selectedIds: Set<string>;
  deleteActionLabel: string;
  onToggleSelect: (placeId: string) => void;
  onRequestDeleteOne: (place: PlaceSummary) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
}

export function EditablePlacesList({
  places,
  collectionNamesByPlaceId,
  multiSelect,
  selectedIds,
  deleteActionLabel,
  onToggleSelect,
  onRequestDeleteOne,
  onReorder,
}: EditablePlacesListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ index: number; pointerId: number; placeId: string } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();

  const stopDragging = (cancelled: boolean, event?: React.PointerEvent<HTMLDivElement>) => {
    const held = dragRef.current;
    if (!held) return;
    if (event && event.pointerId !== held.pointerId) return;
    if (event && listRef.current?.hasPointerCapture?.(held.pointerId)) {
      try {
        listRef.current.releasePointerCapture(held.pointerId);
      } catch {
        // ignore release errors
      }
    }
    dragRef.current = null;
    setDraggingId(null);
    if (!cancelled) {
      glassHaptics.drop();
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const held = dragRef.current;
    const container = listRef.current;
    if (!held || held.pointerId !== event.pointerId || !container) return;

    // Gently nudge the parent scroll container when dragging near top/bottom viewport edges
    const scrollHost = container.closest<HTMLElement>('.am-sheet-scroll');
    if (scrollHost) {
      const scrollRect = scrollHost.getBoundingClientRect();
      const edgeZone = 68;
      if (event.clientY < scrollRect.top + edgeZone) {
        scrollHost.scrollTop -= 8;
      } else if (event.clientY > scrollRect.bottom - edgeZone) {
        scrollHost.scrollTop += 8;
      }
    }

    const listRect = container.getBoundingClientRect();
    const localY = event.clientY - listRect.top;
    const rowNodes = Array.from(container.querySelectorAll<HTMLElement>('[data-edit-index]'));
    if (rowNodes.length === 0) return;

    let nextIndex = held.index;

    // Compare against settled offsetTop midpoints so FLIP transforms never cause oscillation
    for (let i = 0; i < held.index; i += 1) {
      const row = rowNodes[i];
      if (!row) continue;
      const midY = row.offsetTop + row.offsetHeight / 2;
      if (localY < midY) {
        nextIndex = i;
        break;
      }
    }

    if (nextIndex === held.index) {
      for (let i = rowNodes.length - 1; i > held.index; i -= 1) {
        const row = rowNodes[i];
        if (!row) continue;
        const midY = row.offsetTop + row.offsetHeight / 2;
        if (localY > midY) {
          nextIndex = i;
          break;
        }
      }
    }

    if (nextIndex !== held.index) {
      onReorder(held.index, nextIndex);
      held.index = nextIndex;
      glassHaptics.selection({ frequent: true });
    }
  };

  return (
    <div
      ref={listRef}
      className={`am-card am-grouped-list am-edit-list ${draggingId ? 'is-reordering' : ''}`}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => stopDragging(false, event)}
      onPointerCancel={(event) => stopDragging(true, event)}
      onLostPointerCapture={() => stopDragging(true)}
    >
      {places.map((place, index) => {
        const isDragging = draggingId === place.id;
        const isSelected = selectedIds.has(place.id);
        const subtitle = [place.category || '未分类', place.address].filter(Boolean).join(' · ');
        const collectionTag = collectionNamesByPlaceId.get(place.id)?.[0] ?? null;

        return (
          <motion.div
            key={place.id}
            data-edit-index={index}
            layout={reduceMotion ? false : 'position'}
            animate={
              isDragging
                ? { scale: reduceMotion ? 1 : 1.018, zIndex: 14 }
                : { scale: 1, zIndex: 1 }
            }
            transition={{
              layout: GLASS_SPRING,
              scale: GLASS_SPRING,
            }}
            className={`am-list-row-wrap am-edit-row ${isDragging ? 'is-dragging' : ''} ${multiSelect && isSelected ? 'is-selected' : ''}`}
          >
            {multiSelect ? (
              <button
                type="button"
                className="am-edit-select-row-btn"
                aria-pressed={isSelected}
                aria-label={`${isSelected ? '取消选择' : '选择'}「${place.name}」`}
                onClick={() => {
                  glassHaptics.selection();
                  onToggleSelect(place.id);
                }}
              >
                <span className={`am-edit-check-circle ${isSelected ? 'checked' : ''}`} aria-hidden="true">
                  {isSelected && <Check size={13} strokeWidth={3} />}
                </span>
                <CategoryBadge category={place.category} status={place.status} size={40} />
                <span className="am-list-main">
                  <span className="am-list-title">{place.name}</span>
                  <span className="am-list-sub">{subtitle}</span>
                  {collectionTag && (
                    <span className="am-list-collection-tag">
                      <Check size={12} strokeWidth={2.4} />
                      <span>{collectionTag}</span>
                    </span>
                  )}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="am-edit-delete-btn"
                  aria-label={`${deleteActionLabel}「${place.name}」`}
                  title={`${deleteActionLabel}「${place.name}」`}
                  onClick={() => onRequestDeleteOne(place)}
                >
                  <span className="am-edit-minus-badge" aria-hidden="true">
                    <span className="am-edit-minus-bar" />
                  </span>
                </button>

                <div className="am-list-row static am-edit-row-main">
                  <CategoryBadge category={place.category} status={place.status} size={40} />
                  <span className="am-list-main">
                    <span className="am-list-title">{place.name}</span>
                    <span className="am-list-sub">{subtitle}</span>
                    {collectionTag && (
                      <span className="am-list-collection-tag">
                        <Check size={12} strokeWidth={2.4} />
                        <span>{collectionTag}</span>
                      </span>
                    )}
                  </span>
                </div>

                <button
                  type="button"
                  className="am-edit-drag-handle"
                  aria-label={`拖动调整「${place.name}」的排序`}
                  title="上下拖动调整排序（也支持键盘上下键）"
                  onPointerDown={(event) => {
                    if (!event.isPrimary || event.button !== 0) return;
                    event.preventDefault();
                    dragRef.current = {
                      index,
                      pointerId: event.pointerId,
                      placeId: place.id,
                    };
                    setDraggingId(place.id);
                    glassHaptics.pickup();
                    try {
                      listRef.current?.setPointerCapture(event.pointerId);
                    } catch {
                      // ignore capture failures
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                    const target = index + (event.key === 'ArrowUp' ? -1 : 1);
                    if (target >= 0 && target < places.length) {
                      event.preventDefault();
                      onReorder(index, target);
                    }
                  }}
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 20 20"
                    fill="none"
                    aria-hidden="true"
                  >
                    <line x1="3" y1="5.5" x2="17" y2="5.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    <line x1="3" y1="10" x2="17" y2="10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    <line x1="3" y1="14.5" x2="17" y2="14.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                </button>
              </>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}
