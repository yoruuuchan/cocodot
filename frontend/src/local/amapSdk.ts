// SPDX-License-Identifier: AGPL-3.0-only
import type { AmapSdk } from '../api/types';
import { loadLocalAmapConfig } from './amapKeys';

declare global {
  interface Window {
    _AMapSecurityConfig?: {
      serviceHost?: string;
      securityJsCode?: string;
    };
    AMap?: any;
  }
}

const AMAP_SCRIPT_ATTR = 'data-cocodot-amap-sdk';
const sdkLoadCache = new Map<string, Promise<any>>();
let loadedCacheKey: string | null = null;
let loadedScriptEl: HTMLScriptElement | null = null;

function removeInjectedAmapScripts(): void {
  if (loadedScriptEl) {
    loadedScriptEl.remove();
    loadedScriptEl = null;
  }
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    const scripts = document.querySelectorAll(
      `script[${AMAP_SCRIPT_ATTR}="1"], script[src*="webapi.amap.com/maps"]`,
    );
    scripts.forEach((node) => node.remove());
  }
}

/**
 * Clear cached AMap SDK state, injected script tags, and global window handles.
 * Required when switching AMap keys/security codes at runtime or retrying after network loss.
 */
export function resetAmapSdkCache(): void {
  sdkLoadCache.clear();
  loadedCacheKey = null;
  removeInjectedAmapScripts();
  if (typeof window !== 'undefined') {
    try {
      delete window.AMap;
    } catch {
      window.AMap = undefined;
    }
    try {
      delete window._AMapSecurityConfig;
    } catch {
      window._AMapSecurityConfig = undefined;
    }
  }
}

export function getLoadedAmapCacheKey(): string | null {
  return loadedCacheKey;
}

export function loadAmapSdk(sdk: AmapSdk): Promise<any> {
  const trimmedKey = sdk.key?.trim() || '';
  if (!trimmedKey) {
    return Promise.reject(new Error('未配置有效的高德 JS API Key'));
  }

  const localCfg = loadLocalAmapConfig();
  const useClientSecurityCode = Boolean(
    localCfg.webJsKey && localCfg.securityJsCode && localCfg.webJsKey === trimmedKey,
  );
  const authSignature = useClientSecurityCode
    ? `direct:${localCfg.securityJsCode}`
    : `proxy:${sdk.securityProxyPath}`;
  const cacheKey = `${sdk.version}:${trimmedKey}:${authSignature}`;

  const existing = sdkLoadCache.get(cacheKey);
  if (existing && (loadedCacheKey === null || loadedCacheKey === cacheKey)) {
    return existing;
  }

  // Hot-reload when key, security code, or proxy mode changed from a previously loaded instance.
  if ((loadedCacheKey !== null && loadedCacheKey !== cacheKey) || sdkLoadCache.size > 0) {
    resetAmapSdkCache();
  }

  let loadFailed = false;
  const promise = new Promise((resolve, reject) => {
    if (window.AMap && loadedCacheKey === cacheKey) {
      resolve(window.AMap);
      return;
    }
    if (window.AMap && loadedCacheKey === null) {
      // Respect externally preloaded AMap globals when no managed script has been injected yet.
      loadedCacheKey = cacheKey;
      resolve(window.AMap);
      return;
    }

    // Use direct client securityJsCode when user configured their own local Key;
    // otherwise use same-origin server security proxy (/_AMapService) for self-hosted deployments.
    if (useClientSecurityCode) {
      window._AMapSecurityConfig = {
        securityJsCode: localCfg.securityJsCode,
      };
    } else if (sdk.securityProxyPath) {
      window._AMapSecurityConfig = {
        serviceHost: `${window.location.origin}${sdk.securityProxyPath}`,
      };
    } else {
      window._AMapSecurityConfig = undefined;
    }

    const script = document.createElement('script');
    const plugins = 'AMap.MarkerCluster';
    script.setAttribute(AMAP_SCRIPT_ATTR, '1');
    script.src = `https://webapi.amap.com/maps?v=${encodeURIComponent(sdk.version)}&key=${encodeURIComponent(trimmedKey)}&plugin=${plugins}`;
    script.async = true;
    loadedScriptEl = script;

    const cleanupFailure = () => {
      loadFailed = true;
      if (loadedScriptEl === script) {
        loadedScriptEl = null;
      }
      script.remove();
      sdkLoadCache.delete(cacheKey);
    };

    const timer = window.setTimeout(() => {
      cleanupFailure();
      reject(new Error('高德 JS SDK 加载超时'));
    }, 10000);

    script.onload = () => {
      window.clearTimeout(timer);
      if (window.AMap) {
        loadedCacheKey = cacheKey;
        resolve(window.AMap);
      } else {
        cleanupFailure();
        reject(new Error('高德 JS SDK 未正确初始化'));
      }
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      cleanupFailure();
      reject(new Error('高德 JS SDK 脚本加载失败'));
    };
    document.head.appendChild(script);
  });

  if (!loadFailed) {
    sdkLoadCache.set(cacheKey, promise);
  }
  return promise;
}
