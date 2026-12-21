// SPDX-License-Identifier: AGPL-3.0-only
import { CapacitorHttp } from '@capacitor/core';
import { APP_VERSION, GITHUB_RELEASES_API, GITHUB_REPO_URL } from '../api/types';
import { isNativeApp } from '../local/amapKeys';
import { resolveDownloadPageUrl } from './downloadUrl';
import {
  getDistributionFlavor,
  getNativeAppVersionInfo,
  type DistributionFlavor,
} from './nativeBridge';

export const OFFICIAL_RELEASE_MANIFEST_URL =
  'https://urbex.yoru-and-akari.dev/download/release-manifest.json';

export const UPDATE_PROMPT_STORAGE_KEY = 'cocodot-update-prompt-v1';
export const AUTO_UPDATE_DELAY_MS = 1800;
const UPDATE_REQUEST_TIMEOUT_MS = 8000;
const DEFAULT_SNOOZE_HOURS = 24;

const ALLOWED_APK_HOSTS = new Set([
  'urbex.yoru-and-akari.dev',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

const SHA256_RE = /^[a-f0-9]{64}$/i;
const NUMERIC_IDENT_RE = /^\d+$/;

export interface UpdateReleaseInfo {
  version: string;
  versionCode: number | null;
  tag: string;
  releasedAt: string | null;
  summary: string;
  releaseNotes: string;
  releasePageUrl: string;
  downloadPageUrl: string;
  apkUrl: string | null;
  apkFileName: string | null;
  sizeText: string | null;
  sha256: string | null;
  flavor: DistributionFlavor;
  source: 'manifest' | 'github';
}

export interface UpdateCheckResult {
  status: 'update-available' | 'up-to-date' | 'unavailable';
  currentVersion: string;
  currentVersionCode: number | null;
  release: UpdateReleaseInfo | null;
  message?: string;
}

export interface UpdatePromptState {
  ignoredVersion: string | null;
  snoozedVersion: string | null;
  snoozedUntil: number;
}

export interface UpdateJsonFetchResult {
  status: number;
  data: unknown;
}

export type UpdateJsonFetcher = (
  url: string,
  options: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<UpdateJsonFetchResult>;

export function normalizeVersionString(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

/**
 * Compare two SemVer version strings (e.g. `v1.3.2` vs `1.3.3-beta.1`).
 * Returns >0 when `left > right`, <0 when `left < right`, and 0 when equal.
 */
export function compareSemver(left: string, right: string): number {
  const split = (value: string) => {
    const cleaned = normalizeVersionString(value).split('+')[0];
    const [core, ...pre] = cleaned.split('-');
    return {
      core: core.split('.').map((part) => Number.parseInt(part, 10) || 0),
      pre: pre.length > 0 ? pre.join('-').split('.') : [],
    };
  };
  const a = split(left);
  const b = split(right);
  const maxLen = Math.max(a.core.length, b.core.length);
  for (let i = 0; i < maxLen; i += 1) {
    const diff = (a.core[i] ?? 0) - (b.core[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return 1;
  if (b.pre.length === 0) return -1;
  const maxPre = Math.max(a.pre.length, b.pre.length);
  for (let i = 0; i < maxPre; i += 1) {
    const aId = a.pre[i];
    const bId = b.pre[i];
    if (aId === undefined) return -1;
    if (bId === undefined) return 1;
    if (aId === bId) continue;
    const aNum = NUMERIC_IDENT_RE.test(aId);
    const bNum = NUMERIC_IDENT_RE.test(bId);
    if (aNum && bNum) return Number(aId) - Number(bId);
    if (aNum) return -1;
    if (bNum) return 1;
    return aId < bId ? -1 : 1;
  }
  return 0;
}

export function isNewerRelease(
  candidate: { version: string; versionCode?: number | null },
  current: { version: string; versionCode?: number | null },
): boolean {
  const semverDiff = compareSemver(candidate.version, current.version);
  if (semverDiff > 0) return true;
  if (semverDiff < 0) return false;
  if (
    typeof candidate.versionCode === 'number' &&
    Number.isInteger(candidate.versionCode) &&
    candidate.versionCode > 0 &&
    typeof current.versionCode === 'number' &&
    Number.isInteger(current.versionCode) &&
    current.versionCode > 0
  ) {
    return candidate.versionCode > current.versionCode;
  }
  return false;
}

export function isAllowedApkDownloadUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f\s\\]/.test(trimmed)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_APK_HOSTS.has(host)) {
    return false;
  }
  if (host === 'github.com') {
    return parsed.pathname.startsWith('/yoruuuchan/cocodot/releases/download/');
  }
  if (host === 'urbex.yoru-and-akari.dev') {
    return parsed.pathname.startsWith('/download/');
  }
  return true;
}

function formatBytesSizeText(bytes: unknown): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `约 ${mb.toFixed(1)} MB`;
  return `约 ${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function sanitizeSha256(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return SHA256_RE.test(trimmed) ? trimmed : null;
}

function safeHttpsPageUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') return parsed.toString();
  } catch {
    // Fall back to canonical URL.
  }
  return fallback;
}

export function parseReleaseManifest(
  raw: unknown,
  flavor: DistributionFlavor,
): UpdateReleaseInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const doc = raw as Record<string, unknown>;
  const rawVersion = typeof doc.version === 'string' ? normalizeVersionString(doc.version) : '';
  const rawTag = typeof doc.tag === 'string' && doc.tag.trim() ? doc.tag.trim() : rawVersion ? `v${rawVersion}` : '';
  const version = rawVersion || normalizeVersionString(rawTag);
  if (!version) return null;

  const versionCode =
    typeof doc.versionCode === 'number' && Number.isInteger(doc.versionCode) && doc.versionCode > 0
      ? doc.versionCode
      : null;
  const variants = Array.isArray(doc.variants)
    ? doc.variants.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    : [];

  const targetFlavor = flavor === 'foss' ? 'foss' : 'gms';
  const exactVariant = variants.find((item) => item.id === targetFlavor && item.available !== false) ?? null;
  if ((flavor === 'gms' || flavor === 'foss') && !exactVariant) {
    return null;
  }
  const matchedVariant =
    exactVariant ??
    variants.find((item) => item.recommended === true && item.available !== false) ??
    variants.find((item) => item.available !== false) ??
    null;

  const downloadUrl =
    matchedVariant && isAllowedApkDownloadUrl(matchedVariant.downloadUrl)
      ? matchedVariant.downloadUrl.trim()
      : null;
  const apkFileName =
    matchedVariant && typeof matchedVariant.fileName === 'string' && matchedVariant.fileName.trim()
      ? matchedVariant.fileName.trim()
      : downloadUrl
        ? `CocoDot-v${version}-android-${targetFlavor}.apk`
        : null;
  const sizeText =
    matchedVariant && typeof matchedVariant.sizeText === 'string' && matchedVariant.sizeText.trim()
      ? matchedVariant.sizeText.trim()
      : null;
  const sha256 = matchedVariant ? sanitizeSha256(matchedVariant.sha256) : null;

  const summary =
    typeof doc.summary === 'string' && doc.summary.trim()
      ? doc.summary.trim()
      : `CocoDot v${version} 已发布。`;
  const releaseNotes =
    typeof doc.releaseNotes === 'string' && doc.releaseNotes.trim()
      ? doc.releaseNotes.trim()
      : summary;
  const releasedAt =
    typeof doc.releasedAt === 'string' && doc.releasedAt.trim() ? doc.releasedAt.trim() : null;

  const defaultReleasePage = `${GITHUB_REPO_URL}/releases/tag/${encodeURIComponent(rawTag || `v${version}`)}`;
  const releasePageUrl = safeHttpsPageUrl(doc.releasePageUrl, defaultReleasePage);

  return {
    version,
    versionCode,
    tag: rawTag || `v${version}`,
    releasedAt,
    summary,
    releaseNotes,
    releasePageUrl,
    downloadPageUrl: resolveDownloadPageUrl(),
    apkUrl: downloadUrl,
    apkFileName,
    sizeText,
    sha256,
    flavor,
    source: 'manifest',
  };
}

export function parseGitHubRelease(
  raw: unknown,
  flavor: DistributionFlavor,
): UpdateReleaseInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const doc = raw as Record<string, unknown>;
  const rawTag = typeof doc.tag_name === 'string' ? doc.tag_name.trim() : '';
  const version = normalizeVersionString(rawTag);
  if (!version) return null;

  const assets = Array.isArray(doc.assets)
    ? doc.assets.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    : [];
  const targetFlavor = flavor === 'foss' ? 'foss' : 'gms';
  const expectedSuffix = `-android-${targetFlavor}.apk`;
  const matchedAsset =
    assets.find(
      (asset) =>
        typeof asset.name === 'string' &&
        asset.name.toLowerCase().endsWith(expectedSuffix) &&
        isAllowedApkDownloadUrl(asset.browser_download_url),
    ) ??
    assets.find(
      (asset) =>
        typeof asset.name === 'string' &&
        asset.name.toLowerCase().endsWith('.apk') &&
        isAllowedApkDownloadUrl(asset.browser_download_url),
    ) ??
    null;

  const apkUrl =
    matchedAsset && isAllowedApkDownloadUrl(matchedAsset.browser_download_url)
      ? matchedAsset.browser_download_url.trim()
      : null;
  const apkFileName =
    matchedAsset && typeof matchedAsset.name === 'string' && matchedAsset.name.trim()
      ? matchedAsset.name.trim()
      : null;
  const sizeText = matchedAsset ? formatBytesSizeText(matchedAsset.size) : null;

  const body = typeof doc.body === 'string' ? doc.body.trim() : '';
  const summary =
    body
      .split(/\r?\n/)
      .map((line) => line.replace(/^#+\s*/, '').replace(/^[-*]\s*/, '').trim())
      .find((line) => line.length > 0) || `CocoDot v${version} 已发布。`;
  const publishedAt =
    typeof doc.published_at === 'string' && doc.published_at.trim()
      ? doc.published_at.trim().slice(0, 10)
      : null;

  const defaultReleasePage = `${GITHUB_REPO_URL}/releases/tag/${encodeURIComponent(rawTag)}`;
  const releasePageUrl = safeHttpsPageUrl(doc.html_url, defaultReleasePage);

  return {
    version,
    versionCode: null,
    tag: rawTag,
    releasedAt: publishedAt,
    summary,
    releaseNotes: body || summary,
    releasePageUrl,
    downloadPageUrl: resolveDownloadPageUrl(),
    apkUrl,
    apkFileName,
    sizeText,
    sha256: null,
    flavor,
    source: 'github',
  };
}

export function loadUpdatePromptState(): UpdatePromptState {
  try {
    const raw = localStorage.getItem(UPDATE_PROMPT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UpdatePromptState>;
      return {
        ignoredVersion:
          typeof parsed.ignoredVersion === 'string' && parsed.ignoredVersion.trim()
            ? normalizeVersionString(parsed.ignoredVersion)
            : null,
        snoozedVersion:
          typeof parsed.snoozedVersion === 'string' && parsed.snoozedVersion.trim()
            ? normalizeVersionString(parsed.snoozedVersion)
            : null,
        snoozedUntil:
          typeof parsed.snoozedUntil === 'number' && Number.isFinite(parsed.snoozedUntil)
            ? parsed.snoozedUntil
            : 0,
      };
    }
  } catch {
    // Ignore storage access failures.
  }
  return { ignoredVersion: null, snoozedVersion: null, snoozedUntil: 0 };
}

function saveUpdatePromptState(state: UpdatePromptState): void {
  try {
    localStorage.setItem(UPDATE_PROMPT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors.
  }
}

export function ignoreUpdateVersion(version: string): void {
  const normalized = normalizeVersionString(version);
  const current = loadUpdatePromptState();
  saveUpdatePromptState({
    ...current,
    ignoredVersion: normalized,
  });
}

export function snoozeUpdateVersion(version: string, hours = DEFAULT_SNOOZE_HOURS, now = Date.now()): void {
  const normalized = normalizeVersionString(version);
  const current = loadUpdatePromptState();
  saveUpdatePromptState({
    ...current,
    snoozedVersion: normalized,
    snoozedUntil: now + Math.max(1, hours) * 60 * 60 * 1000,
  });
}

export function clearUpdatePromptSuppression(): void {
  try {
    localStorage.removeItem(UPDATE_PROMPT_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function shouldShowAutoUpdatePrompt(
  release: Pick<UpdateReleaseInfo, 'version'>,
  now = Date.now(),
): boolean {
  const normalized = normalizeVersionString(release.version);
  const state = loadUpdatePromptState();
  if (state.ignoredVersion === normalized) return false;
  if (state.snoozedVersion === normalized && now < state.snoozedUntil) return false;
  return true;
}

async function defaultJsonFetcher(
  url: string,
  options: { headers?: Record<string, string>; signal?: AbortSignal },
): Promise<UpdateJsonFetchResult> {
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (isNativeApp()) {
    const res = await CapacitorHttp.get({
      url,
      headers: {
        'Cache-Control': 'no-cache',
        ...options.headers,
      },
      connectTimeout: UPDATE_REQUEST_TIMEOUT_MS,
      readTimeout: UPDATE_REQUEST_TIMEOUT_MS,
    });
    let parsedData: unknown = res.data;
    if (typeof parsedData === 'string') {
      try {
        parsedData = JSON.parse(parsedData);
      } catch {
        // Keep raw string when response is non-JSON.
      }
    }
    return { status: res.status, data: parsedData };
  }

  const controller = new AbortController();
  const timer =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), UPDATE_REQUEST_TIMEOUT_MS)
      : null;
  const onParentAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const response = await fetch(url, {
      cache: 'no-store',
      headers: options.headers,
      signal: controller.signal,
    });
    let data: unknown = null;
    if (response.ok) {
      data = await response.json();
    }
    return { status: response.status, data };
  } finally {
    if (timer !== null) window.clearTimeout(timer);
    options.signal?.removeEventListener('abort', onParentAbort);
  }
}

export async function checkForAppUpdate(options: {
  mode: 'auto' | 'manual';
  signal?: AbortSignal;
  currentVersion?: string;
  currentVersionCode?: number | null;
  flavor?: DistributionFlavor;
  fetcher?: UpdateJsonFetcher;
  manifestUrl?: string;
  githubApiUrl?: string;
}): Promise<UpdateCheckResult> {
  const fetcher = options.fetcher ?? defaultJsonFetcher;
  const manifestUrl = options.manifestUrl ?? OFFICIAL_RELEASE_MANIFEST_URL;
  const githubApiUrl = options.githubApiUrl ?? GITHUB_RELEASES_API;

  const nativeInfo =
    options.currentVersionCode === undefined && options.flavor === undefined
      ? await getNativeAppVersionInfo()
      : null;
  const flavor = options.flavor ?? nativeInfo?.flavor ?? (await getDistributionFlavor());
  const currentVersion = normalizeVersionString(options.currentVersion ?? nativeInfo?.versionName ?? APP_VERSION);
  const currentVersionCode =
    options.currentVersionCode !== undefined
      ? options.currentVersionCode
      : nativeInfo?.versionCode ?? null;
  const current = { version: currentVersion, versionCode: currentVersionCode };

  let manifestRelease: UpdateReleaseInfo | null = null;
  let manifestOk = false;

  try {
    const res = await fetcher(manifestUrl, {
      headers: { Accept: 'application/json' },
      signal: options.signal,
    });
    if (res.status >= 200 && res.status < 300) {
      manifestRelease = parseReleaseManifest(res.data, flavor);
      manifestOk = manifestRelease !== null;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  if (manifestOk && manifestRelease) {
    if (isNewerRelease(manifestRelease, current)) {
      return {
        status: 'update-available',
        currentVersion,
        currentVersionCode,
        release: manifestRelease,
      };
    }
    return {
      status: 'up-to-date',
      currentVersion,
      currentVersionCode,
      release: manifestRelease,
      message: `当前已是最新版本 v${currentVersion}`,
    };
  }

  // Only fall back to GitHub Releases when the official manifest request fails, times out,
  // returns non-2xx, or cannot resolve the active distribution flavor variant.
  let githubRelease: UpdateReleaseInfo | null = null;
  let githubStatus = 0;
  try {
    const res = await fetcher(githubApiUrl, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: options.signal,
    });
    githubStatus = res.status;
    if (res.status >= 200 && res.status < 300) {
      githubRelease = parseGitHubRelease(res.data, flavor);
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  if (githubRelease && isNewerRelease(githubRelease, current)) {
    return {
      status: 'update-available',
      currentVersion,
      currentVersionCode,
      release: githubRelease,
    };
  }

  if (manifestOk || githubRelease !== null) {
    return {
      status: 'up-to-date',
      currentVersion,
      currentVersionCode,
      release: manifestRelease ?? githubRelease,
      message: `当前已是最新版本 v${currentVersion}`,
    };
  }

  if (githubStatus === 404) {
    return {
      status: 'up-to-date',
      currentVersion,
      currentVersionCode,
      release: null,
      message: `当前已是最新版本 v${currentVersion}`,
    };
  }

  return {
    status: 'unavailable',
    currentVersion,
    currentVersionCode,
    release: null,
    message: `检查更新失败，当前版本 v${currentVersion}`,
  };
}
