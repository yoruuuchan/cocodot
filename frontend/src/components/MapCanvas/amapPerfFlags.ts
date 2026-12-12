/**
 * Cross-worker interface contract owned by W2-A (updated per E0 Probe D findings)
 * and consumed by W2-B in AmapView.tsx.
 */
export interface AmapWebglOptions {
  preserveDrawingBuffer: boolean;
}

export function getAmapWebglOptions(glassEnabled: boolean): AmapWebglOptions {
  return {
    preserveDrawingBuffer: glassEnabled,
  };
}
