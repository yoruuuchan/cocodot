// SPDX-License-Identifier: AGPL-3.0-only
import { Capacitor } from '@capacitor/core';

export type PreferredMapEngine = 'auto' | 'open' | 'amap';

export interface LocalAmapConfig {
  webJsKey: string;
  securityJsCode: string;
  webServiceKey: string;
  preferredEngine: PreferredMapEngine;
  remoteGatewayUrl: string;
}

interface StoredAmapConfig extends Partial<LocalAmapConfig> {
  webJsKeyCleared?: boolean;
  securityJsCodeCleared?: boolean;
  webServiceKeyCleared?: boolean;
}

const STORAGE_KEY = 'urbex-local-amap-config-v1';

function getDefaultRemoteGateway(): string {
  return (
    (import.meta.env.VITE_GATEWAY_URL as string | undefined)?.trim() ||
    'https://urbex.yoru-and-akari.dev'
  );
}

function getEnvDefaults(): LocalAmapConfig {
  return {
    webJsKey: (import.meta.env.VITE_AMAP_WEB_JS_KEY as string | undefined)?.trim() || '',
    securityJsCode:
      (import.meta.env.VITE_AMAP_WEB_JS_SECURITY_CODE as string | undefined)?.trim() || '',
    webServiceKey: (import.meta.env.VITE_AMAP_WEB_SERVICE_KEY as string | undefined)?.trim() || '',
    preferredEngine: 'auto',
    remoteGatewayUrl: getDefaultRemoteGateway(),
  };
}

function readStoredRaw(): StoredAmapConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as StoredAmapConfig;
  } catch {
    return null;
  }
}

function resolveKeyField(
  storedValue: unknown,
  explicitlyCleared: boolean | undefined,
  envDefault: string,
): string {
  if (explicitlyCleared === true) return '';
  // Any stored string (including "") represents an explicit user value rather than unconfigured.
  if (typeof storedValue === 'string') return storedValue.trim();
  return envDefault;
}

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function loadLocalAmapConfig(): LocalAmapConfig {
  const defaults = getEnvDefaults();
  const parsed = readStoredRaw();
  if (!parsed) return defaults;

  return {
    webJsKey: resolveKeyField(parsed.webJsKey, parsed.webJsKeyCleared, defaults.webJsKey),
    securityJsCode: resolveKeyField(
      parsed.securityJsCode,
      parsed.securityJsCodeCleared,
      defaults.securityJsCode,
    ),
    webServiceKey: resolveKeyField(
      parsed.webServiceKey,
      parsed.webServiceKeyCleared,
      defaults.webServiceKey,
    ),
    preferredEngine:
      parsed.preferredEngine === 'open' || parsed.preferredEngine === 'amap'
        ? parsed.preferredEngine
        : 'auto',
    remoteGatewayUrl:
      typeof parsed.remoteGatewayUrl === 'string' && parsed.remoteGatewayUrl.trim()
        ? parsed.remoteGatewayUrl.trim().replace(/\/+$/, '')
        : defaults.remoteGatewayUrl,
  };
}

export function saveLocalAmapConfig(next: Partial<LocalAmapConfig>): LocalAmapConfig {
  const prevRaw = readStoredRaw();
  const current = loadLocalAmapConfig();
  const merged: LocalAmapConfig = {
    ...current,
    ...next,
  };
  merged.webJsKey = merged.webJsKey.trim();
  merged.securityJsCode = merged.securityJsCode.trim();
  merged.webServiceKey = merged.webServiceKey.trim();
  merged.preferredEngine =
    merged.preferredEngine === 'open' || merged.preferredEngine === 'amap'
      ? merged.preferredEngine
      : 'auto';
  merged.remoteGatewayUrl = (merged.remoteGatewayUrl || getDefaultRemoteGateway())
    .trim()
    .replace(/\/+$/, '');

  const toStore: StoredAmapConfig = {
    ...merged,
    webJsKeyCleared:
      next.webJsKey !== undefined
        ? merged.webJsKey === ''
        : Boolean(prevRaw?.webJsKeyCleared && merged.webJsKey === ''),
    securityJsCodeCleared:
      next.securityJsCode !== undefined
        ? merged.securityJsCode === ''
        : Boolean(prevRaw?.securityJsCodeCleared && merged.securityJsCode === ''),
    webServiceKeyCleared:
      next.webServiceKey !== undefined
        ? merged.webServiceKey === ''
        : Boolean(prevRaw?.webServiceKeyCleared && merged.webServiceKey === ''),
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
  } catch {
    // ignore storage quota errors
  }
  return merged;
}

/**
 * Explicitly clear all stored Amap keys so build-time env defaults do not backfill them.
 */
export function clearLocalAmapKeys(
  options: { preferredEngine?: PreferredMapEngine } = {},
): LocalAmapConfig {
  return saveLocalAmapConfig({
    webJsKey: '',
    securityJsCode: '',
    webServiceKey: '',
    ...(options.preferredEngine ? { preferredEngine: options.preferredEngine } : {}),
  });
}

/**
 * Remove stored config completely, returning to the initial unconfigured state.
 */
export function resetLocalAmapConfig(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Report whether the user explicitly cleared their local Amap JS credentials.
 */
export function hasExplicitlyClearedAmapKeys(): boolean {
  const parsed = readStoredRaw();
  if (!parsed) return false;
  const webJsCleared =
    parsed.webJsKeyCleared === true ||
    (typeof parsed.webJsKey === 'string' && parsed.webJsKey.trim() === '');
  const securityCleared =
    parsed.securityJsCodeCleared === true ||
    (typeof parsed.securityJsCode === 'string' && parsed.securityJsCode.trim() === '');
  return (webJsCleared || securityCleared) && !hasLocalAmapJsKey();
}

export function hasLocalAmapJsKey(cfg: LocalAmapConfig = loadLocalAmapConfig()): boolean {
  return Boolean(cfg.webJsKey && cfg.securityJsCode);
}

export function hasLocalAmapWebServiceKey(cfg: LocalAmapConfig = loadLocalAmapConfig()): boolean {
  return Boolean(cfg.webServiceKey);
}

/**
 * Resolve remote gateway base URL for stateless endpoints (/api/v1/feedback, /api/v1/links/parse).
 * - Native Android APK: calls configured remoteGatewayUrl (default https://urbex.yoru-and-akari.dev)
 * - Web browser: uses same-origin ('') so online Demo & local dev proxy seamlessly
 */
export function resolveGatewayBaseUrl(): string {
  if (isNativeApp()) {
    return loadLocalAmapConfig().remoteGatewayUrl || getDefaultRemoteGateway();
  }
  return '';
}
