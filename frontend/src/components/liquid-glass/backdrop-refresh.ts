import {
  notifyGlassBackdropChanged,
  notifyGlassMotion,
  settleGlassMotion,
} from './engine';

const MOTION_INTERVAL = 1000 / 30;
export const MAP_BACKDROP_SETTLE_DELAYS = [180, 450] as const;

/**
 * Coordinate backdrop refreshes during map and sheet motion:
 * - When `sceneChanged === true` (map pan/zoom/rotate), throttle live glass backdrop updates
 *   to 30 Hz (including the trailing frame) so sharedScene glass refracts the map smoothly
 *   in real time without freezing the WebGL2 engine.
 * - When `sceneChanged === false` (sheet drag/settle), arm sheet motion degradation for
 *   large CSS frost layers while keeping sharedScene WebGL2 glass alive, and settle cleanly
 *   once the sheet comes to rest.
 */
export function createGlassBackdropRefresh(settleDelays: readonly number[] = [], sceneChanged = false) {
  let lastMotion = -Infinity;
  let motionTimer: number | undefined;
  const settleTimers = new Set<number>();
  const isSheetMotion = settleDelays.length === 0 && !sceneChanged;

  const cancelSettled = () => {
    for (const timer of settleTimers) window.clearTimeout(timer);
    settleTimers.clear();
  };
  const cancel = () => {
    window.clearTimeout(motionTimer);
    motionTimer = undefined;
    lastMotion = -Infinity;
    cancelSettled();
  };
  const repaintMoving = () => {
    motionTimer = undefined;
    lastMotion = performance.now();
    notifyGlassBackdropChanged({ sceneChanged });
  };
  const repaintSettled = () => notifyGlassBackdropChanged({ includeAround: true, sceneChanged });

  return {
    move: () => {
      cancelSettled();
      if (sceneChanged) {
        const wait = MOTION_INTERVAL - (performance.now() - lastMotion);
        if (wait <= 0) {
          window.clearTimeout(motionTimer);
          motionTimer = undefined;
          repaintMoving();
        } else if (motionTimer === undefined) {
          motionTimer = window.setTimeout(repaintMoving, Math.ceil(wait));
        }
        return;
      }
      notifyGlassMotion({ degradeCanvas: isSheetMotion, sceneChanged: false });
    },
    settle: () => {
      cancel();
      if (sceneChanged) {
        repaintSettled();
      } else {
        const handledByMotionRelease = settleGlassMotion({
          sceneChanged,
          includeAround: true,
        });
        if (!handledByMotionRelease) {
          repaintSettled();
        }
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
