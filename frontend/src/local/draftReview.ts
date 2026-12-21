// SPDX-License-Identifier: AGPL-3.0-only
import { api, ApiClientError, isLocalFirstMode } from '../api/client';
import type { CoordinateInput, PlaceCreatePayload, PlaceDetail, PlaceSummary } from '../api/types';
import type { McpPoiCandidate } from './amapMcp';
import type { GuidePlaceCandidate } from './citywalkAssistant';
import { haversineMeters, isValidWgs84, toWgs84 } from './coords';
import type { DraftItem } from './draftExchange';
import { buildDraftMergePatch, draftInbox, type InboxDraft } from './draftInbox';

export type DraftLocation = Pick<McpPoiCandidate,
  'name' | 'coordinate' | 'address' | 'city' | 'province' | 'district' | 'adcode'>;

export function manualLocation(coordinate: CoordinateInput): DraftLocation {
  return {
    name: '手动选点', coordinate: toWgs84(coordinate),
    city: null, address: null, province: null, district: null, adcode: null,
  };
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[\s·\-—_()（）【】「」『』\[\]"'.,，。!！?？]/g, '');
}

export function findDuplicateExistingPlace(
  poi: DraftLocation | null,
  candidateName: string,
  existingPlaces: readonly PlaceSummary[],
): PlaceSummary | null {
  const candidateKey = normalizeName(candidateName);
  const poiKey = poi && poi.name !== '手动选点' ? normalizeName(poi.name) : '';
  let closest: PlaceSummary | null = null;
  let best = Infinity;
  for (const place of existingPlaces) {
    const key = normalizeName(place.name);
    const sameName = key && (key === candidateKey || key === poiKey);
    const distance = poi ? haversineMeters(place.coordinate, poi.coordinate) : Infinity;
    if (!sameName && distance >= 80) continue;
    // A nearby namesake is stronger evidence than a different shop on the same street.
    const rank = distance < 80 ? (sameName ? 0 : 80) + distance : 160 + (poi ? distance : 0);
    if (rank < best) {
      closest = place;
      best = rank;
    }
  }
  return closest;
}

export function toGuideCandidate({ id, item }: InboxDraft): GuidePlaceCandidate {
  return {
    id, name: item.name, cityHint: item.cityHint ?? null, addressHint: item.addressHint ?? null,
    category: item.category ?? null, tags: item.tags, selected: true, suggestedTimeSlot: null, highlight: null,
  };
}

function extraDetails(item: DraftItem) {
  return {
    note: item.note ?? null,
    tags: item.tags,
    links: item.sourceUrl ? [{ url: item.sourceUrl, title: null }] : [],
  };
}

export function toPlacePayload(item: DraftItem, location: DraftLocation): PlaceCreatePayload {
  const coordinate = location.coordinate;
  if (!isValidWgs84(coordinate.lng, coordinate.lat)) throw new Error('这个位置无效，请重新选点');
  return {
    name: item.name, coordinate,
    address: location.address || item.addressHint || null,
    city: location.city || item.cityHint || null,
    province: location.province, district: location.district, adcode: location.adcode,
    category: item.category ?? null, status: 'want_to_go', ...extraDetails(item),
  };
}

// Local creation and removal share a transaction. On a private server we cannot know
// whether a lost response followed a commit, so record intent before making a write.
async function writeRemote(id: string, write: () => Promise<PlaceDetail>): Promise<PlaceDetail> {
  await draftInbox.markRemotePending(id, true);
  let saved: PlaceDetail;
  try {
    saved = await write();
  } catch (error) {
    if (error instanceof ApiClientError && [400, 401, 403, 404, 409, 413, 422, 429].includes(error.status)) {
      await draftInbox.markRemotePending(id, false);
      throw error;
    }
    throw new Error('未能确认保存结果，请先核对私有地点库');
  }
  await draftInbox.discard(id);
  return saved;
}

export async function saveReviewedDraft(draft: InboxDraft, location: DraftLocation): Promise<PlaceDetail> {
  const payload = toPlacePayload(draft.item, location);
  if (isLocalFirstMode()) return draftInbox.commitPlace(draft.id, payload);
  return writeRemote(draft.id, () => api.createPlace(payload));
}

export async function mergeReviewedDraft(draft: InboxDraft, placeId: string): Promise<PlaceDetail> {
  const delta = extraDetails(draft.item);
  if (isLocalFirstMode()) return draftInbox.mergePlace(draft.id, placeId, delta);
  const existing = await api.getPlace(placeId);
  const patch = buildDraftMergePatch(existing, delta);
  if (Object.keys(patch).length === 0) {
    await draftInbox.discard(draft.id);
    return existing;
  }
  return writeRemote(draft.id, () => api.updatePlace(placeId, patch));
}
