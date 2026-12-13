// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cross-worker interface contract owned by W2-A (updated per E0 Probe D findings)
 * and consumed by W2-B in AmapView.tsx.
 *
 * E0 Probe D (vivo V2405A / Mali-G925, 3-sample steady-state):
 * - `preserveDrawingBuffer: true` vs `false` showed no measurable `dumpsys meminfo`
 *   Graphics difference (310.3 vs 310.4 MiB, delta +0.1 MiB; PSS 456.2 vs 456.3 MiB),
 *   even though `getContextAttributes()` confirmed the flag toggled cleanly.
 * - Therefore this flag is NOT a VRAM-saving knob; it is kept strictly for semantic
 *   correctness: `true` guarantees the AMap WebGL canvas stays readable by the shared
 *   liquid-glass engine (`texImage2D`), while `false` avoids retaining the drawing
 *   buffer when liquid glass is disabled.
 */
export interface AmapWebglOptions {
  preserveDrawingBuffer: boolean;
}

export function getAmapWebglOptions(glassEnabled: boolean): AmapWebglOptions {
  return {
    preserveDrawingBuffer: glassEnabled,
  };
}
