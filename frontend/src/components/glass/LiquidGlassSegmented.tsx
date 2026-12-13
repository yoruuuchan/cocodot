// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from 9und30/glassy-liquid (MIT).
// https://github.com/9und30/glassy-liquid
// Copyright (c) 2026 thirtynine (MIT) — Adapted by CocoDot
// MIT terms and upstream notices: THIRD_PARTY_NOTICES.md and licenses/MIT.txt.

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useAppPreferences } from '../../utils/appPreferences';
import { glassHaptics } from '../../utils/glassHaptics';
import {
  AnalyticSpring,
  LIQUID_SPRINGS as SPRINGS,
  clamp,
  getCapsuleLensTextures,
  mix,
  prefersReducedMotion,
  supportsChromiumBackdropSvg,
} from './liquidGlassOptics';

export interface LiquidGlassSegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface LiquidGlassSegmentedProps<T extends string> {
  options: Array<LiquidGlassSegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  disableHaptics?: boolean;
  svgRefraction?: boolean;
}

interface SegGeometry {
  padLeft: number;
  slotW: number;
  step: number;
  trackH: number;
  restW: number;
  restH: number;
  liftedW: number;
  liftedH: number;
  bezel: number;
  refraction: number;
  ready: boolean;
}

const DEFAULT_GEOM: SegGeometry = {
  padLeft: 3,
  slotW: 64,
  step: 66,
  trackH: 36,
  restW: 64,
  restH: 30,
  liftedW: 74,
  liftedH: 38,
  bezel: 11,
  refraction: 9.5,
  ready: false,
};

/**
 * iOS 26 style Liquid Glass segmented control sharing the exact optical lens
 * engine as `LiquidGlassSwitch`:
 * - Recessed translucent glass trough with sliding caustic light
 * - Rest state: luminous pearl-glass capsule + DPR Fresnel specular rim + zero text ghosting
 * - Active / drag / glide state: lifts into a crystal-clear magnifying Snell-Descartes
 *   capsule lens with RGB chromatic dispersion, analytic damped springs, velocity droplet
 *   stretch, and 1:1 pointer drag with rubber-band edge resistance.
 */
const SEG_BOUNDARY_HYSTERESIS = 0.08;

