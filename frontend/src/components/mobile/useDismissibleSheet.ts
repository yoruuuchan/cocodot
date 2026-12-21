// SPDX-License-Identifier: AGPL-3.0-only
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type HTMLAttributes,
  type RefObject,
} from 'react';
import {
  animate,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionStyle,
  type MotionValue,
  type TransformTemplate,
} from 'motion/react';
import { glassHaptics } from '../../utils/glassHaptics';
import { applyRubberBand, GLASS_SPRING } from '../../utils/glassOptics';
import { notifyGlassMotion, settleGlassMotion } from '../liquid-glass/engine';

export const DISMISS_DISTANCE_THRESHOLD_PX = 96;
export const DISMISS_VELOCITY_THRESHOLD_PX_MS = 0.45;
const DRAG_SLOP_PX = 6;
const UPWARD_RUBBER_LIMIT_PX = 24;
const SCRIM_FADE_DISTANCE_PX = 320;
const INTERACTIVE_HEADER_SELECTOR =
  'button:not([data-sheet-grabber]), a, input, textarea, select, [role="button"]:not([data-sheet-grabber]), [role="switch"], [role="radio"], [role="tab"]';
const SCROLL_INPUT_SELECTOR = 'input, textarea, select, [contenteditable="true"], [data-no-sheet-drag]';

export interface DismissThresholdOptions {
  thresholdPx?: number;
  velocityThreshold?: number;
}

/**
 * Pure threshold evaluator for pull-to-dismiss sheets.
 * Dismisses when downward displacement passes `thresholdPx` (default 96px)
 * or when a downward flick exceeds `velocityThreshold` (default 0.45 px/ms).
 */
export function shouldDismissSheet(
  offsetY: number,
  velocityY: number,
  options: DismissThresholdOptions = {},
): boolean {
  const thresholdPx = options.thresholdPx ?? DISMISS_DISTANCE_THRESHOLD_PX;
  const velocityThreshold = options.velocityThreshold ?? DISMISS_VELOCITY_THRESHOLD_PX_MS;
  if (offsetY <= 0) return false;
  if (offsetY >= thresholdPx) return true;
  return offsetY > 12 && velocityY > velocityThreshold;
}

/**
 * Maps raw pointer deltaY to rendered sheet Y offset:
 * - Downward (>= 0): 1:1 follow
 * - Upward (< 0): subtle asymptotic rubber-band resistance (clamped to 0 when reduced-motion is on)
 */
export function computeSheetDragOffset(deltaY: number, reduceMotion: boolean): number {
  if (deltaY >= 0) return deltaY;
  if (reduceMotion) return 0;
  return applyRubberBand(deltaY, UPWARD_RUBBER_LIMIT_PX);
}

/**
 * Computes scrim alpha multiplier [0, 1] as the sheet is dragged downward.
 */
export function computeScrimFadeAlpha(offsetY: number): number {
  if (offsetY <= 0) return 1;
  return Math.max(0, Math.min(1, 1 - offsetY / SCRIM_FADE_DISTANCE_PX));
}

