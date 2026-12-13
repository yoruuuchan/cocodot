// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Persistent storage + backup hygiene for NEW-06 / NEW-08.
 *
 * Two small, dependency-free helpers the settings page (Wave 2) can call:
 *
 * - `ensurePersistentStorage()` asks the browser for durable storage so Safari / low-storage
 *   WebViews stop silently evicting the IndexedDB library, and reports quota usage. Every call is
 *   optional-chained and try/catch guarded: an old WebView without `navigator.storage` simply gets
 *   `supported: false` instead of an exception.
 * - `markBackupExportedNow()` / `evaluateBackupReminder()` implement the gentle "export a ZIP
 *   backup" reminder: at least three places and more than 14 days since the last export.
 */

export interface StorageManagerLike {
  persist?: () => Promise<boolean>;
  persisted?: () => Promise<boolean>;
  estimate?: () => Promise<{ quota?: number; usage?: number } | null>;
}

export interface PersistentStorageStatus {
  /** Whether `navigator.storage` exists at all. */
  supported: boolean;
  /** Whether storage is currently marked persistent. */
  persisted: boolean;
  /** Whether this call ended with persistent storage granted (either already, or just now). */
  granted: boolean;
  quotaBytes: number | null;
  usageBytes: number | null;
  availableBytes: number | null;
  /** `usage / quota`, clamped to 0..1, or `null` when the quota is unknown. */
  usageRatio: number | null;
}

const EMPTY_STORAGE_STATUS: PersistentStorageStatus = {
  supported: false,
  persisted: false,
  granted: false,
  quotaBytes: null,
  usageBytes: null,
  availableBytes: null,
  usageRatio: null,
};

function toNonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function resolveNavigatorStorage(): StorageManagerLike | null {
  try {
    const globalNavigator = (globalThis as { navigator?: { storage?: StorageManagerLike } })
      .navigator;
    const storage = globalNavigator?.storage;
    return storage && typeof storage === 'object' ? storage : null;
  } catch {
    return null;
  }
}

/** The storage manager to inspect, or `null` when the environment has none. */
export function resolveStorageManager(): StorageManagerLike | null {
  return resolveNavigatorStorage();
}

async function readEstimate(manager: StorageManagerLike): Promise<{
  quotaBytes: number | null;
  usageBytes: number | null;
  availableBytes: number | null;
  usageRatio: number | null;
}> {
  if (typeof manager.estimate !== 'function') {
    return { quotaBytes: null, usageBytes: null, availableBytes: null, usageRatio: null };
  }
  try {
    const estimate = await manager.estimate();
    const quotaBytes = toNonNegativeNumber(estimate?.quota);
    const usageBytes = toNonNegativeNumber(estimate?.usage);
    const availableBytes =
      quotaBytes !== null && usageBytes !== null ? Math.max(0, quotaBytes - usageBytes) : null;
    const usageRatio =
      quotaBytes !== null && usageBytes !== null && quotaBytes > 0
        ? Math.min(1, Math.max(0, usageBytes / quotaBytes))
        : null;
    return { quotaBytes, usageBytes, availableBytes, usageRatio };
  } catch {
    return { quotaBytes: null, usageBytes: null, availableBytes: null, usageRatio: null };
  }
}

async function readPersisted(manager: StorageManagerLike): Promise<boolean> {
  if (typeof manager.persisted !== 'function') return false;
  try {
    return Boolean(await manager.persisted());
  } catch {
    return false;
  }
}

/** Read the current persistence + quota information without asking for anything. */
export async function readPersistentStorageStatus(
  manager: StorageManagerLike | null = resolveNavigatorStorage(),
): Promise<PersistentStorageStatus> {
  if (!manager) return { ...EMPTY_STORAGE_STATUS };
  const persisted = await readPersisted(manager);
  const estimate = await readEstimate(manager);
  return {
    supported: true,
    persisted,
    granted: persisted,
    ...estimate,
  };
}

