// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLocalAmapKeys,
  hasExplicitlyClearedAmapKeys,
  hasLocalAmapJsKey,
  loadLocalAmapConfig,
  resetLocalAmapConfig,
  saveLocalAmapConfig,
} from '../src/local/amapKeys';
import { getLoadedAmapCacheKey, loadAmapSdk, resetAmapSdkCache } from '../src/local/amapSdk';
import {
  getLocalMapEngineStatus,
  localStore,
  setCachedServerMapConfig,
} from '../src/local/localStore';
import { installMemoryLocalStorage } from './testHelpers';

describe('amapKeys, amapSdk hot-reload, and mapConfig (CD-12 + A1 Demo)', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    resetLocalAmapConfig();
    setCachedServerMapConfig(null);
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    resetAmapSdkCache();
    vi.unstubAllEnvs();
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).document;
  });

  it('distinguishes unconfigured state from explicitly cleared keys even when build env keys exist', () => {
    vi.stubEnv('VITE_AMAP_WEB_JS_KEY', 'env-js-key-123');
    vi.stubEnv('VITE_AMAP_WEB_JS_SECURITY_CODE', 'env-sec-456');
    vi.stubEnv('VITE_AMAP_WEB_SERVICE_KEY', 'env-web-789');

    // Unconfigured: falls back to build-time env defaults
    const initial = loadLocalAmapConfig();
    expect(initial.webJsKey).toBe('env-js-key-123');
    expect(initial.securityJsCode).toBe('env-sec-456');
    expect(initial.webServiceKey).toBe('env-web-789');
    expect(hasLocalAmapJsKey()).toBe(true);
    expect(hasExplicitlyClearedAmapKeys()).toBe(false);

    // Explicit clear via saveLocalAmapConfig({ webJsKey: '', ... }) (AmapKeyGuideModal clear path)
    saveLocalAmapConfig({
      webJsKey: '',
      securityJsCode: '',
      webServiceKey: '',
      preferredEngine: 'auto',
    });

    const afterClear = loadLocalAmapConfig();
    expect(afterClear.webJsKey).toBe('');
    expect(afterClear.securityJsCode).toBe('');
    expect(afterClear.webServiceKey).toBe('');
    expect(hasLocalAmapJsKey()).toBe(false);
    expect(hasExplicitlyClearedAmapKeys()).toBe(true);

    // Re-entering fresh user keys restores Amap availability and clears cleared-flag
    saveLocalAmapConfig({
      webJsKey: 'user-byo-key',
      securityJsCode: 'user-byo-sec',
    });
    const afterByo = loadLocalAmapConfig();
    expect(afterByo.webJsKey).toBe('user-byo-key');
    expect(afterByo.securityJsCode).toBe('user-byo-sec');
    expect(hasLocalAmapJsKey()).toBe(true);
    expect(hasExplicitlyClearedAmapKeys()).toBe(false);

    // clearLocalAmapKeys helper also persists cleared state across reloads
    clearLocalAmapKeys({ preferredEngine: 'open' });
    const afterHelper = loadLocalAmapConfig();
    expect(afterHelper.webJsKey).toBe('');
    expect(afterHelper.securityJsCode).toBe('');
    expect(afterHelper.preferredEngine).toBe('open');
    expect(hasExplicitlyClearedAmapKeys()).toBe(true);
  });

  it('persists preferredEngine="open" without overriding and supports BYO Amap switching', async () => {
    // 1. Clean public Web Demo default: true open-source map, no misleading names
    const defaultCfg = await localStore.getMapConfig();
    expect(defaultCfg.sdk).toBeNull();
    expect(defaultCfg.baseMap.id).toBe('open-freemap');
    expect(defaultCfg.baseMap.name).not.toContain('开源免费底图（WGS84）');
    expect(defaultCfg.satelliteLayers).toEqual([]);
    expect(JSON.stringify(defaultCfg)).not.toContain('Esri 免费卫星影像');
    expect(defaultCfg.placeSearchAvailable).toBe(false);
    expect(defaultCfg.reverseGeocodeAvailable).toBe(false);

    // 2. Visitor configures own Amap Key -> switches immediately to Amap
    saveLocalAmapConfig({
      webJsKey: 'visitor-amap-key',
      securityJsCode: 'visitor-amap-sec',
      preferredEngine: 'auto',
    });
    const byoCfg = await localStore.getMapConfig();
    expect(byoCfg.sdk?.key).toBe('visitor-amap-key');
    expect(byoCfg.baseMap.id).toBe('amap-vector');
    expect(byoCfg.placeSearchAvailable).toBe(true);
    expect(byoCfg.reverseGeocodeAvailable).toBe(true);

    // 3. User pins engine to open map while keeping keys -> stays on open map
    saveLocalAmapConfig({ preferredEngine: 'open' });
    const pinnedOpen = await localStore.getMapConfig();
    expect(pinnedOpen.sdk).toBeNull();
    expect(pinnedOpen.baseMap.id).toBe('open-freemap');
    expect(pinnedOpen.placeSearchAvailable).toBe(false);
    expect(pinnedOpen.reverseGeocodeAvailable).toBe(true);
    expect(getLocalMapEngineStatus().activeEngine).toBe('open');

    // 4. User forces "amap" without keys -> safe fallback with missingForcedAmapKey diagnostic
    clearLocalAmapKeys({ preferredEngine: 'amap' });
    const forcedMissing = await localStore.getMapConfig();
    expect(forcedMissing.sdk).toBeNull();
    expect(forcedMissing.reverseGeocodeAvailable).toBe(false);
    const status = getLocalMapEngineStatus();
    expect(status.preferredEngine).toBe('amap');
    expect(status.activeEngine).toBe('open');
    expect(status.missingForcedAmapKey).toBe(true);
  });

  it('enables both place search and address lookup with the hosted JS SDK', async () => {
    setCachedServerMapConfig({
      mode: 'live',
      baseMap: { id: 'amap', name: '高德地图', kind: 'vector', coordinateSystem: 'GCJ02' },
      satelliteLayers: [],
      sdk: { version: '2.0', key: 'server-js-key', securityProxyPath: '/_AMapService' },
      placeSearchAvailable: true,
      reverseGeocodeAvailable: true,
      duplicateRadiusMeters: 250,
    });

    const cfg = await localStore.getMapConfig();
    expect(cfg.sdk?.key).toBe('server-js-key');
    expect(cfg.placeSearchAvailable).toBe(true);
    expect(cfg.reverseGeocodeAvailable).toBe(true);

    // Explicit clear should also stop falling back to cached server SDK
    clearLocalAmapKeys({ preferredEngine: 'auto' });
    const afterClear = await localStore.getMapConfig();
    expect(afterClear.sdk).toBeNull();
    expect(afterClear.baseMap.id).toBe('open-freemap');
    expect(afterClear.placeSearchAvailable).toBe(false);
    expect(afterClear.reverseGeocodeAvailable).toBe(false);
  });

  it('hot-reloads AMap JS SDK script and security config when key or securityJsCode changes', async () => {
    const appendedScripts: Array<{
      src: string;
      async: boolean;
      removed: boolean;
      attrs: Record<string, string>;
      onload?: () => void;
      onerror?: () => void;
      setAttribute: (k: string, v: string) => void;
      remove: () => void;
    }> = [];

    const mockWindow: Record<string, unknown> = {
      location: { origin: 'https://demo.example.com' },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };

    let shouldFailNext = false;
    const mockDocument = {
      createElement: () => {
        const script = {
          src: '',
          async: false,
          removed: false,
          attrs: {} as Record<string, string>,
          onload: undefined as (() => void) | undefined,
          onerror: undefined as (() => void) | undefined,
          setAttribute(k: string, v: string) {
            script.attrs[k] = v;
          },
          remove() {
            script.removed = true;
          },
        };
        return script;
      },
      querySelectorAll: () => appendedScripts.filter((s) => !s.removed),
      head: {
        appendChild: (script: (typeof appendedScripts)[number]) => {
          appendedScripts.push(script);
          queueMicrotask(() => {
            if (shouldFailNext) {
              shouldFailNext = false;
              script.onerror?.();
            } else {
              mockWindow.AMap = { loadedFromSrc: script.src };
              script.onload?.();
            }
          });
        },
      },
    };

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true, writable: true });

    // Load Key A
    saveLocalAmapConfig({ webJsKey: 'key-A', securityJsCode: 'sec-A' });
    const amapA = await loadAmapSdk({ version: '2.0', key: 'key-A', securityProxyPath: '/_AMapService' });
    expect(amapA.loadedFromSrc).toContain('key=key-A');
    expect(mockWindow._AMapSecurityConfig).toEqual({ securityJsCode: 'sec-A' });
    expect(appendedScripts).toHaveLength(1);
    expect(getLoadedAmapCacheKey()).toContain('key-A');

    // Same key + same security code reuses cache without re-injecting script
    const amapA2 = await loadAmapSdk({ version: '2.0', key: 'key-A', securityProxyPath: '/_AMapService' });
    expect(amapA2).toBe(amapA);
    expect(appendedScripts).toHaveLength(1);

    // Hot-reload when securityJsCode changes for the same key
    saveLocalAmapConfig({ webJsKey: 'key-A', securityJsCode: 'sec-A-fixed' });
    const amapAFixed = await loadAmapSdk({ version: '2.0', key: 'key-A', securityProxyPath: '/_AMapService' });
    expect(appendedScripts).toHaveLength(2);
    expect(appendedScripts[0].removed).toBe(true);
    expect(mockWindow._AMapSecurityConfig).toEqual({ securityJsCode: 'sec-A-fixed' });
    expect(amapAFixed.loadedFromSrc).toContain('key=key-A');

    // Hot-reload when switching to Key B
    saveLocalAmapConfig({ webJsKey: 'key-B', securityJsCode: 'sec-B' });
    const amapB = await loadAmapSdk({ version: '2.0', key: 'key-B', securityProxyPath: '/_AMapService' });
    expect(appendedScripts).toHaveLength(3);
    expect(appendedScripts[1].removed).toBe(true);
    expect(amapB.loadedFromSrc).toContain('key=key-B');
    expect(mockWindow._AMapSecurityConfig).toEqual({ securityJsCode: 'sec-B' });

    // Error cleans up cache & failed script so subsequent retry succeeds
    resetAmapSdkCache();
    shouldFailNext = true;
    await expect(
      loadAmapSdk({ version: '2.0', key: 'key-B', securityProxyPath: '/_AMapService' }),
    ).rejects.toThrow('加载失败');
    expect(appendedScripts[3].removed).toBe(true);

    const retried = await loadAmapSdk({ version: '2.0', key: 'key-B', securityProxyPath: '/_AMapService' });
    expect(retried.loadedFromSrc).toContain('key=key-B');
  });
});
