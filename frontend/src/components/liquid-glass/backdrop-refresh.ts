import { notifyGlassBackdropChanged } from './engine';

const MOTION_INTERVAL = 1000 / 30;
export const MAP_BACKDROP_SETTLE_DELAYS = [180, 450] as const;

/** Sample motion at most 30 times a second, including the last update of a burst. */
export function createGlassBackdropRefresh(settleDelays: readonly number[] = [], sceneChanged = false) {
  let lastMotion = -Infinity;
  let motionTimer: number | undefined;
  const settleTimers = new Set<number>();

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
      const wait = MOTION_INTERVAL - (performance.now() - lastMotion);
      if (wait <= 0) {
        window.clearTimeout(motionTimer);
        repaintMoving();
      } else if (motionTimer === undefined) {
        motionTimer = window.setTimeout(repaintMoving, Math.ceil(wait));
      }
    },
    settle: () => {
      cancel();
      repaintSettled();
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
