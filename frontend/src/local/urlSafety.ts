// SPDX-License-Identifier: AGPL-3.0-only
import type { LinkItem } from '../api/types';

export const ALLOWED_EXTERNAL_URL_PROTOCOLS = new Set(['http:', 'https:']);
export const MAX_EXTERNAL_URL_LENGTH = 2048;
export const MAX_LINK_TITLE_LENGTH = 160;

// Reject ASCII control characters, whitespace inside URLs, and backslashes.
const UNSAFE_URL_CHAR_RE = /[\u0000-\u001f\u007f\s\\]/;

/**
 * Validate and normalize an external URL against the strict HTTP(S) allowlist.
 * Blocks javascript:, intent:, file:, data:, vbscript:, blob:, ftp:, relative paths,
 * embedded credentials, control characters, and oversized URLs.
 * Returns a safe URL string or null when rejected.
 */
export function sanitizeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_EXTERNAL_URL_LENGTH) return null;
  if (UNSAFE_URL_CHAR_RE.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (!ALLOWED_EXTERNAL_URL_PROTOCOLS.has(parsed.protocol)) {
    return null;
  }
  if (!parsed.hostname) {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return null;
  }

  // Normalize scheme casing while preserving exact path/query without adding trailing slashes.
  return trimmed.replace(/^https?:/i, (scheme) => scheme.toLowerCase());
}

/**
 * Type guard checking whether a value is a safe HTTP(S) external URL.
 */
export function isSafeExternalUrl(raw: unknown): raw is string {
  return sanitizeExternalUrl(raw) !== null;
}

export interface SanitizedLinksResult {
  links: LinkItem[];
  rejectedCount: number;
}

/**
 * Filter a raw links collection through the HTTP(S) URL allowlist.
 * Returns only safe LinkItem entries plus the count of rejected entries.
 */
export function sanitizeLinkItems(rawLinks: unknown): SanitizedLinksResult {
  if (!Array.isArray(rawLinks)) {
    return { links: [], rejectedCount: 0 };
  }

  const links: LinkItem[] = [];
  let rejectedCount = 0;

  for (const entry of rawLinks) {
    if (!entry || typeof entry !== 'object') {
      rejectedCount += 1;
      continue;
    }
    const record = entry as Record<string, unknown>;
    const safeUrl = sanitizeExternalUrl(record.url);
    if (!safeUrl) {
      rejectedCount += 1;
      continue;
    }
    const rawTitle = record.title;
    const title =
      typeof rawTitle === 'string' && rawTitle.trim()
        ? rawTitle.trim().slice(0, MAX_LINK_TITLE_LENGTH)
        : null;
    links.push({ url: safeUrl, title });
  }

  return { links, rejectedCount };
}
