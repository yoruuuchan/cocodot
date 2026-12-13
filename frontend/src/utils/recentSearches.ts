// SPDX-License-Identifier: AGPL-3.0-only
import type { PlaceStatus, PlaceSummary } from '../api/types';

export interface RecentPlaceEntry {
  id: string;
  placeId: string;
  name: string;
  subtitle: string;
  category: string | null;
  status: PlaceStatus;
  timestamp: number;
}

export type RecentTimeBucket = 'today' | 'week' | 'earlier';

const STORAGE_KEY = 'urbex-recent-searches-v1';
const DEMO_SEEDED_KEY = 'urbex-recent-demo-seeded-v2';
const MAX_ENTRIES = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function loadRecentPlaces(): RecentPlaceEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentPlaceEntry =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.placeId === 'string' &&
        typeof item.name === 'string' &&
        typeof item.timestamp === 'number',
    );
  } catch {
    return [];
  }
}

function saveRecentPlaces(list: RecentPlaceEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_ENTRIES)));
  } catch {
    // ignore storage quota failures
  }
}

export function recordRecentPlace(place: {
  id: string;
  name: string;
  category?: string | null;
  status?: PlaceStatus;
  address?: string | null;
  city?: string | null;
  district?: string | null;
}): RecentPlaceEntry[] {
  const existing = loadRecentPlaces();
  const area = [place.city, place.district].filter(Boolean).join(' ');
  const subtitle = place.address || area || place.category || '收藏地点';
  const nextEntry: RecentPlaceEntry = {
    id: `recent-${place.id}`,
    placeId: place.id,
    name: place.name,
    subtitle,
    category: place.category ?? null,
    status: place.status ?? 'want_to_go',
    timestamp: Date.now(),
  };
  const deduped = [nextEntry, ...existing.filter((item) => item.placeId !== place.id)].slice(
    0,
    MAX_ENTRIES,
  );
  saveRecentPlaces(deduped);
  return deduped;
}

export function removeRecentPlace(id: string): RecentPlaceEntry[] {
  const next = loadRecentPlaces().filter((item) => item.id !== id && item.placeId !== id);
  saveRecentPlaces(next);
  return next;
}

export function getRecentTimeBucket(timestamp: number): RecentTimeBucket {
  const now = new Date();
  const d = new Date(timestamp);
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return 'today';
  }
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekCutoff = startOfToday - 6 * DAY_MS;
  if (timestamp >= weekCutoff) {
    return 'week';
  }
  return 'earlier';
}

export function isTodayTimestamp(timestamp: number): boolean {
  return getRecentTimeBucket(timestamp) === 'today';
}

export function clearRecentByScope(scope: RecentTimeBucket | 'all'): RecentPlaceEntry[] {
  const existing = loadRecentPlaces();
  const next =
    scope === 'all'
      ? []
      : existing.filter((item) => getRecentTimeBucket(item.timestamp) !== scope);
  saveRecentPlaces(next);
  return next;
}

export function resetDemoRecentSeedFlag(): void {
  try {
    localStorage.removeItem(DEMO_SEEDED_KEY);
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

/**
 * Seeds realistic multi-timeframe recent searches (today / this week / earlier) in local demo mode
 * once per demo reset so the grouped Apple Maps recents layout can be previewed immediately.
 */
export function seedDemoRecentPlacesIfNeeded(places: PlaceSummary[]): RecentPlaceEntry[] {
  const existing = loadRecentPlaces();
  if (places.length === 0) return existing;
  try {
    if (localStorage.getItem(DEMO_SEEDED_KEY) === '1') {
      return existing;
    }
  } catch {
    return existing;
  }

  const now = Date.now();
  const nowDate = new Date(now);
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();

  const existingById = new Set(existing.map((item) => item.placeId));
  const placeById = new Map(places.map((p) => [p.id, p]));
  const usedIds = new Set(existingById);

  const pickPlace = (preferredId: string): PlaceSummary | undefined => {
    const preferred = placeById.get(preferredId);
    if (preferred && !usedIds.has(preferred.id)) {
      usedIds.add(preferred.id);
      return preferred;
    }
    const fallback = places.find((p) => !usedIds.has(p.id));
    if (fallback) usedIds.add(fallback.id);
    return fallback;
  };

  const toEntry = (place: PlaceSummary, timestamp: number): RecentPlaceEntry => ({
    id: `recent-${place.id}`,
    placeId: place.id,
    name: place.name,
    subtitle: place.address || place.category || '收藏地点',
    category: place.category ?? null,
    status: place.status,
    timestamp,
  });

  const seeded: RecentPlaceEntry[] = [...existing];
  const hasToday = seeded.some((item) => getRecentTimeBucket(item.timestamp) === 'today');
  const hasWeek = seeded.some((item) => getRecentTimeBucket(item.timestamp) === 'week');
  const hasEarlier = seeded.some((item) => getRecentTimeBucket(item.timestamp) === 'earlier');

  if (!hasToday) {
    const todayPick = pickPlace('11111111-1111-4111-8111-111111111111');
    if (todayPick) seeded.push(toEntry(todayPick, now - 25 * 60 * 1000));
  }

  if (!hasWeek) {
    const weekSpecs: Array<[string, number]> = [
      ['11111111-1111-4111-8111-111111111103', startOfToday - 1 * DAY_MS - 4 * 60 * 60 * 1000],
      ['11111111-1111-4111-8111-111111111101', startOfToday - 3 * DAY_MS - 6 * 60 * 60 * 1000],
    ];
    for (const [id, ts] of weekSpecs) {
      const picked = pickPlace(id);
      if (picked) seeded.push(toEntry(picked, ts));
    }
  }

  if (!hasEarlier) {
    const earlierSpecs: Array<[string, number]> = [
      ['11111111-1111-4111-8111-111111111106', startOfToday - 9 * DAY_MS],
      ['11111111-1111-4111-8111-111111111104', startOfToday - 14 * DAY_MS],
      ['11111111-1111-4111-8111-111111111105', startOfToday - 19 * DAY_MS],
      ['11111111-1111-4111-8111-111111111107', startOfToday - 26 * DAY_MS],
      ['11111111-1111-4111-8111-111111111108', startOfToday - 33 * DAY_MS],
      ['11111111-1111-4111-8111-111111111112', startOfToday - 42 * DAY_MS],
    ];
    for (const [id, ts] of earlierSpecs) {
      const picked = pickPlace(id);
      if (picked) seeded.push(toEntry(picked, ts));
    }
  }

  seeded.sort((a, b) => b.timestamp - a.timestamp);
  saveRecentPlaces(seeded);
  try {
    localStorage.setItem(DEMO_SEEDED_KEY, '1');
  } catch {
    // ignore storage failures
  }
  return seeded;
}