/**
 * Ask for persistent storage (safe to call on every local-mode startup).
 * Returns the resulting state; never throws, including on Safari / older WebViews.
 */
export async function ensurePersistentStorage(
  manager: StorageManagerLike | null = resolveNavigatorStorage(),
): Promise<PersistentStorageStatus> {
  if (!manager) return { ...EMPTY_STORAGE_STATUS };

  let granted = await readPersisted(manager);
  if (!granted && typeof manager.persist === 'function') {
    try {
      granted = Boolean(await manager.persist());
    } catch {
      granted = false;
    }
  }
  const estimate = await readEstimate(manager);
  return {
    supported: true,
    persisted: granted,
    granted,
    ...estimate,
  };
}

/* ------------------------------------------------------------------------------------------------
 * ZIP backup reminder
 * ---------------------------------------------------------------------------------------------- */

export const BACKUP_LAST_EXPORT_KEY = 'cocodot-backup-last-export-v1';
export const BACKUP_REMINDER_AFTER_DAYS = 14;
export const BACKUP_REMINDER_MIN_PLACES = 3;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function parseTimestamp(raw: string | null): Date | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Remember that the user just exported a ZIP backup. Returns the stored ISO timestamp. */
export function markBackupExportedNow(at: Date = new Date()): string {
  const timestamp = at.toISOString();
  try {
    safeLocalStorage()?.setItem(BACKUP_LAST_EXPORT_KEY, timestamp);
  } catch {
    // Storage full / disabled: the reminder just stays "never exported".
  }
  return timestamp;
}

export function getLastBackupExportedAt(): string | null {
  try {
    return safeLocalStorage()?.getItem(BACKUP_LAST_EXPORT_KEY) ?? null;
  } catch {
    return null;
  }
}

export function clearLastBackupExportedAt(): void {
  try {
    safeLocalStorage()?.removeItem(BACKUP_LAST_EXPORT_KEY);
  } catch {
    // ignore storage failures
  }
}

export type BackupReminderReason =
  | 'never_exported'
  | 'stale'
  | 'fresh'
  | 'too_few_places';

export interface BackupReminderState {
  shouldRemind: boolean;
  reason: BackupReminderReason;
  lastExportedAt: string | null;
  daysSinceExport: number | null;
  placeCount: number;
  thresholdDays: number;
}

export interface BackupReminderInput {
  /** Number of places currently in the local library (Wave 2 already has this). */
  placeCount: number;
  now?: Date | string;
}

function resolveNow(now: Date | string | undefined): Date {
  if (now instanceof Date) return now;
  if (typeof now === 'string') {
    const parsed = new Date(now);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

/** Decide whether the settings page should show the gentle ZIP backup reminder. */
export function evaluateBackupReminder(input: BackupReminderInput): BackupReminderState {
  const placeCount = Number.isFinite(input.placeCount)
    ? Math.max(0, Math.floor(input.placeCount))
    : 0;
  const now = resolveNow(input.now);
  const lastExportedAt = getLastBackupExportedAt();
  const parsedLast = parseTimestamp(lastExportedAt);
  const daysSinceExport =
    parsedLast === null
      ? null
      : Math.max(0, Math.floor((now.getTime() - parsedLast.getTime()) / MS_PER_DAY));

  const base = {
    lastExportedAt: parsedLast ? parsedLast.toISOString() : null,
    daysSinceExport,
    placeCount,
    thresholdDays: BACKUP_REMINDER_AFTER_DAYS,
  };

  if (placeCount < BACKUP_REMINDER_MIN_PLACES) {
    return { ...base, shouldRemind: false, reason: 'too_few_places' };
  }
  if (daysSinceExport === null) {
    return { ...base, shouldRemind: true, reason: 'never_exported' };
  }
  if (daysSinceExport >= BACKUP_REMINDER_AFTER_DAYS) {
    return { ...base, shouldRemind: true, reason: 'stale' };
  }
  return { ...base, shouldRemind: false, reason: 'fresh' };
}
