// SPDX-License-Identifier: AGPL-3.0-only
import { Capacitor, registerPlugin } from '@capacitor/core';

export type AppIconId = 'glass' | 'flat';

export interface AppIconOption {
  id: AppIconId;
  label: string;
  previewSrc: string;
}

export const APP_ICON_OPTIONS: readonly AppIconOption[] = [
  { id: 'glass', label: '玻璃', previewSrc: '/icons/app-icon-glass.png' },
  { id: 'flat', label: '插画', previewSrc: '/icons/app-icon-flat.png' },
] as const;

interface AppIconNativePlugin {
  getIcon(): Promise<{ icon: string; supported?: boolean }>;
  setIcon(options: {
    icon: AppIconId;
  }): Promise<{ icon: string; changed?: boolean; applied?: boolean }>;
}

const AppIconNative = registerPlugin<AppIconNativePlugin>('AppIcon');
const STORAGE_KEY = 'urbex-app-icon-v1';

function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function supportsAppIconSwitch(): boolean {
  return isAndroidNative();
}

function normalizeIconId(value: unknown): AppIconId {
  return value === 'flat' ? 'flat' : 'glass';
}

export function loadStoredAppIcon(): AppIconId {
  if (typeof window === 'undefined') return 'glass';
  try {
    return normalizeIconId(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'glass';
  }
}

function saveStoredAppIcon(icon: AppIconId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, icon);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function applyWebFavicon(icon: AppIconId): void {
  if (typeof document === 'undefined') return;
  const href =
    APP_ICON_OPTIONS.find((item) => item.id === icon)?.previewSrc ?? '/icons/app-icon-glass.png';

  let favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!favicon) {
    favicon = document.createElement('link');
    favicon.rel = 'icon';
    favicon.type = 'image/png';
    document.head.appendChild(favicon);
  }
  favicon.href = href;

  const appleIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (appleIcon) {
    appleIcon.href = href;
  }
}

export function initWebAppIcon(): void {
  if (isAndroidNative()) return;
  applyWebFavicon(loadStoredAppIcon());
}

export async function getActiveAppIcon(): Promise<AppIconId> {
  if (isAndroidNative()) {
    try {
      const res = await AppIconNative.getIcon();
      const resolved = normalizeIconId(res?.icon);
      saveStoredAppIcon(resolved);
      return resolved;
    } catch {
      return loadStoredAppIcon();
    }
  }
  return loadStoredAppIcon();
}

export async function setActiveAppIcon(
  next: AppIconId,
): Promise<{ icon: AppIconId; changed: boolean; nativeApplied: boolean; applied: boolean }> {
  const previous = loadStoredAppIcon();

  if (isAndroidNative()) {
    const res = await AppIconNative.setIcon({ icon: next });
    const resolved = normalizeIconId(res?.icon ?? next);
    saveStoredAppIcon(resolved);
    return {
      icon: resolved,
      changed: res?.changed ?? resolved !== previous,
      nativeApplied: true,
      applied: res?.applied ?? true,
    };
  }

  saveStoredAppIcon(next);
  applyWebFavicon(next);
  return {
    icon: next,
    changed: next !== previous,
    nativeApplied: false,
    applied: true,
  };
}
