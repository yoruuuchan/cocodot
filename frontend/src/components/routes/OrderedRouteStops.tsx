// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useMotionValue } from 'motion/react';
import { AlertTriangle, GripVertical, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import type { PlaceSummary, RouteLocation } from '../../api/types';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { GlassMenu } from '../glass/GlassMenu';

interface Props {
  places: RouteLocation[];
  placeMetaById?: Map<string, PlaceSummary>;
  endAtLastStop: boolean;
  disabled?: boolean;
  onMove: (from: number, to: number) => void;
  onReplace: (index: number) => void;
  onRemove: (index: number) => void;
  onFocusCoordinate?: (lng: number, lat: number) => void;
}

const HOLD_TIME = 340;
const HOLD_SLOP = 8;
const SCROLL_EDGE = 44;

interface StopPress {
  source: 'pointer' | 'touch';
  id: number;
  row: HTMLLIElement;
  scroll: HTMLElement | null;
  from: number;
  to: number;
  startX: number;
  startY: number;
  clientY: number;
  grabY: number;
  timer: number | null;
  frame: number;
}

function findStopRow(target: EventTarget) {
  if (!(target instanceof Element) || target.closest('.am-more-wrap')) return null;
  return target.closest<HTMLLIElement>('[data-route-index]');
}

export function OrderedRouteStops({
  places,
  placeMetaById,
  endAtLastStop,
  disabled = false,
  onMove,
  onReplace,
  onRemove,
  onFocusCoordinate,
}: Props) {
  const list = useRef<HTMLOListElement>(null);
  const press = useRef<StopPress | null>(null);
  const suppressClick = useRef(false);
  const dragY = useMotionValue(0);
  const [preview, setPreview] = useState<{ from: number; to: number } | null>(null);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const canReorder = !disabled && places.length > 1;

  const clearPress = useCallback(() => {
    const held = press.current;
    if (!held) return null;
    press.current = null;
    if (held.timer !== null) window.clearTimeout(held.timer);
    cancelAnimationFrame(held.frame);
    if (held.source === 'pointer' && list.current?.hasPointerCapture(held.id)) {
      list.current.releasePointerCapture(held.id);
    }
    return held;
  }, []);

  const cancelDrag = useCallback(() => {
    clearPress();
    setPreview(null);
  }, [clearPress]);

  const movePress = useCallback((held: StopPress, x: number, y: number) => {
    if (held.timer !== null && Math.hypot(x - held.startX, y - held.startY) > HOLD_SLOP) {
      clearPress();
      return;
    }
    held.clientY = y;
  }, [clearPress]);

  useEffect(() => {
    const stops = list.current;
    if (!stops) return;
    // Block native scrolling only after a stationary hold has picked up a row.
    const onTouchMove = (event: TouchEvent) => {
      const held = press.current;
      if (held?.source !== 'touch') return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch.identifier !== held.id || !event.cancelable) {
        cancelDrag();
        return;
      }
      if (held.timer === null) event.preventDefault();
      movePress(held, touch.clientX, touch.clientY);
    };
    stops.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('blur', cancelDrag);
    return () => {
      stops.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('blur', cancelDrag);
      clearPress();
    };
  }, [cancelDrag, clearPress, movePress]);

  useEffect(() => {
    if (!openMenuKey) return;
    const onDocPointer = (e: PointerEvent) => {
      if (e.target instanceof Element && !e.target.closest('.am-more-wrap')) {
        setOpenMenuKey(null);
      }
    };
    document.addEventListener('pointerdown', onDocPointer);
    return () => document.removeEventListener('pointerdown', onDocPointer);
  }, [openMenuKey]);

  const followFinger = useCallback((held: StopPress, stops: HTMLOListElement) => {
    const top = held.clientY - stops.getBoundingClientRect().top - held.grabY;
    dragY.set(top - held.row.offsetTop);
    return top + held.row.offsetHeight / 2;
  }, [dragY]);

  useLayoutEffect(() => {
    const held = press.current;
    if (preview && held && list.current) followFinger(held, list.current);
  }, [followFinger, preview]);

  const startPress = (target: EventTarget, source: StopPress['source'], id: number, x: number, y: number) => {
    if (!canReorder || press.current) return;
    const stops = list.current;
    const row = findStopRow(target);
    if (!stops || !row) return;

    const index = Number(row.dataset.routeIndex);
    const tick = () => {
      if (held.scroll) {
        const bounds = held.scroll.getBoundingClientRect();
        const above = held.clientY - (bounds.top + SCROLL_EDGE);
        const below = held.clientY - (bounds.bottom - SCROLL_EDGE);
        const step = above < 0 ? Math.max(-12, above * 0.25) : Math.min(12, Math.max(0, below * 0.25));
        held.scroll.scrollTop += step;
      }

      const center = followFinger(held, stops);
      let next = 0;
      for (const sibling of stops.children) {
        if (sibling === row || !(sibling instanceof HTMLElement)) continue;
        if (center < sibling.offsetTop + sibling.offsetHeight / 2) break;
        next += 1;
      }
      if (next !== held.to) {
        held.to = next;
        setPreview({ from: held.from, to: next });
        glassHaptics.selection({ frequent: true });
      }
      held.frame = requestAnimationFrame(tick);
    };

    const held: StopPress = {
      source,
      id,
      row,
      scroll: stops.closest<HTMLElement>('.am-route-scroll, .am-route-desktop-scroll'),
      from: index,
      to: index,
      startX: x,
      startY: y,
      clientY: y,
      grabY: y - row.getBoundingClientRect().top,
      frame: 0,
      timer: window.setTimeout(() => {
        held.timer = null;
        if (source === 'pointer') {
          try {
            stops.setPointerCapture(id);
          } catch {
            cancelDrag();
            return;
          }
        }
        suppressClick.current = true;
        setOpenMenuKey(null);
        setPreview({ from: index, to: index });
        glassHaptics.pickup();
        held.frame = requestAnimationFrame(tick);
      }, HOLD_TIME),
    };
    press.current = held;
  };

  const drop = () => {
    const held = clearPress();
    setPreview(null);
    if (held && held.timer === null) {
      glassHaptics.drop();
      if (held.to !== held.from) onMove(held.from, held.to);
    }
  };

  const rows = places.map((place, index) => ({ place, originalIndex: index }));
  if (preview && preview.from !== preview.to) {
    const [moving] = rows.splice(preview.from, 1);
    rows.splice(preview.to, 0, moving);
  }
  const lastStop = endAtLastStop ? rows.filter(({ place }) => place.amapCoordinate).at(-1) : null;

  return (
    <ol
      className={`am-route-stops-list ${preview ? 'is-dragging' : ''}`}
      aria-label="途经地点"
      ref={list}
      onTouchStart={(event) => {
        suppressClick.current = false;
        if (event.touches.length !== 1) {
          cancelDrag();
          return;
        }
        const touch = event.touches[0];
        startPress(event.target, 'touch', touch.identifier, touch.clientX, touch.clientY);
      }}
      onTouchEnd={(event) => {
        const held = press.current;
        if (held?.source !== 'touch') return;
        const ended = Array.from(event.changedTouches).some((t) => t.identifier === held.id);
        if (ended) drop();
      }}
      onTouchCancel={cancelDrag}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.pointerType === 'touch' || event.button !== 0) return;
        suppressClick.current = false;
        startPress(event.target, 'pointer', event.pointerId, event.clientX, event.clientY);
      }}
      onPointerMove={(event) => {
        const held = press.current;
        if (held?.source === 'pointer' && held.id === event.pointerId) {
          movePress(held, event.clientX, event.clientY);
        }
      }}
      onPointerLeave={() => {
        if (press.current?.source === 'pointer' && press.current.timer !== null) clearPress();
      }}
      onPointerUp={(event) => {
        if (press.current?.source === 'pointer' && press.current.id === event.pointerId) drop();
      }}
      onPointerCancel={(event) => {
        if (press.current?.source === 'pointer' && press.current.id === event.pointerId) cancelDrag();
      }}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget && press.current?.source === 'pointer') cancelDrag();
      }}
      onContextMenu={(event) => {
        if (press.current?.source === 'touch') event.preventDefault();
      }}
      onClickCapture={(event) => {
        if (suppressClick.current && event.detail > 0) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDown={(event) => {
        if (!canReorder || preview || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        const row = findStopRow(event.target);
        if (!row) return;
        const index = Number(row.dataset.routeIndex);
        const next = index + (event.key === 'ArrowUp' ? -1 : 1);
        if (next >= 0 && next < places.length) {
          event.preventDefault();
          onMove(index, next);
        }
      }}
    >
      {rows.map(({ place, originalIndex }, index) => {
        const coordinate = place.amapCoordinate;
        const deleted = !coordinate;
        const isDragging = preview?.from === originalIndex;
        const placeId = place.endpoint.kind === 'place' ? place.endpoint.placeId : null;
        const meta = placeId ? placeMetaById?.get(placeId) : undefined;
        const subtitle = deleted
          ? '已删除 · 算路时自动跳过'
          : [meta?.category, meta?.address].filter(Boolean).join(' · ') || '途经地点';
        const rowKey = placeId ?? `${place.name}-${originalIndex}`;
        const menuOpen = openMenuKey === rowKey;
        const title = (
          <span className="am-route-stop-title">
            <span className="am-route-row-title">{place.name}</span>
            {originalIndex === lastStop?.originalIndex && <span className="am-route-end-tag">终点</span>}
          </span>
        );

        return (
          <motion.li
            layout={isDragging ? false : 'position'}
            style={isDragging ? { y: dragY } : undefined}
            animate={isDragging ? { scale: 1.02 } : { scale: 1, y: 0 }}
            transition={{ layout: GLASS_SPRING, scale: GLASS_SPRING, y: GLASS_SPRING }}
            className={`am-route-stop-row ${isDragging ? 'dragging' : ''} ${deleted ? 'deleted' : ''}`}
            data-route-index={index}
            key={rowKey}
          >
            <span className={`am-route-node-dot step ya-mono ${deleted ? 'deleted' : ''}`}>
              {index + 1}
            </span>

            {coordinate && onFocusCoordinate ? (
              <button
                type="button"
                className="am-route-stop-main"
                onClick={() => {
                  setOpenMenuKey(null);
                  onFocusCoordinate(coordinate.lng, coordinate.lat);
                }}
                title="在地图查看该站位置"
                aria-keyshortcuts={canReorder ? 'ArrowUp ArrowDown' : undefined}
              >
                {title}
                <span className="am-route-row-sub">{subtitle}</span>
              </button>
            ) : (
              <div
                className="am-route-stop-main static"
                tabIndex={canReorder ? 0 : undefined}
                aria-keyshortcuts={canReorder ? 'ArrowUp ArrowDown' : undefined}
              >
                {title}
                <span className={`am-route-row-sub ${deleted ? 'warn' : ''}`}>
                  {deleted && <AlertTriangle size={12} strokeWidth={2} />}
                  <span>{subtitle}</span>
                </span>
              </div>
            )}

            {canReorder && (
              <GripVertical
                size={15}
                strokeWidth={1.9}
                className="am-muted-chevron"
                style={{ opacity: 0.5, flexShrink: 0 }}
                aria-hidden="true"
              />
            )}

            <div className="am-more-wrap">
              <button
                type="button"
                className="am-row-more-btn"
                aria-label={`更多操作：${place.name}`}
                aria-expanded={menuOpen}
                onClick={(event) => {
                  event.stopPropagation();
                  setOpenMenuKey(menuOpen ? null : rowKey);
                }}
              >
                <MoreHorizontal size={19} strokeWidth={2.2} />
              </button>
              <GlassMenu open={menuOpen} className="am-popover-menu">
                <button
                  type="button"
                  className="am-popover-item"
                  onClick={() => {
                    setOpenMenuKey(null);
                    onReplace(index);
                  }}
                >
                  <Pencil size={15} strokeWidth={2} />
                  <span>替换地点</span>
                </button>
                <button
                  type="button"
                  className="am-popover-item danger"
                  onClick={() => {
                    setOpenMenuKey(null);
                    onRemove(index);
                  }}
                >
                  <Trash2 size={15} strokeWidth={2} />
                  <span>移出路线</span>
                </button>
              </GlassMenu>
            </div>
          </motion.li>
        );
      })}
    </ol>
  );
}