export function LiquidGlassSegmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
  disabled = false,
  disableHaptics = false,
  svgRefraction = true,
}: LiquidGlassSegmentedProps<T>) {
  const rawId = useId();
  const filterId = `lg-seg-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { prefs } = useAppPreferences();
  const glassEnabled = prefs.glassEnabled;
  const glassEnabledRef = useRef(glassEnabled);
  glassEnabledRef.current = glassEnabled;
  const useSvgRefraction = useMemo(() => supportsChromiumBackdropSvg(), []);
  const activeSvgRefraction = svgRefraction && useSvgRefraction && glassEnabled;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const causticRef = useRef<HTMLSpanElement | null>(null);
  const thumbUnderRef = useRef<HTMLSpanElement | null>(null);
  const thumbOverRef = useRef<HTMLSpanElement | null>(null);
  const shadowRef = useRef<HTMLSpanElement | null>(null);
  const solidRef = useRef<HTMLSpanElement | null>(null);
  const backdropRef = useRef<HTMLSpanElement | null>(null);
  const glossRef = useRef<HTMLSpanElement | null>(null);
  const rimRef = useRef<HTMLSpanElement | null>(null);

  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  );
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [geom, setGeom] = useState<SegGeometry>(DEFAULT_GEOM);

  const geomRef = useRef(geom);
  geomRef.current = geom;
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const disableHapticsRef = useRef(disableHaptics);
  disableHapticsRef.current = disableHaptics;

  const textures = useMemo(
    () => getCapsuleLensTextures(geom.liftedW, geom.liftedH, geom.bezel),
    [geom.liftedW, geom.liftedH, geom.bezel],
  );

  const stateRef = useRef({
    pos: new AnalyticSpring(activeIndex, SPRINGS.toggle),
    lift: new AnalyticSpring(0, SPRINGS.press),
    stretch: 0,
    hovered: false,
    drag: null as null | {
      pointerId: number;
      startX: number;
      startPos: number;
      tappedIndex: number;
      previewIndex: number;
      wallHit: boolean;
      scaleX: number;
      moved: boolean;
      slop: number;
    },
    suppressClick: false,
    releaseTimer: 0,
    rafId: 0,
    lastTime: 0,
    cleanupDrag: null as null | (() => void),
  });

  const paint = (dt: number) => {
    const st = stateRef.current;
    const g = geomRef.current;
    const reduced = prefersReducedMotion();

    if (reduced) {
      st.pos.set(st.pos.target);
      st.lift.set(0);
      st.stretch = 0;
    } else {
      st.pos.step(dt);
      st.lift.step(dt);
    }

    const cx = g.padLeft + g.slotW / 2 + st.pos.value * g.step;
    const cy = g.trackH / 2;
    const velocityPx = st.pos.velocity * g.step;

    const liftVal = reduced ? 0 : clamp(st.lift.value, 0, 1.24);
    const liftUnit = clamp(liftVal, 0, 1);
    const targetStretch = reduced
      ? 0
      : Math.min(0.22, Math.abs(velocityPx) * 0.00042) * Math.max(liftUnit, 0.35);
    st.stretch += (targetStretch - st.stretch) * Math.min(1, dt * 18);
    if (st.stretch < 0.001 && targetStretch === 0) st.stretch = 0;

    const sx = (g.restW / g.liftedW + (1 - g.restW / g.liftedW) * liftVal) * (1 + st.stretch);
    const sy =
      (g.restH / g.liftedH + (1 - g.restH / g.liftedH) * liftVal) / Math.sqrt(1 + st.stretch);

    const transform = `translate3d(${(cx - g.liftedW / 2).toFixed(2)}px, ${(cy - g.liftedH / 2).toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    if (thumbUnderRef.current) thumbUnderRef.current.style.transform = transform;
    if (thumbOverRef.current) thumbOverRef.current.style.transform = transform;

    // Rest = sculpted luminous pearl-glass (under text) + crisp Fresnel rim (over bezel).
    // Lifted / dragging / gliding = clears pearl body & raises crystal magnifying refractive lens above text.
    const glassOn = glassEnabledRef.current;
    const solidOpacity = glassOn ? clamp(0.88 - Math.max(0, liftUnit - 0.16) * 1.35, 0.08, 0.88) : 1;
    const lensOpacity = glassOn ? clamp((liftUnit - 0.22) * 2.6, 0, 1) : 0;
    const rimOpacity = glassOn ? mix(0.86, 1, clamp(liftUnit * 2.2, 0, 1)) : 0;
    const glossOpacity = glassOn ? mix(0.54, 0.92, clamp(liftUnit * 1.8, 0, 1)) : 0;

    if (solidRef.current) solidRef.current.style.opacity = solidOpacity.toFixed(3);
    if (backdropRef.current) backdropRef.current.style.opacity = lensOpacity.toFixed(3);
    if (shadowRef.current) {
      shadowRef.current.style.opacity = clamp(0.36 + liftUnit * 0.64, 0, 1).toFixed(3);
    }
    if (rimRef.current) rimRef.current.style.opacity = rimOpacity.toFixed(3);
    if (glossRef.current) glossRef.current.style.opacity = glossOpacity.toFixed(3);

    if (causticRef.current) {
      const causticOpacity = glassOn ? clamp(0.24 + liftUnit * 0.62, 0, 0.88) : 0;
      causticRef.current.style.opacity = causticOpacity.toFixed(3);
      causticRef.current.style.transform = `translate3d(${cx.toFixed(1)}px, 0, 0)`;
    }
  };

  const wake = () => {
    const st = stateRef.current;
    if (st.rafId) return;
    st.lastTime = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - st.lastTime) / 1000));
      st.lastTime = now;
      paint(dt);
      const active =
        Boolean(st.drag) || !st.pos.settled || !st.lift.settled || st.stretch > 0.001;
      if (active) {
        st.rafId = requestAnimationFrame(tick);
      } else {
        st.rafId = 0;
      }
    };
    st.rafId = requestAnimationFrame(tick);
  };

  const scheduleRelease = (delayMs: number) => {
    const st = stateRef.current;
    if (st.releaseTimer) window.clearTimeout(st.releaseTimer);
    st.releaseTimer = window.setTimeout(() => {
      st.releaseTimer = 0;
      if (!st.drag) {
        st.lift.to(st.hovered ? 0.14 : 0, SPRINGS.release);
        wake();
      }
    }, delayMs);
  };

  const commitIndex = (nextIdx: number) => {
    const opts = optionsRef.current;
    const clampedIdx = clamp(nextIdx, 0, Math.max(0, opts.length - 1));
    const chosen = opts[clampedIdx];
    if (!chosen || chosen.disabled) return;
    const st = stateRef.current;
    const changed = clampedIdx !== activeIndexRef.current;
    if (changed && !prefersReducedMotion()) {
      st.lift.to(1, SPRINGS.press);
      scheduleRelease(230);
    }
    st.pos.to(clampedIdx, SPRINGS.toggle);
    wake();
    if (changed) {
      if (!disableHapticsRef.current) {
        glassHaptics.selection();
      }
      onChangeRef.current(chosen.value);
    }
  };

  const measure = () => {
    const root = rootRef.current;
    const first = btnRefs.current[0];
    if (!root || !first) return;
    const slotW = first.offsetWidth;
    const restH = first.offsetHeight;
    const trackH = root.clientHeight;
    if (slotW <= 0 || restH <= 0 || trackH <= 0) return;

    const padLeft = first.offsetLeft;
    const second = btnRefs.current[1];
    const step = second ? second.offsetLeft - first.offsetLeft : slotW;
    const liftedW = Math.round(slotW + 10);
    const liftedH = Math.round(restH + 8);

    setGeom((prev) => {
      if (
        prev.ready &&
        prev.padLeft === padLeft &&
        prev.slotW === slotW &&
        prev.step === step &&
        prev.trackH === trackH &&
        prev.restH === restH &&
        prev.liftedW === liftedW &&
        prev.liftedH === liftedH
      ) {
        return prev;
      }
      return {
        padLeft,
        slotW,
        step,
        trackH,
        restW: slotW,
        restH,
        liftedW,
        liftedH,
        bezel: 11,
        refraction: 9.5,
        ready: true,
      };
    });
  };

  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.length]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(root);
    for (const btn of btnRefs.current) {
      if (btn) observer.observe(btn);
    }
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.length]);

  useEffect(() => {
    const st = stateRef.current;
    if (!st.drag && st.pos.target !== activeIndex) {
      st.pos.to(activeIndex, SPRINGS.toggle);
      wake();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex]);

  // Initial paint, and a repaint when the geometry or the glass mode changes. The spring and any
  // drag in flight are left alone: a change of `glassEnabled` must not freeze the thumb half way.
  useEffect(() => {
    paint(0);
    const st = stateRef.current;
    if (st.drag || !st.pos.settled || !st.lift.settled || st.stretch > 0.001) wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geom, glassEnabled]);

  // Only unmounting stops the animation.
  useEffect(() => {
    const st = stateRef.current;
    return () => {
      if (st.rafId) {
        cancelAnimationFrame(st.rafId);
        st.rafId = 0;
      }
      if (st.releaseTimer) {
        window.clearTimeout(st.releaseTimer);
        st.releaseTimer = 0;
      }
      st.cleanupDrag?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const findNearestEnabledIndex = (rawIndex: number): number => {
    const opts = optionsRef.current;
    let bestIdx = activeIndexRef.current;
    let bestDist = Infinity;
    for (let i = 0; i < opts.length; i += 1) {
      if (opts[i]?.disabled) continue;
      const dist = Math.abs(rawIndex - i);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const findHysteresisEnabledIndex = (rawIndex: number, currentIndex: number): number => {
    const candidate = findNearestEnabledIndex(rawIndex);
    if (candidate === currentIndex) return currentIndex;
    const mid = (currentIndex + candidate) / 2;
    if (candidate > currentIndex) {
      return rawIndex >= mid + SEG_BOUNDARY_HYSTERESIS ? candidate : currentIndex;
    }
    return rawIndex <= mid - SEG_BOUNDARY_HYSTERESIS ? candidate : currentIndex;
  };

  const handlePointerEnter = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.pointerType !== 'mouse') return;
    const st = stateRef.current;
    st.hovered = true;
    if (!st.drag && !st.releaseTimer) {
      st.lift.to(0.14, SPRINGS.press);
      wake();
    }
  };

  const handlePointerLeave = () => {
    const st = stateRef.current;
    st.hovered = false;
    if (!st.drag && !st.releaseTimer) {
      st.lift.to(0, SPRINGS.release);
      wake();
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || !e.isPrimary || e.button !== 0) return;
    const root = rootRef.current;
    if (!root) return;
    const g = geomRef.current;
    const maxIdx = Math.max(0, optionsRef.current.length - 1);
    if (maxIdx === 0) return;

    const rect = root.getBoundingClientRect();
    const scaleX = rect.width > 0 && root.clientWidth > 0 ? rect.width / root.clientWidth : 1;
    const localX = (e.clientX - rect.left) / scaleX;
    const rawTapped = (localX - g.padLeft - g.slotW / 2) / Math.max(1, g.step);
    const tappedIndex = findNearestEnabledIndex(rawTapped);

    const st = stateRef.current;
    st.suppressClick = false;
    if (st.releaseTimer) {
      window.clearTimeout(st.releaseTimer);
      st.releaseTimer = 0;
    }

    const slop = e.pointerType === 'touch' ? 6 : 3;
    st.drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startPos: st.pos.value,
      tappedIndex,
      previewIndex: activeIndexRef.current,
      wallHit: false,
      scaleX,
      moved: false,
      slop,
    };
    st.lift.to(1, SPRINGS.press);
    wake();

    const onMove = (ev: globalThis.PointerEvent) => {
      const drag = st.drag;
      if (!drag || ev.pointerId !== drag.pointerId) return;
      const dx = (ev.clientX - drag.startX) / drag.scaleX;
      if (!drag.moved && Math.abs(dx) <= drag.slop) return;
      drag.moved = true;
      const raw = drag.startPos + dx / Math.max(1, g.step);
      const p = raw < 0 ? raw * 0.25 : raw > maxIdx ? maxIdx + (raw - maxIdx) * 0.25 : raw;
      st.pos.to(p, SPRINGS.track);
      const nextPreview = findHysteresisEnabledIndex(raw, drag.previewIndex);
      if (nextPreview !== drag.previewIndex) {
        drag.previewIndex = nextPreview;
        setHoverIndex(nextPreview);
        if (!disableHapticsRef.current) {
          glassHaptics.selection({ frequent: true });
        }
      }
      if (!disableHapticsRef.current) {
        const overshootPx =
          raw < 0 ? -raw * g.step : raw > maxIdx ? (raw - maxIdx) * g.step : 0;
        if (overshootPx > 10 && !drag.wallHit) {
          drag.wallHit = true;
          glassHaptics.selection();
        } else if (raw >= 0 && raw <= maxIdx && drag.wallHit) {
          drag.wallHit = false;
        }
      }
      wake();
    };

    const detach = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      root.removeEventListener('lostpointercapture', onLost);
      try {
        if (root.hasPointerCapture?.(e.pointerId)) root.releasePointerCapture(e.pointerId);
      } catch {
        // The pointer is already gone.
      }
      st.cleanupDrag = null;
    };

    const finish = (pointerId: number, type: 'pointerup' | 'pointercancel') => {
      const drag = st.drag;
      if (!drag || pointerId !== drag.pointerId) return;
      const moved = drag.moved;
      const tapped = drag.tappedIndex;
      const previewIndex = drag.previewIndex;
      st.drag = null;
      setHoverIndex(null);
      detach();

      if (type === 'pointercancel') {
        if (moved) {
          st.suppressClick = true;
          window.setTimeout(() => {
            st.suppressClick = false;
          }, 350);
        }
        st.pos.to(activeIndexRef.current, SPRINGS.toggle);
        st.lift.to(st.hovered ? 0.14 : 0, SPRINGS.release);
        wake();
        return;
      }

      if (moved) {
        st.suppressClick = true;
        window.setTimeout(() => {
          st.suppressClick = false;
        }, 350);
        const nextIdx = previewIndex;
        st.lift.to(st.hovered ? 0.14 : 0, SPRINGS.release);
        st.pos.to(nextIdx, SPRINGS.toggle);
        wake();
        const chosen = optionsRef.current[nextIdx];
        if (chosen && !chosen.disabled && nextIdx !== activeIndexRef.current) {
          onChangeRef.current(chosen.value);
        }
      } else {
        st.suppressClick = true;
        window.setTimeout(() => {
          st.suppressClick = false;
        }, 350);
        const chosen = optionsRef.current[tapped];
        if (chosen && !chosen.disabled && tapped !== activeIndexRef.current) {
          st.pos.to(tapped, SPRINGS.toggle);
          scheduleRelease(260);
          wake();
          if (!disableHapticsRef.current) {
            glassHaptics.selection();
          }
          onChangeRef.current(chosen.value);
        } else {
          st.lift.to(st.hovered ? 0.14 : 0, SPRINGS.release);
          wake();
        }
      }
    };

    const onUp = (ev: globalThis.PointerEvent) =>
      finish(ev.pointerId, ev.type === 'pointercancel' ? 'pointercancel' : 'pointerup');
    // Capture lost without an up (the sheet under it took the pointer): settle where it is.
    const onLost = () => finish(e.pointerId, 'pointercancel');

    // Keep the drag on this pointer even where the scroll container beneath would take it.
    try {
      root.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that cannot be captured still works through the window listeners.
    }
    root.addEventListener('lostpointercapture', onLost);
    st.cleanupDrag?.();
    st.cleanupDrag = detach;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (disabled) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (idx + 1) % options.length;
      commitIndex(next);
      btnRefs.current[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (idx - 1 + options.length) % options.length;
      commitIndex(prev);
      btnRefs.current[prev]?.focus();
    }
  };

  const zoomSize = Math.max(geom.liftedW, geom.liftedH);
  const zoomScale = (zoomSize * (1 - 1 / 1.1)).toFixed(3);
  const dispScale = 2 * geom.refraction;
  const spread = 0.55 * 0.28;
  const highlightedIndex = hoverIndex ?? activeIndex;

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={ariaLabel}
      className={`lg-seg${disabled ? ' is-disabled' : ''}${geom.ready ? ' is-ready' : ''}${className ? ` ${className}` : ''}`}
      style={
        {
          '--lg-seg-rim-light': `url("${textures.rimLightUrl}")`,
          '--lg-seg-rim-dark': `url("${textures.rimDarkUrl}")`,
        } as React.CSSProperties
      }
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
    >
      {activeSvgRefraction && (
        <svg
          className="lg-sw-filter-svg"
          width="0"
          height="0"
          aria-hidden="true"
          focusable="false"
        >
          <filter
            id={filterId}
            x="0"
            y="0"
            width={geom.liftedW}
            height={geom.liftedH}
            filterUnits="userSpaceOnUse"
            primitiveUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
          >
            <feImage
              preserveAspectRatio="none"
              href={textures.zoomUrl}
              x={(geom.liftedW - zoomSize) / 2}
              y={(geom.liftedH - zoomSize) / 2}
              width={zoomSize}
              height={zoomSize}
              result="zmap"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="zmap"
              scale={zoomScale}
              xChannelSelector="R"
              yChannelSelector="G"
              result="zoomed"
            />
            <feImage
              preserveAspectRatio="none"
              href={textures.displacementUrl}
              x="0"
              y="0"
              width={geom.liftedW}
              height={geom.liftedH}
              result="dmap"
            />
            <feDisplacementMap
              in="zoomed"
              in2="dmap"
              scale={(dispScale * (1 + spread)).toFixed(3)}
              xChannelSelector="R"
              yChannelSelector="G"
              result="dr"
            />
            <feDisplacementMap
              in="zoomed"
              in2="dmap"
              scale={dispScale.toFixed(3)}
              xChannelSelector="R"
              yChannelSelector="G"
              result="dg"
            />
            <feDisplacementMap
              in="zoomed"
              in2="dmap"
              scale={(dispScale * (1 - spread)).toFixed(3)}
              xChannelSelector="R"
              yChannelSelector="G"
              result="db"
            />
            <feColorMatrix
              in="dr"
              type="matrix"
              values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
              result="cr"
            />
            <feColorMatrix
              in="dg"
              type="matrix"
              values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
              result="cg"
            />
            <feColorMatrix
              in="db"
              type="matrix"
              values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
              result="cb"
            />
            <feBlend in="cr" in2="cg" mode="screen" result="crg" />
            <feBlend in="crg" in2="cb" mode="screen" result="disp" />
            <feComponentTransfer in="disp" result="out">
              <feFuncR type="table" tableValues={textures.toneTableValues} />
              <feFuncG type="table" tableValues={textures.toneTableValues} />
              <feFuncB type="table" tableValues={textures.toneTableValues} />
            </feComponentTransfer>
          </filter>
        </svg>
      )}

      {/* Recessed glass track & caustic light */}
      <span className="lg-seg-track" aria-hidden="true">
        <span ref={causticRef} className="lg-seg-caustic" />
      </span>

      {/* Under-layer pearl-glass body & elevation shadow (behind labels for crisp rest text) */}
      <span
        ref={thumbUnderRef}
        className="lg-seg-thumb lg-seg-thumb-under"
        style={{
          width: `${geom.liftedW}px`,
          height: `${geom.liftedH}px`,
          borderRadius: `${geom.liftedH / 2}px`,
        }}
        aria-hidden="true"
      >
        <span ref={shadowRef} className="lg-seg-shadow" />
        <span ref={solidRef} className="lg-seg-solid" />
      </span>

      {/* Segment buttons */}
      {options.map((opt, idx) => {
        const isActive = opt.value === value;
        const isHighlighted = idx === highlightedIndex;
        const isDisabled = disabled || Boolean(opt.disabled);
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            aria-pressed={isActive}
            disabled={isDisabled}
            className={`lg-seg-btn${isHighlighted ? ' is-active' : ''}`}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            onClick={() => {
              if (isDisabled) return;
              if (stateRef.current.suppressClick) {
                stateRef.current.suppressClick = false;
                return;
              }
              commitIndex(idx);
            }}
          >
            {opt.label}
          </button>
        );
      })}

      {/* Over-layer crystal optical lens + top gloss + Fresnel specular rim */}
      <span
        ref={thumbOverRef}
        className="lg-seg-thumb lg-seg-thumb-over"
        style={{
          width: `${geom.liftedW}px`,
          height: `${geom.liftedH}px`,
          borderRadius: `${geom.liftedH / 2}px`,
        }}
        aria-hidden="true"
      >
        <span
          ref={backdropRef}
          className={`lg-seg-backdrop${activeSvgRefraction ? ' is-refractive' : ''}`}
          style={
            activeSvgRefraction
              ? {
                  backdropFilter: `url(#${filterId}) saturate(1.32) contrast(1.06)`,
                  WebkitBackdropFilter: `url(#${filterId}) saturate(1.32) contrast(1.06)`,
                }
              : undefined
          }
        />
        <span ref={glossRef} className="lg-seg-gloss" />
        <span ref={rimRef} className="lg-seg-rim" />
      </span>
    </div>
  );
}
