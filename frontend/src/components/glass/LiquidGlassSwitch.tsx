// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from 9und30/glassy-liquid (MIT).
// https://github.com/9und30/glassy-liquid
// Copyright (c) 2026 thirtynine (MIT) — Adapted by CocoDot
// MIT terms and upstream notices: THIRD_PARTY_NOTICES.md and licenses/MIT.txt.

import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

import { useAppPreferences } from '../../utils/appPreferences';
import { glassHaptics } from '../../utils/glassHaptics';

/**
 * iOS 26 style Liquid Glass toggle switch with real optical bezel refraction,
 * RGB chromatic dispersion, Fresnel specular rim, analytic SwiftUI-style
 * damped springs, velocity-based liquid droplet stretch, and 1:1 pointer drag
 * with rubber-band edge resistance.
 *
 * Optical bezel profile, SVG displacement filter graph, and analytic spring
 * solver adapted from 9und30/glassy-liquid (MIT License).
 */

export interface LiquidGlassSwitchHandle {
  /** Trigger an animated toggle (used when clicking the surrounding row). */
  triggerToggle: () => void;
  /** Preview glass lens lift while pointer is held on the surrounding row. */
  previewPress: () => void;
  /** Release preview lift if row pointer is cancelled without toggling. */
  previewRelease: () => void;
}

export interface LiquidGlassSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  size?: 'desktop' | 'mobile';
  disabled?: boolean;
  disableHaptics?: boolean;
  svgRefraction?: boolean;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
}

interface SwitchGeometry {
  trackW: number;
  trackH: number;
  pad: number;
  restW: number;
  restH: number;
  liftedW: number;
  liftedH: number;
  bezel: number;
  refraction: number;
}

const GEOMETRY: Record<'desktop' | 'mobile', SwitchGeometry> = {
  desktop: {
    trackW: 44,
    trackH: 24,
    pad: 2,
    restW: 20,
    restH: 20,
    liftedW: 32,
    liftedH: 32,
    bezel: 9.5,
    refraction: 9,
  },
  mobile: {
    trackW: 48,
    trackH: 28,
    pad: 2,
    restW: 24,
    restH: 24,
    liftedW: 36,
    liftedH: 36,
    bezel: 11,
    refraction: 10.5,
  },
};

import {
  AnalyticSpring,
  LIQUID_SPRINGS as SPRINGS,
  clamp,
  getCapsuleLensTextures,
  mix,
  prefersReducedMotion,
  supportsChromiumBackdropSvg,
} from './liquidGlassOptics';

/* ---------- Component ---------- */

const SWITCH_ON_THRESHOLD = 0.58;
const SWITCH_OFF_THRESHOLD = 0.42;

