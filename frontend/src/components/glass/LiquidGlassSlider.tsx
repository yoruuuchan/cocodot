// SPDX-License-Identifier: AGPL-3.0-only
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { motion, useReducedMotion } from 'motion/react';
import '../../styles/v14-apple-map-tools.css';
import { useAppPreferences } from '../../utils/appPreferences';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';

export interface LiquidGlassSliderSnapPoint {
  value: number;
  label?: string;
  threshold?: number;
}

export interface LiquidGlassSliderProps {
  id?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
  ariaLabel: string;
  ariaValueText?: string;
  disabled?: boolean;
  className?: string;
  trackContent?: ReactNode;
  snapPoints?: ReadonlyArray<LiquidGlassSliderSnapPoint>;
  disableHaptics?: boolean;
}

export interface SliderSnapResult {
  value: number;
  snappedTo: LiquidGlassSliderSnapPoint | null;
}

const SNAP_HAPTIC_DEDUPE_MS = 90;

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function stepDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = String(step);
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : Math.min(6, text.length - dot - 1);
}

/**
 * Quantizes a raw numeric slider value onto `[min, max]` by `step`, applying gentle magnetic
 * attraction when the pointer passes within any configured snap point's threshold.
 */
export function resolveSliderSnap(
  rawValue: number,
  min: number,
  max: number,
  step = 1,
  snapPoints?: ReadonlyArray<LiquidGlassSliderSnapPoint>,
): SliderSnapResult {
  if (max <= min) {
    return { value: min, snappedTo: null };
  }
  const clamped = clampNumber(rawValue, min, max);
  const safeStep = step > 0 && Number.isFinite(step) ? step : 1;
  const span = max - min;

  if (snapPoints && snapPoints.length > 0) {
    let bestPoint: LiquidGlassSliderSnapPoint | null = null;
    let bestDistance = Infinity;
    for (const point of snapPoints) {
      if (!Number.isFinite(point.value)) continue;
      const pointValue = clampNumber(point.value, min, max);
      const threshold =
        typeof point.threshold === 'number' && Number.isFinite(point.threshold) && point.threshold >= 0
          ? point.threshold
          : Math.max(safeStep, span * 0.012);
      const dist = Math.abs(clamped - pointValue);
      if (dist <= threshold && dist < bestDistance) {
        bestDistance = dist;
        bestPoint = { ...point, value: pointValue, threshold };
      }
    }
    if (bestPoint) {
      return { value: bestPoint.value, snappedTo: bestPoint };
    }
  }

  const decimals = stepDecimals(safeStep);
  const steppedRaw = min + Math.round((clamped - min) / safeStep) * safeStep;
  const stepped = clampNumber(
    decimals > 0 ? Number(steppedRaw.toFixed(decimals)) : Math.round(steppedRaw),
    min,
    max,
  );
  return { value: stepped, snappedTo: null };
}

/**
 * Computes `[0, 100]` track fill percentage for a slider value.
 */
export function sliderProgressPercent(value: number, min: number, max: number): number {
  if (max <= min || !Number.isFinite(value)) return 0;
  return clampNumber(((value - min) / (max - min)) * 100, 0, 100);
}

/**
 * iOS 26 Liquid Glass capsule slider with elastic press-expansion into a translucent glass lens,
 * magnetic snap points with deduplicated haptic ticks, custom track content support, and full
 * native range keyboard accessibility.
 */
