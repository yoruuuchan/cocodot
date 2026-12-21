// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react';
import type { RouteMode } from '../api/types';

export type ThemePreference = 'auto' | 'akari' | 'yoru';
export type CoordFormatPreference = 'gcj02' | 'wgs84';
export type NavAppPreference = 'amap' | 'baidu' | 'google' | 'tencent' | 'apple';

export interface AppPreferences {
  themeMode: ThemePreference;
  glassEnabled: boolean;
  defaultRouteMode: RouteMode;
  coordFormat: CoordFormatPreference;
  navApp: NavAppPreference;
  autoLocateOnStart: boolean;
  autoCheckUpdates: boolean;
}

interface StoredAppPreferences extends Partial<AppPreferences> {
  prefsVersion?: number;
}

const PREFS_KEY = 'urbex-app-preferences-v1';
const PREFS_EVENT = 'urbex-app-preferences-changed';
const CURRENT_PREFS_VERSION = 2;

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  themeMode: 'auto',
  glassEnabled: true,
  defaultRouteMode: 'transit',
  coordFormat: 'gcj02',
  navApp: 'amap',
  autoLocateOnStart: true,
  autoCheckUpdates: true,
};

function emitChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PREFS_EVENT));
  }
}

function isThemePref(value: unknown): value is ThemePreference {
  return value === 'auto' || value === 'akari' || value === 'yoru';
}

function isRouteMode(value: unknown): value is RouteMode {
  return value === 'transit' || value === 'walking' || value === 'driving';
}

function isCoordFormat(value: unknown): value is CoordFormatPreference {
  return value === 'gcj02' || value === 'wgs84';
}

function isNavApp(value: unknown): value is NavAppPreference {
  return (
    value === 'amap' ||
    value === 'baidu' ||
    value === 'google' ||
    value === 'tencent' ||
    value === 'apple'
  );
}

export function loadAppPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredAppPreferences;
      const needsAutoLocateMigration =
        typeof parsed.prefsVersion !== 'number' || parsed.prefsVersion < CURRENT_PREFS_VERSION;
      const resolved: AppPreferences = {
        themeMode: isThemePref(parsed.themeMode) ? parsed.themeMode : DEFAULT_APP_PREFERENCES.themeMode,
        glassEnabled:
          typeof parsed.glassEnabled === 'boolean'
            ? parsed.glassEnabled
            : DEFAULT_APP_PREFERENCES.glassEnabled,
        defaultRouteMode: isRouteMode(parsed.defaultRouteMode)
          ? parsed.defaultRouteMode
          : DEFAULT_APP_PREFERENCES.defaultRouteMode,
        coordFormat: isCoordFormat(parsed.coordFormat)
          ? parsed.coordFormat
          : DEFAULT_APP_PREFERENCES.coordFormat,
        navApp: isNavApp(parsed.navApp) ? parsed.navApp : DEFAULT_APP_PREFERENCES.navApp,
        autoLocateOnStart: needsAutoLocateMigration
          ? true
          : typeof parsed.autoLocateOnStart === 'boolean'
            ? parsed.autoLocateOnStart
            : DEFAULT_APP_PREFERENCES.autoLocateOnStart,
        autoCheckUpdates:
          typeof parsed.autoCheckUpdates === 'boolean'
            ? parsed.autoCheckUpdates
            : DEFAULT_APP_PREFERENCES.autoCheckUpdates,
      };
      if (needsAutoLocateMigration) {
        try {
          localStorage.setItem(
            PREFS_KEY,
            JSON.stringify({ ...resolved, prefsVersion: CURRENT_PREFS_VERSION }),
          );
        } catch {
          // Ignore storage quota errors during one-time migration.
        }
      }
      return resolved;
    }
  } catch {
    // ignore storage failures
  }
  return { ...DEFAULT_APP_PREFERENCES };
}

export function saveAppPreferences(patch: Partial<AppPreferences>): AppPreferences {
  const next: AppPreferences = {
    ...loadAppPreferences(),
    ...patch,
  };
  try {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ ...next, prefsVersion: CURRENT_PREFS_VERSION }),
    );
  } catch {
    // ignore storage quota errors
  }
  emitChange();
  return next;
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveTheme(mode: ThemePreference, systemPrefersDark: boolean): 'akari' | 'yoru' {
  if (mode === 'akari' || mode === 'yoru') return mode;
  return systemPrefersDark ? 'yoru' : 'akari';
}

export function useAppPreferences() {
  const [prefs, setPrefs] = useState<AppPreferences>(() => loadAppPreferences());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => getSystemPrefersDark());

  useEffect(() => {
    const sync = () => setPrefs(loadAppPreferences());
    window.addEventListener(PREFS_EVENT, sync);
    window.addEventListener('storage', sync);

    const mq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const onSchemeChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq?.addEventListener?.('change', onSchemeChange);

    return () => {
      window.removeEventListener(PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
      mq?.removeEventListener?.('change', onSchemeChange);
    };
  }, []);

  const updatePreferences = useCallback((patch: Partial<AppPreferences>) => {
    const next = saveAppPreferences(patch);
    setPrefs(next);
    return next;
  }, []);

  const resolvedTheme = resolveTheme(prefs.themeMode, systemPrefersDark);

  return {
    prefs,
    resolvedTheme,
    systemPrefersDark,
    updatePreferences,
  };
}
