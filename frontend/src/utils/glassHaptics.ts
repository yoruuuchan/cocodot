// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';

export type GlassHapticSemantic =
  | 'selection'
  | 'toggleOn'
  | 'toggleOff'
  | 'snap'
  | 'pickup'
  | 'drop'
  | 'confirm'
  | 'reject';

export type FpvHapticCue =
  | 'ignition'
  | 'orbitLock'
  | 'diveSurge'
  | 'cloudGlitch'
  | 'handoffLevel';

interface GlassHapticsNativePlugin {
  trigger(options: { semantic: GlassHapticSemantic; frequent?: boolean }): Promise<void>;
  playFpvCue(options: { cue: FpvHapticCue }): Promise<void>;
  cancelFpv(): Promise<void>;
}

const GlassHapticsNative = registerPlugin<GlassHapticsNativePlugin>('GlassHaptics');

const STORAGE_KEY = 'urbex-haptics-enabled';
const COOLDOWN_MS: Partial<Record<GlassHapticSemantic, number>> = {
  selection: 40,
  snap: 80,
};

function readInitialEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

function writeEnabled(next: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? 'true' : 'false');
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

let enabled = readInitialEnabled();
const listeners = new Set<() => void>();
const lastFiredAt: Partial<Record<GlassHapticSemantic, number>> = {};

function emitChange(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function fireStandard(
  semantic: GlassHapticSemantic,
  frequent = false,
  bypassGuards = false,
): void {
  if (!isAndroidNative()) return;
  if (!bypassGuards && !enabled) return;

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!bypassGuards) {
    const cooldown = COOLDOWN_MS[semantic] ?? 20;
    const prev = lastFiredAt[semantic] ?? -Infinity;
    if (now - prev < cooldown) return;
  }
  lastFiredAt[semantic] = now;

  void GlassHapticsNative.trigger({ semantic, frequent }).catch(() => {
    // Never break UI interactions if the native bridge is unavailable
  });
}

/**
 * Standard GLASS semantic haptics for everyday UI.
 * Silent no-op on Web browsers; routes through Android View.performHapticFeedback on native Android.
 */
export const glassHaptics = {
  isSupported(): boolean {
    return isAndroidNative();
  },

  isEnabled(): boolean {
    return enabled;
  },

  /**
   * Toggle global in-app haptics preference with safe ordering so the switch never mutes itself:
   * - on -> off: play toggleOff first, then persist disabled
   * - off -> on: persist enabled first, then play toggleOn
   */
  setEnabled(next: boolean): void {
    if (enabled === next) return;
    if (next) {
      enabled = true;
      writeEnabled(true);
      fireStandard('toggleOn', false, true);
    } else {
      fireStandard('toggleOff', false, true);
      enabled = false;
      writeEnabled(false);
    }
    emitChange();
  },

  selection(options?: { frequent?: boolean }): void {
    fireStandard('selection', Boolean(options?.frequent));
  },

  toggle(next: boolean): void {
    fireStandard(next ? 'toggleOn' : 'toggleOff');
  },

  snap(): void {
    fireStandard('snap');
  },

  pickup(): void {
    fireStandard('pickup');
  },

  drop(): void {
    fireStandard('drop');
  },

  confirm(): void {
    fireStandard('confirm');
  },

  reject(): void {
    fireStandard('reject');
  },
};

/**
 * Dedicated advanced haptics channel strictly reserved for the FPV / Earth-dive easter egg.
 */
export const fpvHaptics = {
  play(cue: FpvHapticCue): void {
    if (!isAndroidNative() || !enabled) return;
    void GlassHapticsNative.playFpvCue({ cue }).catch(() => {
      // Ignore native bridge failures
    });
  },

  cancel(): void {
    if (!isAndroidNative()) return;
    void GlassHapticsNative.cancelFpv().catch(() => {
      // Ignore native bridge failures
    });
  },
};

export function useGlassHapticsEnabled(): boolean {
  return useSyncExternalStore(subscribe, glassHaptics.isEnabled, () => true);
}