export function LiquidGlassSlider({
  id,
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
  ariaLabel,
  ariaValueText,
  disabled = false,
  className,
  trackContent,
  snapPoints,
  disableHaptics = false,
}: LiquidGlassSliderProps) {
  const autoId = useId();
  const inputId = id ?? `lg-slider-${autoId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { prefs } = useAppPreferences();
  const reduceMotion = useReducedMotion();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);

  const latestValueRef = useRef(value);
  latestValueRef.current = value;
  const dragPointerIdRef = useRef<number | null>(null);
  const lastSnappedValueRef = useRef<number | null>(null);
  const lastSnapHapticAtRef = useRef<number>(0);

  const validSnapPoints = useMemo(
    () =>
      (snapPoints ?? []).filter(
        (point) => Number.isFinite(point.value) && point.value >= min && point.value <= max,
      ),
    [snapPoints, min, max],
  );

  const percent = sliderProgressPercent(value, min, max);
  const activeSnap = useMemo(() => {
    for (const point of validSnapPoints) {
      if (Math.abs(point.value - value) <= Math.max(step * 0.5, 0.001)) {
        return point;
      }
    }
    return null;
  }, [validSnapPoints, value, step]);

  const computeFromClientX = useCallback(
    (clientX: number): SliderSnapResult => {
      const track = trackRef.current;
      if (!track || max <= min) {
        return { value: latestValueRef.current, snappedTo: null };
      }
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) {
        return { value: latestValueRef.current, snappedTo: null };
      }
      const ratio = clampNumber((clientX - rect.left) / rect.width, 0, 1);
      const raw = min + ratio * (max - min);
      return resolveSliderSnap(raw, min, max, step, validSnapPoints);
    },
    [min, max, step, validSnapPoints],
  );

  const applyResolved = useCallback(
    (resolved: SliderSnapResult, allowHaptic: boolean) => {
      if (allowHaptic && !disableHaptics) {
        if (resolved.snappedTo) {
          const snappedVal = resolved.snappedTo.value;
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (
            lastSnappedValueRef.current !== snappedVal &&
            now - lastSnapHapticAtRef.current >= SNAP_HAPTIC_DEDUPE_MS
          ) {
            lastSnappedValueRef.current = snappedVal;
            lastSnapHapticAtRef.current = now;
            glassHaptics.selection({ frequent: true });
          }
        } else {
          lastSnappedValueRef.current = null;
        }
      }
      if (resolved.value !== latestValueRef.current) {
        latestValueRef.current = resolved.value;
        onChange(resolved.value);
      }
    },
    [disableHaptics, onChange],
  );

  useEffect(() => {
    return () => {
      dragPointerIdRef.current = null;
    };
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return;
    event.stopPropagation();
    dragPointerIdRef.current = event.pointerId;
    lastSnappedValueRef.current = activeSnap ? activeSnap.value : null;
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Fallback safely when pointer capture is unavailable
    }
    const resolved = computeFromClientX(event.clientX);
    applyResolved(resolved, true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || dragPointerIdRef.current !== event.pointerId) return;
    event.stopPropagation();
    const resolved = computeFromClientX(event.clientX);
    applyResolved(resolved, true);
  };

  const finishPointerDrag = (event: PointerEvent<HTMLDivElement>, shouldCommit: boolean) => {
    if (dragPointerIdRef.current !== event.pointerId) return;
    dragPointerIdRef.current = null;
    lastSnappedValueRef.current = null;
    setDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore already-released capture
    }
    if (shouldCommit) {
      onCommit?.(latestValueRef.current);
    }
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (disabled) return;
    const next = event.currentTarget.valueAsNumber;
    if (!Number.isFinite(next)) return;
    const clamped = clampNumber(next, min, max);
    latestValueRef.current = clamped;
    onChange(clamped);
  };

  const handleInputKeyUp = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'Home' ||
      event.key === 'End' ||
      event.key === 'PageUp' ||
      event.key === 'PageDown'
    ) {
      onCommit?.(latestValueRef.current);
    }
  };

  const springTransition = reduceMotion ? { duration: 0.01 } : GLASS_SPRING;
  const hasCustomTrack = Boolean(trackContent);
  const glassActive = prefs.glassEnabled;

  return (
    <div
      className={[
        'lg-slider',
        hasCustomTrack ? 'has-custom-track' : '',
        dragging ? 'is-dragging' : '',
        focused ? 'is-focused' : '',
        disabled ? 'is-disabled' : '',
        activeSnap ? 'is-snapped' : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-dragging={dragging ? 'true' : undefined}
      data-snapped={activeSnap ? 'true' : undefined}
      style={{ '--lg-slider-pct': `${percent.toFixed(3)}%` } as CSSProperties}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishPointerDrag(event, true)}
      onPointerCancel={(event) => finishPointerDrag(event, false)}
      onLostPointerCapture={(event) => finishPointerDrag(event, true)}
    >
      <input
        ref={inputRef}
        id={inputId}
        className="lg-slider-native-input"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-valuetext={ariaValueText}
        onChange={handleInputChange}
        onKeyUp={handleInputKeyUp}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          onCommit?.(latestValueRef.current);
        }}
      />

      <div ref={trackRef} className="lg-slider-track" aria-hidden="true">
        {hasCustomTrack ? (
          <div className="lg-slider-custom-track">{trackContent}</div>
        ) : (
          <div className="lg-slider-fill" style={{ width: `${percent.toFixed(3)}%` }} />
        )}

        {validSnapPoints.length > 0 && (
          <div className="lg-slider-ticks">
            {validSnapPoints.map((point, index) => {
              const tickPct = sliderProgressPercent(point.value, min, max);
              const hit = activeSnap !== null && Math.abs(activeSnap.value - point.value) <= 0.001;
              return (
                <span
                  key={`${point.value}-${index}`}
                  className={`lg-slider-tick${hit ? ' is-active' : ''}`}
                  style={{ left: `${tickPct.toFixed(3)}%` }}
                />
              );
            })}
          </div>
        )}
      </div>

      <div
        className="lg-slider-thumb-anchor"
        style={{ left: `${percent.toFixed(3)}%` }}
        aria-hidden="true"
      >
        <motion.span
          className="lg-slider-thumb-rest"
          initial={false}
          animate={
            dragging
              ? { scale: glassActive ? 1.18 : 1.06, opacity: glassActive ? 0 : 0 }
              : { scale: 1, opacity: 1 }
          }
          transition={springTransition}
        />
        <motion.span
          className="lg-slider-thumb-lens"
          initial={false}
          animate={
            dragging
              ? { scaleX: 1, scaleY: 1, opacity: 1 }
              : { scaleX: 0.54, scaleY: 0.82, opacity: 0 }
          }
          transition={springTransition}
        >
          <span className="lg-slider-thumb-lens-rim" />
          <span className="lg-slider-thumb-lens-core" />
        </motion.span>
      </div>
    </div>
  );
}
