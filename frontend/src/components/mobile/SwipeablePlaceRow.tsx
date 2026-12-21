// SPDX-License-Identifier: AGPL-3.0-only
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useReducedMotion } from 'motion/react';
import { glassHaptics } from '../../utils/glassHaptics';
import { applyRubberBand } from '../../utils/glassOptics';

export type SwipeActionTone = 'orange' | 'blue' | 'red';

export interface SwipePlaceAction {
  id: string;
  label: string;
  ariaLabel?: string;
  tone: SwipeActionTone;
  icon: ReactNode;
  onAction: () => void;
}

export type SwipeGestureLock = 'pending' | 'horizontal' | 'vertical';

export const SWIPE_LOCK_THRESHOLD_PX = 10;
export const SWIPE_VERTICAL_ABORT_PX = 8;
export const SWIPE_HORIZONTAL_RATIO = 1.35;
export const SWIPE_OPEN_THRESHOLD_RATIO = 0.42;
export const SWIPE_FLICK_VELOCITY = 0.35;
export const SWIPE_ACTION_TILE_WIDTH = 64;
export const SWIPE_ACTION_GAP = 6;
export const SWIPE_TRAY_PADDING_RIGHT = 8;
export const SWIPE_TRAY_PADDING_LEFT = 6;

/**
 * Computes total horizontal reveal width for the trailing iOS rounded action tray.
 */
export function computeSwipeTrayWidth(actionCount: number): number {
  if (actionCount <= 0) return 0;
  return (
    actionCount * SWIPE_ACTION_TILE_WIDTH +
    Math.max(0, actionCount - 1) * SWIPE_ACTION_GAP +
    SWIPE_TRAY_PADDING_LEFT +
    SWIPE_TRAY_PADDING_RIGHT
  );
}

/**
 * Strictly separates horizontal left-swipe from vertical scroll and sheet drags.
 * When closed, right-swipes are ignored so OS edge-back gestures stay untouched.
 */
export function classifySwipeGesture(
  dx: number,
  dy: number,
  wasOpen: boolean,
): SwipeGestureLock {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (absY >= SWIPE_VERTICAL_ABORT_PX && absY >= absX) {
    return 'vertical';
  }

  if (absX >= SWIPE_LOCK_THRESHOLD_PX) {
    if (!wasOpen && dx > 0) {
      return 'vertical';
    }
    const ratio = wasOpen ? 1.2 : SWIPE_HORIZONTAL_RATIO;
    if (absX > absY * ratio) {
      return 'horizontal';
    }
    if (absY >= SWIPE_VERTICAL_ABORT_PX) {
      return 'vertical';
    }
  }

  return 'pending';
}

/**
 * Applies soft rubber-band damping past full reveal and gently clamps right-overshoot.
 */
export function computeSwipeOffset(rawOffset: number, maxRevealWidth: number): number {
  if (maxRevealWidth <= 0) return 0;
  if (rawOffset > 0) {
    return Math.min(10, applyRubberBand(rawOffset, 12));
  }
  if (rawOffset < -maxRevealWidth) {
    return -maxRevealWidth + applyRubberBand(rawOffset + maxRevealWidth, 28);
  }
  return rawOffset;
}

/**
 * Determines whether releasing at `offset` with horizontal velocity `velocityX` (px/ms)
 * should snap open or closed.
 */
export function shouldOpenSwipe(
  offset: number,
  velocityX: number,
  maxRevealWidth: number,
): boolean {
  if (maxRevealWidth <= 0) return false;
  if (velocityX <= -SWIPE_FLICK_VELOCITY) return true;
  if (velocityX >= SWIPE_FLICK_VELOCITY) return false;
  return -offset >= maxRevealWidth * SWIPE_OPEN_THRESHOLD_RATIO;
}

/**
 * Returns true when drag crosses the open reveal threshold in either direction.
 */
export function didCrossSwipeThreshold(
  prevOffset: number,
  nextOffset: number,
  maxRevealWidth: number,
): boolean {
  if (maxRevealWidth <= 0) return false;
  const threshold = -maxRevealWidth * SWIPE_OPEN_THRESHOLD_RATIO;
  return (prevOffset > threshold && nextOffset <= threshold) ||
    (prevOffset <= threshold && nextOffset > threshold);
}

/**
 * Pure helper for list-wide mutual exclusion: opening row B automatically replaces row A.
 */
export function resolveMutualExclusionOpenId(
  currentOpenId: string | null,
  targetRowId: string,
  nextOpen: boolean,
): string | null {
  if (nextOpen) return targetRowId;
  return currentOpenId === targetRowId ? null : currentOpenId;
}

interface SwipeablePlaceRowProps {
  rowId: string;
  isOpen: boolean;
  onOpenChange: (rowId: string, open: boolean) => void;
  actions: SwipePlaceAction[];
  disabled?: boolean;
  className?: string;
  foregroundClassName?: string;
  children: ReactNode;
}

