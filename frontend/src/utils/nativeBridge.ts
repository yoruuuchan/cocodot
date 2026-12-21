// SPDX-License-Identifier: AGPL-3.0-only
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { Clipboard } from '@capacitor/clipboard';
import { Directory, Filesystem } from '@capacitor/filesystem';
import type { PermissionStatus, Position, PositionOptions } from '@capacitor/geolocation';
import { Share } from '@capacitor/share';
import { isNativeApp } from '../local/amapKeys';
import { MAX_EXTERNAL_URL_LENGTH, sanitizeExternalUrl } from '../local/urlSafety';

export interface GallerySaveResult {
  uri: string;
  savedToGallery: boolean;
}

export type DistributionFlavor = 'foss' | 'gms' | 'web';
export type AospPosition = Pick<Position, 'timestamp'> & {
  coords: Pick<Position['coords'], 'latitude' | 'longitude' | 'accuracy'>;
};

interface AospLocationPlugin {
  checkPermissions(): Promise<PermissionStatus>;
  requestPermissions(): Promise<PermissionStatus>;
  getCurrentPosition(options?: PositionOptions): Promise<AospPosition>;
}

export interface AppVersionInfo {
  versionName: string;
  versionCode: number;
  flavor: Exclude<DistributionFlavor, 'web'>;
}

export interface ApkDownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  phase: 'downloading' | 'verifying' | 'ready';
}

export interface ApkDownloadResult {
  fileName: string;
  sizeBytes: number;
  sha256: string;
}

interface CocoDotNativePlugin {
  saveImageToGallery(options: {
    base64: string;
    filename: string;
    mimeType: string;
  }): Promise<GallerySaveResult>;
  getDistributionFlavor(): Promise<{ flavor: Exclude<DistributionFlavor, 'web'> }>;
  getAppVersionInfo(): Promise<AppVersionInfo>;
  canRequestPackageInstalls(): Promise<{ granted: boolean }>;
  openUnknownAppSourcesSettings(): Promise<{ opened: boolean }>;
  downloadApk(options: {
    url: string;
    fileName?: string;
    sha256?: string;
  }): Promise<ApkDownloadResult>;
  cancelApkDownload(): Promise<{ cancelled: boolean }>;
  installApk(options: { fileName: string }): Promise<{ launched: boolean }>;
  addListener(
    eventName: 'apkDownloadProgress',
    listenerFunc: (progress: ApkDownloadProgress) => void,
  ): Promise<PluginListenerHandle>;
  openAppSettings(): Promise<{ opened: boolean }>;
  openLocationSettings(): Promise<{ opened: boolean }>;
  openExternalUrl(options: { url: string }): Promise<void>;
}

const CocoDotNative = registerPlugin<CocoDotNativePlugin>('CocoDotNative');
export const AospLocation = registerPlugin<AospLocationPlugin>('AospLocation');

export async function getDistributionFlavor(): Promise<DistributionFlavor> {
  if (Capacitor.getPlatform() !== 'android') return 'web';
  try {
    const { flavor } = await CocoDotNative.getDistributionFlavor();
    return flavor;
  } catch {
    // The Android bridge before product flavors shipped with Capacitor Geolocation.
    return 'gms';
  }
}

const SHARE_CACHE_SUBDIR = 'share';
const SHARE_CACHE_TTL_MS = 60 * 60 * 1000;
const ALLOWED_NON_HTTP_SCHEMES = new Set([
  'amapuri:',
  'androidamap:',
  'baidumap:',
  'qqmap:',
  'geo:',
  'mailto:',
]);
const UNSAFE_URL_CHAR_RE = /[\u0000-\u001f\u007f\s\\]/;

function inferImageMimeType(blob: Blob, filename: string): string {
  const raw = blob.type?.trim().toLowerCase();
  if (raw === 'image/png' || raw === 'image/jpeg' || raw === 'image/webp') {
    return raw;
  }
  if (raw === 'image/jpg') {
    return 'image/jpeg';
  }
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

function extensionForMime(mimeType: string): string {
  if (mimeType === 'image/jpeg') return '.jpg';
  if (mimeType === 'image/webp') return '.webp';
  return '.png';
}

/**
 * Produce an ASCII-only filename for `cache/share/` so Android's `MimeTypeMap.getFileExtensionFromUrl`
 * inside `@capacitor/share` always resolves the exact image MIME type instead of a wildcard fallback.
 */
function buildShareAsciiFilename(filename: string, mimeType: string): string {
  const ext = extensionForMime(mimeType);
  const stripped = filename
    .replace(/^.*[/\\]/, '')
    .replace(/\.(png|jpe?g|webp)$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const prefix = stripped || 'cocodot-card';
  return `${prefix}-${Date.now()}${ext}`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (blob.size <= 0) {
    throw new Error('图片数据为空');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      const encoded = comma >= 0 ? result.slice(comma + 1) : result;
      if (!encoded) {
        reject(new Error('图片编码失败'));
        return;
      }
      resolve(encoded);
    };
    reader.onerror = () => reject(reader.error ?? new Error('图片编码失败'));
    reader.readAsDataURL(blob);
  });
}

async function pruneStaleShareCache(): Promise<void> {
  try {
    const listing = await Filesystem.readdir({
      path: SHARE_CACHE_SUBDIR,
      directory: Directory.Cache,
    });
    const cutoff = Date.now() - SHARE_CACHE_TTL_MS;
    await Promise.all(
      listing.files.map(async (entry) => {
        if (entry.type !== 'file') return;
        const mtime = typeof entry.mtime === 'number' ? entry.mtime : 0;
        if (mtime > 0 && mtime < cutoff) {
          await Filesystem.deleteFile({
            path: `${SHARE_CACHE_SUBDIR}/${entry.name}`,
            directory: Directory.Cache,
          }).catch(() => {});
        }
      }),
    );
  } catch {
    // Share cache directory may not exist yet; ignore cleanup failures.
  }
}

function validateExternalUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_EXTERNAL_URL_LENGTH || UNSAFE_URL_CHAR_RE.test(trimmed)) {
    return null;
  }
  const safeHttp = sanitizeExternalUrl(trimmed);
  if (safeHttp) return safeHttp;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (!ALLOWED_NON_HTTP_SCHEMES.has(parsed.protocol)) {
    return null;
  }
  return trimmed;
}

function fallbackExecCommandCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

/**
 * Cross-worker interface contract owned by W2-A (real Android MediaStore / Share /
 * Clipboard / Settings implementations) and consumed by W2-B & W2-C.
 * Do NOT change exported function signatures in Wave 2 without coordinator sign-off.
 */
export function canNativeShareFiles(): boolean {
  if (isNativeApp()) return true;
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  );
}

export async function saveImageToGallery(
  blob: Blob,
  filename: string,
): Promise<GallerySaveResult> {
  if (isNativeApp()) {
    const mimeType = inferImageMimeType(blob, filename);
    const base64 = await blobToBase64(blob);
    const result = await CocoDotNative.saveImageToGallery({
      base64,
      filename,
      mimeType,
    });
    if (!result?.savedToGallery || !result.uri) {
      throw new Error('图片未成功写入系统相册');
    }
    return { uri: result.uri, savedToGallery: true };
  }
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    return { uri: filename, savedToGallery: false };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function shareImageFile(
  blob: Blob,
  filename: string,
  title?: string,
): Promise<void> {
  if (isNativeApp()) {
    const mimeType = inferImageMimeType(blob, filename);
    const base64 = await blobToBase64(blob);
    await pruneStaleShareCache();
    const asciiName = buildShareAsciiFilename(filename, mimeType);
    const written = await Filesystem.writeFile({
      path: `${SHARE_CACHE_SUBDIR}/${asciiName}`,
      data: base64,
      directory: Directory.Cache,
      recursive: true,
    });
    await Share.share({
      title,
      dialogTitle: title,
      url: written.uri,
    });
    return;
  }
  const file = new File([blob], filename, { type: blob.type || 'image/png' });
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    (!navigator.canShare || navigator.canShare({ files: [file] }))
  ) {
    await navigator.share({ title, files: [file] });
    return;
  }
  throw new Error('当前浏览器不支持文件分享');
}

export async function readClipboardText(): Promise<string | null> {
  if (isNativeApp()) {
    try {
      const result = await Clipboard.read();
      return typeof result.value === 'string' ? result.value : '';
    } catch {
      return null;
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return null;
    }
  }
  return null;
}

export async function writeClipboardText(text: string): Promise<boolean> {
  if (isNativeApp()) {
    try {
      await Clipboard.write({ string: text });
      return true;
    } catch {
      // Fall through to web clipboard fallback if native plugin fails.
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy fallback.
    }
  }
  return fallbackExecCommandCopy(text);
}

export async function openAppSettings(): Promise<boolean> {
  if (isNativeApp()) {
    try {
      const result = await CocoDotNative.openAppSettings();
      return Boolean(result?.opened);
    } catch {
      return false;
    }
  }
  return false;
}

export async function openSystemLocationSettings(): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android') return false;
  try {
    const { opened } = await CocoDotNative.openLocationSettings();
    return opened;
  } catch {
    return false;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  const safeUrl = validateExternalUrl(url);
  if (!safeUrl) {
    throw new Error('不支持打开该外部链接');
  }
  if (isNativeApp()) {
    await CocoDotNative.openExternalUrl({ url: safeUrl });
    return;
  }
  if (typeof window !== 'undefined') {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  }
}

export function isAndroidNativeApp(): boolean {
  return isNativeApp() && Capacitor.getPlatform() === 'android';
}

export async function getNativeAppVersionInfo(): Promise<AppVersionInfo | null> {
  if (!isAndroidNativeApp()) return null;
  try {
    const info = await CocoDotNative.getAppVersionInfo();
    if (
      typeof info?.versionName === 'string' &&
      typeof info?.versionCode === 'number' &&
      Number.isFinite(info.versionCode)
    ) {
      return info;
    }
    return null;
  } catch {
    return null;
  }
}

export async function canRequestPackageInstalls(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const { granted } = await CocoDotNative.canRequestPackageInstalls();
    return Boolean(granted);
  } catch {
    return false;
  }
}

export async function openUnknownAppSourcesSettings(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const { opened } = await CocoDotNative.openUnknownAppSourcesSettings();
    return Boolean(opened);
  } catch {
    return false;
  }
}

export async function downloadNativeApk(
  options: { url: string; fileName?: string; sha256?: string },
  onProgress?: (progress: ApkDownloadProgress) => void,
): Promise<ApkDownloadResult> {
  if (!isAndroidNativeApp()) {
    throw new Error('当前平台不支持应用内下载安装包');
  }
  let listener: PluginListenerHandle | null = null;
  if (onProgress) {
    try {
      listener = await CocoDotNative.addListener('apkDownloadProgress', onProgress);
    } catch {
      listener = null;
    }
  }
  try {
    return await CocoDotNative.downloadApk(options);
  } finally {
    if (listener) {
      await listener.remove().catch(() => {});
    }
  }
}

export async function cancelNativeApkDownload(): Promise<void> {
  if (!isAndroidNativeApp()) return;
  try {
    await CocoDotNative.cancelApkDownload();
  } catch {
    // Ignore cancellation failures when no download is active.
  }
}

export async function installNativeApk(fileName: string): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  const { launched } = await CocoDotNative.installApk({ fileName });
  return Boolean(launched);
}
