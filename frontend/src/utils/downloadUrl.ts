// SPDX-License-Identifier: AGPL-3.0-only
import { isNativeApp } from '../local/amapKeys';

const OFFICIAL_DOWNLOAD_PAGE_URL = 'https://urbex.yoru-and-akari.dev/download/';

export function resolveDownloadPageUrl(): string {
  const envGateway = (import.meta.env.VITE_GATEWAY_URL as string | undefined)
    ?.trim()
    .replace(/\/+$/, '');
  if (envGateway) {
    return `${envGateway}/download/`;
  }
  if (isNativeApp()) {
    return OFFICIAL_DOWNLOAD_PAGE_URL;
  }
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
    return `${window.location.origin}${base}/download/`;
  }
  return OFFICIAL_DOWNLOAD_PAGE_URL;
}