export function SwipeablePlaceRow({
  rowId,
  isOpen,
  onOpenChange,
  actions,
  disabled = false,
  className = '',
  foregroundClassName = 'am-list-row-wrap',
  children,
}: SwipeablePlaceRowProps) {
  const reduceMotion = useReducedMotion();
  const maxRevealWidth = computeSwipeTrayWidth(actions.length);
  const [dragging, setDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const [closingAnim, setClosingAnim] = useState(false);

  const rowRef = useRef<HTMLDivElement>(null);
  const foregroundRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const prevOpenRef = useRef(isOpen);

  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const maxRevealWidthRef = useRef(maxRevealWidth);
  maxRevealWidthRef.current = maxRevealWidth;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const rowIdRef = useRef(rowId);
  rowIdRef.current = rowId;

  const gestureRef = useRef<{
    id: number;
    kind: 'touch' | 'mouse';
    startX: number;
    startY: number;
    baseOffset: number;
    lastX: number;
    lastTime: number;
    lastOffset: number;
    velocityX: number;
    lock: SwipeGestureLock;
    wasOpen: boolean;
  } | null>(null);

  useEffect(() => {
    if (prevOpenRef.current && !isOpen) {
      if (!reduceMotion) {
        setClosingAnim(true);
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
        }
        closeTimerRef.current = window.setTimeout(() => {
          setClosingAnim(false);
          closeTimerRef.current = null;
        }, 260);
      }
    }
    prevOpenRef.current = isOpen;
  }, [isOpen, reduceMotion]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const currentOffset = dragOffset !== null ? dragOffset : isOpen ? -maxRevealWidth : 0;
  const isEngaged = dragging || isOpen || closingAnim;
  const revealProgress = maxRevealWidth > 0 ? Math.min(1, Math.max(0, -currentOffset / maxRevealWidth)) : 0;

  const commitFinish = useCallback((cancelled: boolean) => {
    const g = gestureRef.current;
    if (!g) return;
    gestureRef.current = null;

    if (g.lock !== 'horizontal') {
      return;
    }

    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 220);

    const width = maxRevealWidthRef.current;
    const vx = !cancelled && performance.now() - g.lastTime < 110 ? g.velocityX : 0;
    const nextOpen = cancelled ? g.wasOpen : shouldOpenSwipe(g.lastOffset, vx, width);
    setDragging(false);
    setDragOffset(null);
    if (nextOpen !== g.wasOpen) {
      if (!reduceMotionRef.current && !nextOpen) {
        setClosingAnim(true);
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
        }
        closeTimerRef.current = window.setTimeout(() => {
          setClosingAnim(false);
          closeTimerRef.current = null;
        }, 260);
      }
      onOpenChangeRef.current(rowIdRef.current, nextOpen);
    }
  }, []);

  // Native non-passive touch listeners so Android WebView never cancels horizontal swipe
  // inside `.am-sheet-scroll` once horizontal gesture lock engages.
  useEffect(() => {
    const el = foregroundRef.current;
    if (!el) return;

    const findTouch = (list: TouchList, id: number): Touch | null => {
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].identifier === id) return list[i];
      }
      return null;
    };

    const onTouchStart = (event: TouchEvent) => {
      if (disabledRef.current || maxRevealWidthRef.current <= 0 || event.touches.length !== 1) return;
      if (
        event.target instanceof Element &&
        event.target.closest('.am-more-wrap, .glass-menu, .v14-swipe-actions')
      ) {
        return;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
        setClosingAnim(false);
      }
      const touch = event.touches[0];
      const wasOpen = isOpenRef.current;
      const baseOffset = wasOpen ? -maxRevealWidthRef.current : 0;
      gestureRef.current = {
        id: touch.identifier,
        kind: 'touch',
        startX: touch.clientX,
        startY: touch.clientY,
        baseOffset,
        lastX: touch.clientX,
        lastTime: performance.now(),
        lastOffset: baseOffset,
        velocityX: 0,
        lock: 'pending',
        wasOpen,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const g = gestureRef.current;
      if (!g || g.kind !== 'touch' || g.lock === 'vertical') return;
      const touch = findTouch(event.touches, g.id);
      if (!touch) return;

      const dx = touch.clientX - g.startX;
      const dy = touch.clientY - g.startY;
      if (g.lock === 'pending') {
        const nextLock = classifySwipeGesture(dx, dy, g.wasOpen);
        g.lock = nextLock;
        if (nextLock !== 'horizontal') return;
        setDragging(true);
      }

      if (event.cancelable) event.preventDefault();

      const now = performance.now();
      const dt = Math.max(1, now - g.lastTime);
      const instantVx = dt < 120 ? (touch.clientX - g.lastX) / dt : 0;
      g.velocityX = g.velocityX * 0.45 + instantVx * 0.55;
      g.lastX = touch.clientX;
      g.lastTime = now;

      const width = maxRevealWidthRef.current;
      const nextOffset = computeSwipeOffset(g.baseOffset + dx, width);
      if (didCrossSwipeThreshold(g.lastOffset, nextOffset, width)) {
        glassHaptics.selection();
      }
      g.lastOffset = nextOffset;
      setDragOffset(nextOffset);
    };

    const onTouchEnd = (event: TouchEvent) => {
      const g = gestureRef.current;
      if (!g || g.kind !== 'touch') return;
      if (findTouch(event.touches, g.id)) return;
      commitFinish(event.type === 'touchcancel');
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [commitFinish]);

  const handlePointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'mouse') return;
      if (disabled || maxRevealWidth <= 0 || !e.isPrimary || e.button !== 0) return;
      if (
        e.target instanceof Element &&
        e.target.closest('.am-more-wrap, .glass-menu, .v14-swipe-actions')
      ) {
        return;
      }

      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
        setClosingAnim(false);
      }

      const baseOffset = isOpen ? -maxRevealWidth : 0;
      gestureRef.current = {
        id: e.pointerId,
        kind: 'mouse',
        startX: e.clientX,
        startY: e.clientY,
        baseOffset,
        lastX: e.clientX,
        lastTime: performance.now(),
        lastOffset: baseOffset,
        velocityX: 0,
        lock: 'pending',
        wasOpen: isOpen,
      };
    },
    [disabled, isOpen, maxRevealWidth],
  );

  const handlePointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      if (!g || g.kind !== 'mouse' || g.id !== e.pointerId || g.lock === 'vertical') return;

      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;

      if (g.lock === 'pending') {
        const nextLock = classifySwipeGesture(dx, dy, g.wasOpen);
        g.lock = nextLock;
        if (nextLock !== 'horizontal') return;
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore environments where pointer capture is unavailable.
        }
      }

      const now = performance.now();
      const dt = Math.max(1, now - g.lastTime);
      const instantVx = dt < 100 ? (e.clientX - g.lastX) / dt : 0;
      g.velocityX = g.velocityX * 0.45 + instantVx * 0.55;
      g.lastX = e.clientX;
      g.lastTime = now;

      const nextOffset = computeSwipeOffset(g.baseOffset + dx, maxRevealWidth);
      if (didCrossSwipeThreshold(g.lastOffset, nextOffset, maxRevealWidth)) {
        glassHaptics.selection();
      }
      g.lastOffset = nextOffset;
      setDragOffset(nextOffset);
    },
    [maxRevealWidth],
  );

  const finishMouseGesture = useCallback(
    (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const g = gestureRef.current;
      if (!g || g.kind !== 'mouse' || g.id !== e.pointerId) return;
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore release failures.
        }
      }
      commitFinish(cancelled);
    },
    [commitFinish],
  );

  const handleClickCapture = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (e.target instanceof Element && e.target.closest('.v14-swipe-actions')) {
        return;
      }
      if (suppressClickRef.current) {
        e.preventDefault();
        e.stopPropagation();
        suppressClickRef.current = false;
        return;
      }
      if (isOpen) {
        if (e.target instanceof Element && e.target.closest('.am-more-wrap')) {
          onOpenChange(rowId, false);
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        onOpenChange(rowId, false);
      }
    },
    [isOpen, onOpenChange, rowId],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Escape' && isOpen) {
        e.stopPropagation();
        onOpenChange(rowId, false);
      }
    },
    [isOpen, onOpenChange, rowId],
  );

  const foregroundStyle: CSSProperties | undefined =
    currentOffset !== 0
      ? { transform: `translate3d(${currentOffset}px, 0, 0)` }
      : undefined;

  const trayStyle: CSSProperties = {
    '--v14-swipe-progress': revealProgress,
    width: `${maxRevealWidth}px`,
  } as CSSProperties;

  return (
    <div
      ref={rowRef}
      className={`v14-swipe-row${isOpen ? ' is-open' : ''}${dragging ? ' is-dragging' : ''}${isEngaged ? ' is-engaged' : ''}${className ? ` ${className}` : ''}`}
      data-swipe-row-id={rowId}
      data-swipe-open={isOpen ? 'true' : 'false'}
      onKeyDown={handleKeyDown}
    >
      <div
        className="v14-swipe-actions"
        style={trayStyle}
        aria-hidden={!isOpen}
      >
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            className={`v14-swipe-action-btn tone-${action.tone}`}
            tabIndex={isOpen ? 0 : -1}
            aria-label={action.ariaLabel ?? action.label}
            onClick={(e) => {
              e.stopPropagation();
              onOpenChange(rowId, false);
              action.onAction();
            }}
          >
            <span className="v14-swipe-action-ico" aria-hidden="true">
              {action.icon}
            </span>
            <span className="v14-swipe-action-label">{action.label}</span>
          </button>
        ))}
      </div>

      <div
        ref={foregroundRef}
        className={`${foregroundClassName} v14-swipe-foreground`}
        style={foregroundStyle}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishMouseGesture(e, false)}
        onPointerCancel={(e) => finishMouseGesture(e, true)}
        onLostPointerCapture={(e) => finishMouseGesture(e, true)}
        onClickCapture={handleClickCapture}
      >
        {children}
      </div>
    </div>
  );
}