function hasScrolledNestedAncestor(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  let node: HTMLElement | null = target;
  while (node && node !== boundary) {
    if (node.scrollHeight > node.clientHeight + 1 && node.scrollTop > 1) {
      const style = window.getComputedStyle(node);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll' || style.overflowY === 'overlay') {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

export interface UseDismissibleSheetOptions {
  enabled: boolean;
  onClose: () => void;
  scrollRef?: RefObject<HTMLElement | null>;
  thresholdPx?: number;
  velocityThreshold?: number;
}

interface ActiveDrag {
  id: number;
  source: 'grabber' | 'header' | 'scroll';
  startX: number;
  startY: number;
  lastY: number;
  lastTime: number;
  velocityY: number;
  moved: boolean;
  captureEl: HTMLElement | null;
}

export interface UseDismissibleSheetResult {
  y: MotionValue<number>;
  backdropOpacity: MotionValue<number>;
  scrimStyle: MotionStyle | undefined;
  sheetStyle: MotionStyle | undefined;
  sheetTransformTemplate: TransformTemplate;
  grabberProps: ComponentProps<'button'>;
  headerProps: HTMLAttributes<HTMLElement>;
}

/**
 * SSR-safe hook to check mobile breakpoint (`<= 859px`) for components that do not receive an `isMobile` prop.
 */
export function useIsMobileViewport(maxWidthPx = 859): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(`(max-width: ${maxWidthPx}px)`).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(`(max-width: ${maxWidthPx}px)`);
    const update = () => setIsMobile(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, [maxWidthPx]);

  return isMobile;
}

export function useDismissibleSheet({
  enabled,
  onClose,
  scrollRef,
  thresholdPx = DISMISS_DISTANCE_THRESHOLD_PX,
  velocityThreshold = DISMISS_VELOCITY_THRESHOLD_PX_MS,
}: UseDismissibleSheetOptions): UseDismissibleSheetResult {
  const reduceMotion = Boolean(useReducedMotion());
  const y = useMotionValue(0);
  const backdropOpacity = useTransform(y, computeScrimFadeAlpha);

  const dragRef = useRef<ActiveDrag | null>(null);
  const dismissingRef = useRef(false);
  const skipGrabberClickRef = useRef(false);
  const activeAnimRef = useRef<{ stop: () => void } | null>(null);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;

  const stopActiveAnim = useCallback(() => {
    activeAnimRef.current?.stop();
    activeAnimRef.current = null;
  }, []);

  useEffect(() => {
    if (!enabled) {
      stopActiveAnim();
      dragRef.current = null;
      dismissingRef.current = false;
      y.jump(0);
    }
    return () => {
      stopActiveAnim();
      dragRef.current = null;
      if (enabled) settleGlassMotion();
    };
  }, [enabled, stopActiveAnim, y]);

  const beginDrag = useCallback(
    (
      id: number,
      source: ActiveDrag['source'],
      x: number,
      clientY: number,
      captureEl: HTMLElement | null,
    ) => {
      if (!enabledRef.current || dismissingRef.current || dragRef.current) return false;
      stopActiveAnim();
      dragRef.current = {
        id,
        source,
        startX: x,
        startY: clientY,
        lastY: clientY,
        lastTime: performance.now(),
        velocityY: 0,
        moved: false,
        captureEl,
      };
      return true;
    },
    [stopActiveAnim],
  );

  const updateDrag = useCallback(
    (id: number, clientX: number, clientY: number): boolean => {
      const drag = dragRef.current;
      if (!drag || drag.id !== id) return false;
      const dx = Math.abs(clientX - drag.startX);
      const dy = clientY - drag.startY;

      if (!drag.moved) {
        if (Math.max(Math.abs(dy), dx) <= DRAG_SLOP_PX) return false;
        // For header drags, require predominantly vertical motion so horizontal gestures aren't hijacked.
        if (drag.source === 'header' && dx > Math.abs(dy)) {
          dragRef.current = null;
          return false;
        }
        drag.moved = true;
        if (drag.captureEl) {
          try {
            drag.captureEl.setPointerCapture(id);
          } catch {
            // Pointer capture may fail if pointer already lifted.
          }
        }
        notifyGlassMotion({ degradeCanvas: true });
      }

      const now = performance.now();
      const dt = Math.max(1, now - drag.lastTime);
      const instantV = dt < 120 ? (clientY - drag.lastY) / dt : 0;
      drag.velocityY = drag.velocityY * 0.45 + instantV * 0.55;
      drag.lastY = clientY;
      drag.lastTime = now;

      const offset = computeSheetDragOffset(dy, reduceMotionRef.current);
      y.set(offset);
      notifyGlassMotion({ degradeCanvas: true });
      return true;
    },
    [y],
  );

  const finishDrag = useCallback(
    (id: number, cancelled: boolean): boolean => {
      const drag = dragRef.current;
      if (!drag || drag.id !== id) return false;
      dragRef.current = null;

      const moved = drag.moved;
      if (!moved) return false;

      const currentY = y.get();
      const velocity =
        !cancelled && performance.now() - drag.lastTime < 100 ? drag.velocityY : 0;

      if (!cancelled && shouldDismissSheet(currentY, velocity, { thresholdPx, velocityThreshold })) {
        dismissingRef.current = true;
        glassHaptics.snap();
        if (reduceMotionRef.current) {
          settleGlassMotion();
          onCloseRef.current();
          return true;
        }
        const exitTarget = Math.max(
          460,
          typeof window !== 'undefined' ? window.innerHeight : 760,
        );
        const velocityPxPerSec = Math.max(320, Math.min(2200, velocity * 1000));
        activeAnimRef.current = animate(y, exitTarget, {
          type: 'spring',
          stiffness: 340,
          damping: 34,
          mass: 0.85,
          velocity: velocityPxPerSec,
          restDelta: 2,
          restSpeed: 20,
          onComplete: () => {
            activeAnimRef.current = null;
            settleGlassMotion();
            onCloseRef.current();
          },
        });
        return true;
      }

      if (reduceMotionRef.current) {
        y.jump(0);
        settleGlassMotion();
        return true;
      }

      activeAnimRef.current = animate(y, 0, {
        ...GLASS_SPRING,
        velocity: Math.max(-1400, Math.min(1400, velocity * 1000)),
        restDelta: 0.5,
        restSpeed: 8,
        onComplete: () => {
          activeAnimRef.current = null;
          settleGlassMotion();
        },
      });
      return true;
    },
    [thresholdPx, velocityThreshold, y],
  );

  // Scroll-to-dismiss handoff when inner scroll container is at scrollTop <= 1.
  useEffect(() => {
    const scrollEl = scrollRef?.current;
    if (!enabled || !scrollEl) return;

    let pending: { id: number; x: number; y: number } | null = null;
    let activeId: number | null = null;

    const onTouchStart = (event: TouchEvent) => {
      pending = null;
      if (
        event.touches.length !== 1 ||
        scrollEl.scrollTop > 1 ||
        dragRef.current ||
        dismissingRef.current
      ) {
        return;
      }
      if (event.target instanceof Element && event.target.closest(SCROLL_INPUT_SELECTOR)) {
        return;
      }
      if (hasScrolledNestedAncestor(event.target, scrollEl)) {
        return;
      }
      const touch = event.touches[0];
      pending = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
    };

    const onTouchMove = (event: TouchEvent) => {
      if (activeId !== null) {
        if (event.touches.length !== 1) {
          finishDrag(activeId, true);
          activeId = null;
          return;
        }
        const touch = event.touches[0];
        if (event.cancelable) event.preventDefault();
        updateDrag(activeId, touch.clientX, touch.clientY);
        return;
      }
      if (!pending || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = Math.abs(touch.clientX - pending.x);
      const dy = touch.clientY - pending.y;
      if (Math.max(Math.abs(dy), dx) <= DRAG_SLOP_PX) return;

      if (dy > dx && dy > 0 && scrollEl.scrollTop <= 1 && !hasScrolledNestedAncestor(event.target, scrollEl)) {
        if (event.cancelable) event.preventDefault();
        const id = pending.id;
        if (beginDrag(id, 'scroll', pending.x, pending.y, null)) {
          activeId = id;
          updateDrag(id, touch.clientX, touch.clientY);
        }
      }
      pending = null;
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (activeId !== null) {
        finishDrag(activeId, event.type === 'touchcancel');
        activeId = null;
      }
      pending = null;
    };

    scrollEl.addEventListener('touchstart', onTouchStart, { passive: true });
    scrollEl.addEventListener('touchmove', onTouchMove, { passive: false });
    scrollEl.addEventListener('touchend', onTouchEnd);
    scrollEl.addEventListener('touchcancel', onTouchEnd);
    return () => {
      scrollEl.removeEventListener('touchstart', onTouchStart);
      scrollEl.removeEventListener('touchmove', onTouchMove);
      scrollEl.removeEventListener('touchend', onTouchEnd);
      scrollEl.removeEventListener('touchcancel', onTouchEnd);
      if (activeId !== null) finishDrag(activeId, true);
    };
  }, [enabled, scrollRef, beginDrag, updateDrag, finishDrag]);

  const grabberProps: ComponentProps<'button'> = {
    type: 'button',
    'data-sheet-grabber': '',
    onPointerDown: (event) => {
      if (!enabled || !event.isPrimary || event.button !== 0 || dragRef.current) return;
      skipGrabberClickRef.current = false;
      if (beginDrag(event.pointerId, 'grabber', event.clientX, event.clientY, event.currentTarget)) {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore synthetic pointer events without active pointer id.
        }
      }
    },
    onPointerMove: (event) => {
      updateDrag(event.pointerId, event.clientX, event.clientY);
    },
    onPointerUp: (event) => {
      skipGrabberClickRef.current = finishDrag(event.pointerId, false);
    },
    onPointerCancel: (event) => {
      finishDrag(event.pointerId, true);
    },
    onLostPointerCapture: (event) => {
      finishDrag(event.pointerId, true);
    },
    onClick: (event) => {
      if (event.detail > 0 && skipGrabberClickRef.current) {
        skipGrabberClickRef.current = false;
        return;
      }
      onCloseRef.current();
    },
  } as ComponentProps<'button'>;

  const headerProps: HTMLAttributes<HTMLElement> = enabled
    ? {
        onPointerDown: (event) => {
          if (!event.isPrimary || event.button !== 0 || dragRef.current) return;
          if (
            event.target instanceof Element &&
            event.target.closest(INTERACTIVE_HEADER_SELECTOR)
          ) {
            return;
          }
          beginDrag(event.pointerId, 'header', event.clientX, event.clientY, event.currentTarget);
        },
        onPointerMove: (event) => {
          updateDrag(event.pointerId, event.clientX, event.clientY);
        },
        onPointerUp: (event) => {
          finishDrag(event.pointerId, false);
        },
        onPointerCancel: (event) => {
          finishDrag(event.pointerId, true);
        },
        onLostPointerCapture: (event) => {
          finishDrag(event.pointerId, true);
        },
      }
    : {};

  const sheetTransformTemplate: TransformTemplate = useCallback(
    (_latest, generated) => {
      if (!generated || generated === 'none') return 'translate3d(0, 0px, 0)';
      const yMatch = generated.match(/^translateY\(([^)]+)\)$/);
      if (yMatch) return `translate3d(0, ${yMatch[1]}, 0)`;
      return generated.includes('translate3d') || generated.includes('translateZ')
        ? generated
        : `${generated} translateZ(0)`;
    },
    [],
  );

  const scrimStyle: MotionStyle | undefined = enabled
    ? ({ '--v14-scrim-alpha': backdropOpacity } as CSSProperties & Record<string, unknown>)
    : undefined;

  const sheetStyle: MotionStyle | undefined = enabled ? { y } : undefined;

  return {
    y,
    backdropOpacity,
    scrimStyle,
    sheetStyle,
    sheetTransformTemplate,
    grabberProps,
    headerProps,
  };
}