export const LiquidGlassSwitch = forwardRef<LiquidGlassSwitchHandle, LiquidGlassSwitchProps>(
  function LiquidGlassSwitch(
    {
      checked,
      onChange,
      size = 'desktop',
      disabled = false,
      disableHaptics = false,
      svgRefraction = true,
      ariaLabelledBy,
      ariaDescribedBy,
    },
    ref,
  ) {
    const rawId = useId();
    const filterId = `lg-sw-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const { prefs } = useAppPreferences();
    const glassEnabled = prefs.glassEnabled;
    const glassEnabledRef = useRef(glassEnabled);
    glassEnabledRef.current = glassEnabled;
    const geom = GEOMETRY[size];
    const travel = geom.trackW - geom.pad * 2 - geom.restW;

    const textures = useMemo(
      () => getCapsuleLensTextures(geom.liftedW, geom.liftedH, geom.bezel),
      [geom],
    );
    const useSvgRefraction = useMemo(() => supportsChromiumBackdropSvg(), []);
    const activeSvgRefraction = svgRefraction && useSvgRefraction && glassEnabled;

    const fillRef = useRef<HTMLSpanElement | null>(null);
    const causticRef = useRef<HTMLSpanElement | null>(null);
    const thumbRef = useRef<HTMLSpanElement | null>(null);
    const solidRef = useRef<HTMLSpanElement | null>(null);
    const shadowRef = useRef<HTMLSpanElement | null>(null);
    const backdropRef = useRef<HTMLSpanElement | null>(null);
    const rimRef = useRef<HTMLSpanElement | null>(null);

    const checkedRef = useRef(checked);
    const onChangeRef = useRef(onChange);
    const disableHapticsRef = useRef(disableHaptics);
    checkedRef.current = checked;
    onChangeRef.current = onChange;
    disableHapticsRef.current = disableHaptics;

    const stateRef = useRef({
      pos: new AnalyticSpring(checked ? 1 : 0, SPRINGS.toggle),
      on: new AnalyticSpring(checked ? 1 : 0, SPRINGS.glow),
      lift: new AnalyticSpring(0, SPRINGS.press),
      stretch: 0,
      hovered: false,
      drag: null as null | {
        pointerId: number;
        startX: number;
        startPos: number;
        moved: boolean;
        slop: number;
        side: boolean;
        wallHit: boolean;
      },
      suppressClick: false,
      releaseTimer: 0,
      rafId: 0,
      lastTime: 0,
      cleanupDrag: null as null | (() => void),
    });

    const paint = (dt: number) => {
      const st = stateRef.current;
      const reduced = prefersReducedMotion();

      if (reduced) {
        st.pos.set(st.pos.target);
        st.on.set(st.on.target);
        st.lift.set(0);
        st.stretch = 0;
      } else {
        st.pos.step(dt);
        st.on.step(dt);
        st.lift.step(dt);
      }

      const cx = geom.pad + geom.restW / 2 + st.pos.value * travel;
      const cy = geom.trackH / 2;
      const velocityPx = st.pos.velocity * travel;

      const liftVal = reduced ? 0 : clamp(st.lift.value, 0, 1.28);
      const liftUnit = clamp(liftVal, 0, 1);
      const targetStretch = reduced
        ? 0
        : Math.min(0.28, Math.abs(velocityPx) * 0.00058) * Math.max(liftUnit, 0.35);
      st.stretch += (targetStretch - st.stretch) * Math.min(1, dt * 18);
      if (st.stretch < 0.001 && targetStretch === 0) st.stretch = 0;

      const sx =
        (geom.restW / geom.liftedW + (1 - geom.restW / geom.liftedW) * liftVal) * (1 + st.stretch);
      const sy =
        (geom.restH / geom.liftedH + (1 - geom.restH / geom.liftedH) * liftVal) /
        Math.sqrt(1 + st.stretch);

      const thumb = thumbRef.current;
      if (thumb) {
        thumb.style.transform = `translate3d(${(cx - geom.liftedW / 2).toFixed(2)}px, ${(cy - geom.liftedH / 2).toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      }

      // Rest = luminous translucent pearl-glass; lifted = crystal clear magnifying lens
      const glassOn = glassEnabledRef.current;
      const solidOpacity = glassOn ? clamp(0.78 - liftUnit * 1.55, 0, 0.78) : 1;
      const lensOpacity = glassOn ? mix(0.45, 1, clamp(liftUnit * 2.5, 0, 1)) : 0;
      const rimOpacity = glassOn ? mix(0.78, 1, clamp(liftUnit * 2.2, 0, 1)) : 0;

      if (solidRef.current) solidRef.current.style.opacity = solidOpacity.toFixed(3);
      if (backdropRef.current) backdropRef.current.style.opacity = lensOpacity.toFixed(3);
      if (shadowRef.current) shadowRef.current.style.opacity = clamp(0.25 + liftUnit * 0.75, 0, 1).toFixed(3);
      if (rimRef.current) rimRef.current.style.opacity = rimOpacity.toFixed(3);

      if (fillRef.current) {
        fillRef.current.style.opacity = clamp(st.on.value, 0, 1).toFixed(3);
      }
      if (causticRef.current) {
        const causticOpacity = glassOn ? clamp(0.18 + liftUnit * 0.65, 0, 0.85) : 0;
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
          Boolean(st.drag) ||
          !st.pos.settled ||
          !st.on.settled ||
          !st.lift.settled ||
          st.stretch > 0.001;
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
          st.lift.to(st.hovered ? 0.16 : 0, SPRINGS.release);
          wake();
        }
      }, delayMs);
    };

    const commitToggle = (next: boolean) => {
      const st = stateRef.current;
      const changed = next !== checkedRef.current;
      if (changed && !prefersReducedMotion()) {
        st.lift.to(1, SPRINGS.press);
        scheduleRelease(220);
      }
      st.pos.to(next ? 1 : 0, SPRINGS.toggle);
      st.on.to(next ? 1 : 0, SPRINGS.glow);
      wake();
      if (changed) {
        if (!disableHapticsRef.current) {
          glassHaptics.toggle(next);
        }
        onChangeRef.current(next);
      }
    };

    useImperativeHandle(ref, () => ({
      triggerToggle: () => {
        if (disabled) return;
        commitToggle(!checkedRef.current);
      },
      previewPress: () => {
        if (disabled || prefersReducedMotion()) return;
        const st = stateRef.current;
        if (st.releaseTimer) {
          window.clearTimeout(st.releaseTimer);
          st.releaseTimer = 0;
        }
        st.lift.to(1, SPRINGS.press);
        wake();
      },
      previewRelease: () => {
        const st = stateRef.current;
        if (!st.drag) {
          st.lift.to(st.hovered ? 0.16 : 0, SPRINGS.release);
          wake();
        }
      },
    }));

    // Sync external checked changes (e.g., reset or programmatic toggle)
    useEffect(() => {
      const st = stateRef.current;
      const target = checked ? 1 : 0;
      if (!st.drag && st.pos.target !== target) {
        st.pos.to(target, SPRINGS.toggle);
        st.on.to(target, SPRINGS.glow);
        wake();
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [checked]);

    // Initial paint, and a repaint when the geometry or the glass mode changes. The springs and any
    // drag in flight are left alone: a toggle that flips `glassEnabled` half way must still land.
    useEffect(() => {
      paint(0);
      const st = stateRef.current;
      if (st.drag || !st.pos.settled || !st.on.settled || !st.lift.settled || st.stretch > 0.001) {
        wake();
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [geom, glassEnabled]);

    // Only unmounting stops the animation (the cleanup above must never cancel a running spring).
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

    const handlePointerEnter = (e: PointerEvent<HTMLButtonElement>) => {
      if (disabled || e.pointerType !== 'mouse') return;
      const st = stateRef.current;
      st.hovered = true;
      if (!st.drag && !st.releaseTimer) {
        st.lift.to(0.16, SPRINGS.press);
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

    const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
      if (disabled || e.button !== 0) return;
      e.stopPropagation();
      const st = stateRef.current;
      const target = e.currentTarget;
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
        moved: false,
        slop,
        side: checkedRef.current,
        wallHit: false,
      };
      st.lift.to(1, SPRINGS.press);
      wake();

      const onMove = (ev: globalThis.PointerEvent) => {
        const drag = st.drag;
        if (!drag || ev.pointerId !== drag.pointerId) return;
        const dx = ev.clientX - drag.startX;
        if (!drag.moved && Math.abs(dx) <= drag.slop) return;
        drag.moved = true;
        const raw = drag.startPos + dx / Math.max(1, travel);
        // Elastic 0.25 rubber-band resistance past track bounds
        const p = raw < 0 ? raw * 0.25 : raw > 1 ? 1 + (raw - 1) * 0.25 : raw;
        st.pos.to(p, SPRINGS.track);
        st.on.to(clamp(raw, 0, 1), SPRINGS.track);

        if (!disableHapticsRef.current) {
          if (!drag.side && raw >= SWITCH_ON_THRESHOLD) {
            drag.side = true;
            glassHaptics.selection({ frequent: true });
          } else if (drag.side && raw <= SWITCH_OFF_THRESHOLD) {
            drag.side = false;
            glassHaptics.selection({ frequent: true });
          }
          const overshootPx = raw < 0 ? -raw * travel : raw > 1 ? (raw - 1) * travel : 0;
          if (overshootPx > 10 && !drag.wallHit) {
            drag.wallHit = true;
            glassHaptics.selection();
          } else if (raw >= 0 && raw <= 1 && drag.wallHit) {
            drag.wallHit = false;
          }
        } else {
          if (!drag.side && raw >= SWITCH_ON_THRESHOLD) {
            drag.side = true;
          } else if (drag.side && raw <= SWITCH_OFF_THRESHOLD) {
            drag.side = false;
          }
        }
        wake();
      };

      const detach = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        target.removeEventListener('lostpointercapture', onLost);
        try {
          if (target.hasPointerCapture?.(e.pointerId)) target.releasePointerCapture(e.pointerId);
        } catch {
          // The pointer is already gone.
        }
        st.cleanupDrag = null;
      };

      const finish = (pointerId: number, type: 'pointerup' | 'pointercancel') => {
        const drag = st.drag;
        if (!drag || pointerId !== drag.pointerId) return;
        const moved = drag.moved;
        const committedSide = drag.side;
        st.drag = null;
        detach();

        if (moved && type !== 'pointercancel') {
          st.suppressClick = true;
          window.setTimeout(() => {
            st.suppressClick = false;
          }, 350);
          const next = committedSide;
          st.lift.to(st.hovered ? 0.16 : 0, SPRINGS.release);
          st.pos.to(next ? 1 : 0, SPRINGS.toggle);
          st.on.to(next ? 1 : 0, SPRINGS.glow);
          wake();
          if (next !== checkedRef.current) {
            if (!disableHapticsRef.current) {
              glassHaptics.toggle(next);
            }
            onChangeRef.current(next);
          }
        } else if (type === 'pointercancel') {
          if (moved) {
            st.suppressClick = true;
            window.setTimeout(() => {
              st.suppressClick = false;
            }, 350);
          }
          st.pos.to(checkedRef.current ? 1 : 0, SPRINGS.toggle);
          st.on.to(checkedRef.current ? 1 : 0, SPRINGS.glow);
          st.lift.to(st.hovered ? 0.16 : 0, SPRINGS.release);
          wake();
        } else {
          // Tap: keep lifted briefly while the click carries the lens across
          scheduleRelease(260);
        }
      };

      const onUp = (ev: globalThis.PointerEvent) =>
        finish(ev.pointerId, ev.type === 'pointercancel' ? 'pointercancel' : 'pointerup');
      // Capture lost without an up (the sheet under it took the pointer): settle where it is.
      const onLost = () => finish(e.pointerId, 'pointercancel');

      // Keep the drag on this pointer even where the scroll container beneath would take it.
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // A pointer that cannot be captured still works through the window listeners.
      }
      target.addEventListener('lostpointercapture', onLost);
      st.cleanupDrag?.();
      st.cleanupDrag = detach;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (disabled) return;
      const st = stateRef.current;
      if (st.suppressClick) {
        st.suppressClick = false;
        return;
      }
      commitToggle(!checkedRef.current);
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        commitToggle(!checkedRef.current);
      }
    };

    const zoomSize = Math.max(geom.liftedW, geom.liftedH);
    const zoomScale = (zoomSize * (1 - 1 / 1.16)).toFixed(3);
    const dispScale = 2 * geom.refraction;
    const spread = 0.55 * 0.28;

    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        disabled={disabled}
        className={`lg-sw${checked ? ' is-on' : ''}`}
        style={
          {
            width: `${geom.trackW}px`,
            height: `${geom.trackH}px`,
            '--lg-sw-rim-light': `url("${textures.rimLightUrl}")`,
            '--lg-sw-rim-dark': `url("${textures.rimDarkUrl}")`,
          } as React.CSSProperties
        }
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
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

        <span className="lg-sw-track" aria-hidden="true">
          <span ref={fillRef} className="lg-sw-fill" />
          <span ref={causticRef} className="lg-sw-caustic" />
        </span>

        <span
          ref={thumbRef}
          className="lg-sw-thumb"
          style={{
            width: `${geom.liftedW}px`,
            height: `${geom.liftedH}px`,
            borderRadius: `${geom.liftedH / 2}px`,
          }}
          aria-hidden="true"
        >
          <span ref={shadowRef} className="lg-sw-shadow" />
          <span
            ref={backdropRef}
            className={`lg-sw-backdrop${activeSvgRefraction ? ' is-refractive' : ''}`}
            style={
              activeSvgRefraction
                ? {
                    backdropFilter: `url(#${filterId}) saturate(1.28) contrast(1.04)`,
                    WebkitBackdropFilter: `url(#${filterId}) saturate(1.28) contrast(1.04)`,
                  }
                : undefined
            }
          />
          <span ref={solidRef} className="lg-sw-solid" />
          <span ref={rimRef} className="lg-sw-rim" />
        </span>
      </button>
    );
  },
);
