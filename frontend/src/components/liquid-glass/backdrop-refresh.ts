import {
  notifyGlassBackdropChanged,
  notifyGlassMotion,
  settleGlassMotion,
} from './engine';

export const MAP_BACKDROP_SETTLE_DELAYS = [180, 450] as const;

/**
 * Coordinate backdrop refreshes with the E0 motion-freeze window:
 * - While a sheet or map is moving (`move`), keep the WebGL2 glass engine paused instead of
 *   re-drawing at 30 Hz. Sheet motion (`settleDelays.length === 0 && !sceneChanged`) also
 *   enables Level-2 canvas degradation so moving hosts avoid GPU canvas compositing overhead.
 * - On `settle`, release the motion window cleanly and perform the post-settle refresh(es).
 */
export function createGlassBackdropRefresh(settleDelays: readonly number[] = [], sceneChanged = false) {
  const settleTimers = new Set<number>();
  const isSheetMotion = settleDelays.length === 0 && !sceneChanged;

  const cancelSettled = () => {
    for (const timer of settleTimers) window.clearTimeout(timer);
    settleTimers.clear();
  };
  const cancel = () => {
    cancelSettled();
  };
  const repaintSettled = () => notifyGlassBackdropChanged({ includeAround: true, sceneChanged });

  return {
    move: () => {
      cancelSettled();
      notifyGlassMotion({ degradeCanvas: isSheetMotion, sceneChanged });
    },
    settle: () => {
      cancel();
      const handledByMotionRelease = settleGlassMotion({
        sceneChanged,
        includeAround: true,
      });
      if (!handledByMotionRelease) {
        repaintSettled();
      }
      for (const delay of settleDelays) {
        const timer = window.setTimeout(() => {
          settleTimers.delete(timer);
          repaintSettled();
        }, delay);
        settleTimers.add(timer);
      }
    },
    cancel,
  };
}
