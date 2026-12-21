// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { animate, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform } from 'motion/react';
import { glassHaptics } from '../../utils/glassHaptics';
import { applyRubberBand, GLASS_SPRING } from '../../utils/glassOptics';
import { notifyGlassMotion, settleGlassMotion } from '../liquid-glass/engine';

export type MobileSnap = 'collapsed' | 'half' | 'expanded';

const COLLAPSED_HEIGHT = 64;
const FLOATING_INSET = 24;
const OPEN_INSET = 8;
const COLLAPSED_LIFT = COLLAPSED_HEIGHT + FLOATING_INSET;
const DOCK_TRAVEL = 84 - (FLOATING_INSET - OPEN_INSET);
const OPAQUE_VIEWPORT_RATIO = 0.8;
const CONTROLS_FADE_FRACTION = 0.3;
const DRAG_SLOP = 4;

interface SheetDrag {
  id: number;
  startY: number;
  startLift: number;
  lastY: number;
  lastTime: number;
  velocityY: number;
  moved: boolean;
  halfZone: -1 | 0 | 1;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getMobileSnapHeights(viewportHeight: number): Record<MobileSnap, number> {
  const expanded = Math.round(viewportHeight * 0.92);
  // Keep three usable stops in short viewports, such as a phone in landscape.
  const half = Math.max(COLLAPSED_HEIGHT + 1, Math.min(
    Math.max(356, Math.round(viewportHeight * 0.52)),
    expanded - 48,
  ));
  return { collapsed: COLLAPSED_HEIGHT, half, expanded: Math.max(half + 48, expanded) };
}

function dockProgress(lift: number): number {
  return clamp((lift - COLLAPSED_LIFT) / DOCK_TRAVEL, 0, 1);
}

function heightAtLift(lift: number): number {
  return lift - OPEN_INSET - (FLOATING_INSET - OPEN_INSET) * (1 - dockProgress(lift));
}

export function resolveMobileSheetSnap(
  snap: MobileSnap,
  startHeight: number,
  endHeight: number,
  velocityY: number,
  heights: Record<MobileSnap, number>,
): MobileSnap {
  if (velocityY < -0.4) return endHeight > heights.half * 0.85 ? 'expanded' : 'half';
  if (velocityY > 0.36) return endHeight < heights.half * 1.15 ? 'collapsed' : 'half';
  if (snap === 'half' && startHeight - endHeight > 55) return 'collapsed';
  if (snap === 'collapsed' && endHeight - startHeight > 40) return 'half';

  const halfDistance = Math.abs(endHeight - heights.half);
  const expandedDistance = Math.abs(endHeight - heights.expanded);
  if (Math.abs(endHeight - heights.collapsed) <= Math.min(halfDistance, expandedDistance)) return 'collapsed';
  return expandedDistance <= halfDistance ? 'expanded' : 'half';
}

export function useMobileSnapSheet(enabled: boolean) {
  const [snap, setSnap] = useState<MobileSnap>('half');
  const [settledSnap, setSettledSnap] = useState<MobileSnap>('half');
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window === 'undefined' ? 844 : window.innerHeight,
  );
  const [dragging, setDragging] = useState(false);
  const [settling, setSettling] = useState(false);
  const reduceMotion = useReducedMotion();
  const wasEnabled = useRef(false);
  const dragRef = useRef<SheetDrag | null>(null);
  const skipGrabberClick = useRef(false);
  const releaseVelocity = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const resize = () => setViewportHeight(window.innerHeight);
    resize();
    window.addEventListener('resize', resize, { passive: true });
    return () => window.removeEventListener('resize', resize);
  }, [enabled]);

  const { half, expanded } = getMobileSnapHeights(viewportHeight);
  const heights = { collapsed: COLLAPSED_HEIGHT, half, expanded };
  const opaqueHeight = clamp(viewportHeight * OPAQUE_VIEWPORT_RATIO, COLLAPSED_HEIGHT + 1, expanded);
  const targetLift = snap === 'collapsed' ? COLLAPSED_LIFT : heights[snap] + OPEN_INSET;
  const liftPx = useMotionValue(targetLift);
  const dock = useTransform(liftPx, dockProgress);
  const heightPx = useTransform(liftPx, heightAtLift);
  const coverage = useTransform(heightPx, (height) =>
    clamp((height - COLLAPSED_HEIGHT) / (opaqueHeight - COLLAPSED_HEIGHT), 0, 1),
  );
  const mapControlsOpacity = useTransform(heightPx, (height) => {
    const fade = clamp((height - half) / ((expanded - half) * CONTROLS_FADE_FRACTION), 0, 1);
    return 1 - fade * fade * (3 - 2 * fade);
  });

  useLayoutEffect(() => {
    const entering = enabled && !wasEnabled.current;
    wasEnabled.current = enabled;
    if (!enabled) {
      dragRef.current = null;
      releaseVelocity.current = null;
      setDragging(false);
      setSettling(false);
      return;
    }
    if (dragging) return;
    const distance = targetLift - liftPx.get();
    const momentum = releaseVelocity.current ?? liftPx.getVelocity();
    releaseVelocity.current = null;
    if (entering || reduceMotion || (Math.abs(distance) < 0.25 && Math.abs(momentum) < 6)) {
      liftPx.jump(targetLift);
      setSettling(false);
      setSettledSnap(snap);
      settleGlassMotion();
      return;
    }
    setSettling(true);
    const velocityLimit = momentum * distance < 0 ? 310 : Math.min(1450, 140 + Math.abs(distance) * 12);
    const animation = animate(liftPx, targetLift, {
      ...GLASS_SPRING,
      velocity: clamp(momentum, -velocityLimit, velocityLimit),
      restDelta: 0.25,
      restSpeed: 6,
      onComplete: () => {
        setSettling(false);
        setSettledSnap(snap);
        settleGlassMotion();
      },
    });
    return () => animation.stop();
  }, [enabled, dragging, reduceMotion, snap, targetLift, liftPx]);

  useMotionValueEvent(liftPx, 'change', () => {
    if (enabled && (dragging || settling)) notifyGlassMotion({ degradeCanvas: true });
  });

  useEffect(() => {
    if (enabled) return () => { settleGlassMotion(); };
  }, [enabled]);

  const selectSnap = useCallback((nextSnap: MobileSnap) => {
    if (snap === nextSnap) return;
    glassHaptics.snap();
    setSnap(nextSnap);
  }, [snap]);

  const startDrag = useCallback((id: number, y: number) => {
    if (dragRef.current) return;
    liftPx.stop();
    const lift = liftPx.get();
    const height = heightAtLift(lift);
    dragRef.current = {
      id, startY: y, startLift: lift, lastY: y, lastTime: performance.now(), velocityY: 0,
      moved: false, halfZone: height <= half - 12 ? -1 : height >= half + 12 ? 1 : 0,
    };
    setDragging(true);
  }, [half, liftPx]);

  const moveDrag = useCallback((id: number, y: number) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== id) return;
    const dy = y - drag.startY;
    if (!drag.moved) {
      if (Math.abs(dy) <= DRAG_SLOP) return;
      drag.moved = true;
      notifyGlassMotion({ degradeCanvas: true });
    }
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    drag.velocityY = drag.velocityY * 0.5 + (dt < 100 ? (y - drag.lastY) / dt : 0) * 0.5;
    drag.lastY = y;
    drag.lastTime = now;

    const lift = drag.startLift - dy;
    const expandedLift = expanded + OPEN_INSET;
    const bounded = clamp(lift, COLLAPSED_LIFT, expandedLift);
    const nextLift = reduceMotion ? bounded : bounded + applyRubberBand(lift - bounded, lift > bounded ? 34 : 22);
    liftPx.set(nextLift);

    const height = heightAtLift(nextLift);
    if (drag.halfZone === 0) {
      if (Math.abs(height - half) >= 16) drag.halfZone = height > half ? 1 : -1;
    } else if ((height - half) * drag.halfZone <= -12) {
      drag.halfZone = drag.halfZone === -1 ? 1 : -1;
      glassHaptics.selection();
    }
  }, [expanded, half, liftPx, reduceMotion]);

  const finishDrag = useCallback((id: number, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== id) return false;
    dragRef.current = null;
    const velocity = !cancelled && drag.moved && performance.now() - drag.lastTime < 90 ? drag.velocityY : 0;
    releaseVelocity.current = -velocity * 1000;
    setDragging(false);
    if (!cancelled && drag.moved) {
      selectSnap(resolveMobileSheetSnap(snap, heightAtLift(drag.startLift), heightAtLift(liftPx.get()), velocity, {
        collapsed: COLLAPSED_HEIGHT, half, expanded,
      }));
    }
    return drag.moved;
  }, [expanded, half, liftPx, selectSnap, snap]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!enabled || !scroll) return;
    let pending: { id: number; x: number; y: number } | null = null;
    let active: number | null = null;

    const onTouchStart = (event: TouchEvent) => {
      pending = null;
      if (event.touches.length !== 1 || scroll.scrollTop > 1 || dragRef.current) return;
      if (event.target instanceof Element && event.target.closest('input, button, a, select, textarea')) return;
      const { identifier, clientX, clientY } = event.touches[0];
      pending = { id: identifier, x: clientX, y: clientY };
    };
    const onTouchMove = (event: TouchEvent) => {
      if (active !== null) {
        if (event.touches.length !== 1) {
          finishDrag(active, true);
          active = null;
          return;
        }
        if (event.cancelable) event.preventDefault();
        moveDrag(active, event.touches[0].clientY);
        return;
      }
      if (!pending || !event.cancelable || event.touches.length !== 1) return;
      const { clientX, clientY } = event.touches[0];
      const dy = clientY - pending.y;
      const dx = Math.abs(clientX - pending.x);
      if (Math.max(Math.abs(dy), dx) <= DRAG_SLOP) return;
      if (dy > dx && scroll.scrollTop <= 1) {
        event.preventDefault();
        active = pending.id;
        startDrag(active, pending.y);
        moveDrag(active, clientY);
      }
      pending = null;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (active !== null) finishDrag(active, event.type === 'touchcancel');
      active = null;
      pending = null;
    };
    scroll.addEventListener('touchstart', onTouchStart, { passive: true });
    scroll.addEventListener('touchmove', onTouchMove, { passive: false });
    scroll.addEventListener('touchend', onTouchEnd);
    scroll.addEventListener('touchcancel', onTouchEnd);
    return () => {
      scroll.removeEventListener('touchstart', onTouchStart);
      scroll.removeEventListener('touchmove', onTouchMove);
      scroll.removeEventListener('touchend', onTouchEnd);
      scroll.removeEventListener('touchcancel', onTouchEnd);
      if (active !== null) finishDrag(active, true);
    };
  }, [enabled, finishDrag, moveDrag, startDrag]);

  const grabberProps: ComponentProps<'button'> = {
    onPointerDown: (event) => {
      if (!event.isPrimary || event.button !== 0 || dragRef.current) return;
      skipGrabberClick.current = false;
      startDrag(event.pointerId, event.clientY);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event) => moveDrag(event.pointerId, event.clientY),
    onPointerUp: (event) => { skipGrabberClick.current = finishDrag(event.pointerId, false); },
    onPointerCancel: (event) => { finishDrag(event.pointerId, true); },
    onLostPointerCapture: (event) => { finishDrag(event.pointerId, true); },
    onClick: (event) => {
      if (event.detail > 0 && skipGrabberClick.current) return;
      selectSnap(snap === 'half' ? 'expanded' : 'half');
    },
    onKeyDown: (event) => {
      if (event.key === 'ArrowUp') selectSnap(snap === 'collapsed' ? 'half' : 'expanded');
      else if (event.key === 'ArrowDown') selectSnap(snap === 'expanded' ? 'half' : 'collapsed');
      else return;
      event.preventDefault();
    },
  };

  return {
    snap, setSnap, settledSnap, isMoving: dragging || settling, settledHeightPx: heights[snap],
    maxHeightPx: expanded,
    scrollTailPx: settledSnap === 'half' ? expanded - half : 0,
    collapsedLift: COLLAPSED_LIFT,
    collapsedHeight: COLLAPSED_HEIGHT,
    halfHeight: half,
    opaqueHeight,
    dockTravel: DOCK_TRAVEL,
    floatingInset: FLOATING_INSET,
    openInset: OPEN_INSET,
    liftPx, heightPx, dock, coverage, mapControlsOpacity, grabberProps, scrollRef,
  };
}
