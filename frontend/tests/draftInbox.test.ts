// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { toWgs84 } from '../src/local/coords';
import type { DraftBatch } from '../src/local/draftExchange';
import { buildDraftMergePatch, draftInbox, type DraftOrigin, type RelayConfig } from '../src/local/draftInbox';
import {
  __resetLocalStoreRuntimeForTests,
  clearAllLocalData,
  localStore,
  resetLocalLibrary,
} from '../src/local/localStore';
import {
  blobToFile,
  installMemoryLocalStorage,
  resetTestDatabase,
  VALID_WEBP_BYTES,
} from './testHelpers';

const coordinate = { lng: 106.56, lat: 29.54, coordinateSystem: 'WGS84' } as const;
const relayOrigin = {
  kind: 'relay',
  relayUrl: 'http://127.0.0.1:8321',
  batchId: '9fa72ee2-0573-4abc-9fb1-56403e3a6be2',
  senderId: 'simulated-sender',
  receivedAt: '2026-12-21T03:00:00.000Z',
} satisfies DraftOrigin;
const relayConfig: RelayConfig = {
  relayUrl: relayOrigin.relayUrl,
  receiverToken: 'test-receiver-token',
};

function makeBatch(count = 1): DraftBatch {
  return {
    formatVersion: 1,
    items: Array.from({ length: count }, (_, index) => ({
      name: 'Synthetic draft ' + (index + 1),
      cityHint: index % 2 === 0 ? '重庆' : '成都',
      tags: ['拍摄'],
      sourceUrl: 'https://example.org/synthetic-source',
    })),
  };
}

beforeEach(async () => {
  installMemoryLocalStorage();
  await resetTestDatabase();
});

afterEach(async () => {
  await __resetLocalStoreRuntimeForTests();
});

describe('draft inbox database', () => {
  it('adds inbox stores on upgrade from version 1 and preserves places, images and the basket', async () => {
    const legacyId = '7ecb4d3d-2e5f-4135-9d43-42879cbcc6ea';
    const now = '2025-06-07T08:09:10.000Z';
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('urbex-route-local-v1', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const places = db.createObjectStore('places', { keyPath: 'id' });
        const images = db.createObjectStore('images', { keyPath: 'id' });
        images.createIndex('placeId', 'placeId');
        db.createObjectStore('collections', { keyPath: 'id' });
        db.createObjectStore('departures', { keyPath: 'id' });
        db.createObjectStore('routes', { keyPath: 'id' });
        const state = db.createObjectStore('state', { keyPath: 'key' });
        places.put({
          id: legacyId,
          name: 'Legacy point',
          wgsLng: coordinate.lng,
          wgsLat: coordinate.lat,
          status: 'visited',
          accessStatus: 'allowed',
          tags: [],
          additionalCategories: [],
          links: [],
          note: 'Legacy note',
          imageIds: ['legacy-image'],
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        });
        images.put({
          id: 'legacy-image',
          placeId: legacyId,
          blob: new Blob([VALID_WEBP_BYTES], { type: 'image/webp' }),
          width: 1,
          height: 1,
          byteSize: VALID_WEBP_BYTES.length,
          createdAt: now,
        });
        state.put({ key: 'singleton', basketIds: [legacyId], seeded: true, seedVersion: 2 });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });

    expect(await draftInbox.list()).toEqual([]);
    expect(await draftInbox.receive(makeBatch(), { kind: 'file' })).toBe(1);
    expect(await draftInbox.getRelay()).toBeNull();
    expect(await localStore.getPlace(legacyId)).toMatchObject({
      name: 'Legacy point',
      note: 'Legacy note',
      coordinate,
      images: [{ id: 'legacy-image', mediaType: 'image/webp' }],
    });
    expect((await localStore.getBasket()).items.map(({ id }) => id)).toEqual([legacyId]);
  });

  it('validates the entire batch before writing even when the bad item comes later', async () => {
    const batch = makeBatch(42);
    batch.items[16].name = ' ';
    await expect(draftInbox.receive(batch, relayOrigin)).rejects.toMatchObject({ path: 'items.16.name' });
    expect(await draftInbox.list()).toEqual([]);
    batch.items[16].name = 'Fixed synthetic draft';
    expect(await draftInbox.receive(batch, relayOrigin)).toBe(42);
  });

  it('receives 42 once, saves 28 and resumes the remaining 14 without network access', async () => {
    await resetLocalLibrary();
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Offline test'));
    const batch = makeBatch(42);
    const arrivals = await Promise.all([
      draftInbox.receive(batch, relayOrigin),
      draftInbox.receive(batch, relayOrigin),
    ]);
    expect(arrivals.sort((a, b) => b - a)).toEqual([42, 0]);
    expect((await localStore.listPlaces()).items).toEqual([]);
    const drafts = await draftInbox.list();
    expect(drafts.map((draft) => draft.item)).toEqual(batch.items);
    expect(new Set(drafts.map((draft) => draft.id)).size).toBe(42);

    await Promise.all(drafts.slice(0, 28).map((draft) => draftInbox.commitPlace(draft.id, {
      name: draft.item.name,
      city: draft.item.cityHint,
      tags: draft.item.tags,
      coordinate,
    })));
    await __resetLocalStoreRuntimeForTests();
    expect((await localStore.listPlaces()).items).toHaveLength(28);
    expect(await draftInbox.receive(batch, relayOrigin)).toBe(0);
    expect(await draftInbox.list()).toEqual(drafts.slice(28));

    await Promise.all(drafts.slice(28).map(({ id }) => draftInbox.discard(id)));
    await __resetLocalStoreRuntimeForTests();
    expect(await draftInbox.receive(batch, relayOrigin)).toBe(0);
    expect(await draftInbox.list()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rolls back the receipt and every queued draft when a receipt transaction aborts', async () => {
    const original = IDBObjectStore.prototype.add;
    let queued = 0;
    const adding = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(
      function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        const request = original.call(this, value, key);
        if (this.name === 'drafts' && ++queued === 2) {
          request.addEventListener('success', () => this.transaction.abort(), { once: true });
        }
        return request;
      },
    );

    const batch = makeBatch(42);
    await expect(draftInbox.receive(batch, relayOrigin)).rejects.toThrow();
    adding.mockRestore();
    await __resetLocalStoreRuntimeForTests();
    expect(await draftInbox.list()).toEqual([]);
    expect(await draftInbox.receive(batch, relayOrigin)).toBe(42);
    expect(await draftInbox.list()).toHaveLength(42);
  });

  it('keeps receipts for two weeks after local arrival and keys them by relay and batch', async () => {
    const start = Date.parse('2026-12-21T06:00:00.000Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    const batch = makeBatch();
    expect(await draftInbox.receive(batch, relayOrigin)).toBe(1);
    await draftInbox.discard((await draftInbox.list())[0].id);
    clock.mockReturnValue(start + 14 * 24 * 60 * 60 * 1000 - 1);
    expect(await draftInbox.receive(batch, relayOrigin)).toBe(0);
    expect(await draftInbox.receive(batch, {
      ...relayOrigin,
      relayUrl: 'http://127.0.0.1:8322',
    })).toBe(1);
  });

  it('persists manual coordinates and blocks duplicate private server saves across restarts', async () => {
    await resetLocalLibrary();
    await draftInbox.receive(makeBatch(), { kind: 'paste' });
    const [draft] = await draftInbox.list();
    const selectedCoordinate = { ...coordinate, coordinateSystem: 'GCJ02' } as const;
    await draftInbox.selectCoordinate(draft.id, selectedCoordinate);
    await expect(draftInbox.selectCoordinate(draft.id, { ...coordinate, lat: 120 }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const attempts = await Promise.allSettled([
      draftInbox.markRemotePending(draft.id, true),
      draftInbox.markRemotePending(draft.id, true),
    ]);
    expect(attempts[0].status).toBe('fulfilled');
    expect(attempts[1]).toMatchObject({ status: 'rejected', reason: { code: 'REQUEST_ERROR', status: 409 } });
    await __resetLocalStoreRuntimeForTests();
    expect(await draftInbox.list()).toEqual([{ ...draft, selectedCoordinate, remotePending: true }]);
    await expect(draftInbox.markRemotePending(draft.id, true)).rejects.toMatchObject({ status: 409 });
    await expect(draftInbox.commitPlace(draft.id, { name: draft.item.name, coordinate }))
      .rejects.toMatchObject({ status: 409 });
    const place = await localStore.createPlace({ name: 'Target for blocked merge', coordinate });
    await expect(draftInbox.mergePlace(draft.id, place.id, { note: 'Blocked addition' }))
      .rejects.toMatchObject({ status: 409 });
    expect(await localStore.getPlace(place.id)).toEqual(place);

    await expect(draftInbox.edit(draft.id, { ...draft.item, name: '' }))
      .rejects.toMatchObject({ path: 'name' });
    expect((await draftInbox.list())[0].selectedCoordinate).toEqual(selectedCoordinate);
    await draftInbox.edit(draft.id, { ...draft.item, name: ' Edited point ', tags: [' 巷道 ', '巷道'] });
    expect(await draftInbox.list()).toEqual([{
      ...draft,
      item: { ...draft.item, name: 'Edited point', tags: ['巷道'] },
      remotePending: true,
    }]);

    await draftInbox.markRemotePending(draft.id, false);
    await draftInbox.selectCoordinate(draft.id, selectedCoordinate);
    await draftInbox.selectCoordinate(draft.id, null);
    expect((await draftInbox.list())[0].remotePending).toBeUndefined();
    expect((await draftInbox.list())[0].selectedCoordinate).toBeUndefined();
  });

  it('leaves the draft available after failed validation or a failed place transaction', async () => {
    await resetLocalLibrary();
    await draftInbox.receive(makeBatch(), { kind: 'file' });
    const [draft] = await draftInbox.list();
    const payload = { name: draft.item.name, coordinate: { ...coordinate, coordinateSystem: 'GCJ02' as const } };
    await expect(draftInbox.commitPlace(draft.id, {
      ...payload,
      coordinate: { ...coordinate, lat: 100 },
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(draftInbox.commitPlace(draft.id, {
      ...payload,
      links: [{ url: 'javascript:throw 0' }],
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const original = IDBObjectStore.prototype.delete;
    const deleting = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(
      function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
        if (this.name === 'drafts') throw new DOMException('Synthetic write failure', 'QuotaExceededError');
        return original.call(this, key);
      },
    );
    await expect(draftInbox.commitPlace(draft.id, payload)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    deleting.mockRestore();
    await __resetLocalStoreRuntimeForTests();
    expect(await draftInbox.list()).toEqual([draft]);
    expect((await localStore.listPlaces()).items).toEqual([]);

    const attempts = await Promise.allSettled([
      draftInbox.commitPlace(draft.id, payload),
      draftInbox.commitPlace(draft.id, payload),
    ]);
    expect(attempts[0]).toMatchObject({
      status: 'fulfilled',
      value: { name: draft.item.name, coordinate: toWgs84(payload.coordinate), status: 'want_to_go' },
    });
    expect(attempts[1]).toMatchObject({ status: 'rejected', reason: { code: 'NOT_FOUND' } });
    expect(await draftInbox.list()).toEqual([]);
    expect((await localStore.listPlaces()).items).toHaveLength(1);
  });

  it('merges approved additions into current place data across two database connections', async () => {
    await resetLocalLibrary();
    const place = await localStore.createPlace({
      name: 'Existing synthetic point',
      coordinate,
      category: '建筑',
      note: 'Existing note',
      tags: ['既有'],
      links: [{ url: 'https://example.org/existing', title: 'Existing title' }],
    });
    await draftInbox.receive(makeBatch(2), { kind: 'file' });
    const [first, second] = await draftInbox.list();
    vi.resetModules();
    const { draftInbox: otherInbox, __resetLocalStoreRuntimeForTests: closeConnection } =
      await import('../src/local/localStore');
    try {
      await Promise.all([
        draftInbox.mergePlace(first.id, place.id, {
          name: 'Unapproved name',
          note: 'First addition',
          tags: ['既有', '新增一'],
          links: [{ url: place.links[0].url, title: 'Unapproved title' }, { url: 'https://example.org/first' }],
        }),
        otherInbox.mergePlace(second.id, place.id, {
          note: 'Second addition',
          tags: ['新增二'],
          links: [{ url: 'https://example.org/second' }],
        }),
        localStore.updatePlace(place.id, { status: 'visited' }),
      ]);
    } finally {
      await closeConnection();
    }
    const merged = await localStore.getPlace(place.id);
    expect(merged).toMatchObject({ name: place.name, coordinate, category: place.category, status: 'visited' });
    expect(merged.note?.split('\n\n')).toEqual(expect.arrayContaining(['Existing note', 'First addition', 'Second addition']));
    expect(merged.tags).toEqual(expect.arrayContaining(['既有', '新增一', '新增二']));
    expect(merged.links).toEqual(expect.arrayContaining([
      place.links[0], { url: 'https://example.org/first', title: null }, { url: 'https://example.org/second', title: null },
    ]));
    expect(merged.links).toHaveLength(3);
    expect(merged.tags).toHaveLength(3);
    expect(buildDraftMergePatch(merged, { note: 'First addition', tags: ['既有'], links: place.links })).toEqual({});
    expect(await draftInbox.list()).toEqual([]);
  });

  it('keeps a draft and the current place intact when an additive merge exceeds a field limit', async () => {
    await resetLocalLibrary();
    const place = await localStore.createPlace({ name: 'Existing place', coordinate, note: 'x'.repeat(10_000) });
    await draftInbox.receive(makeBatch(), { kind: 'paste' });
    const drafts = await draftInbox.list();
    await expect(draftInbox.mergePlace(drafts[0].id, place.id, { note: 'Overflow', tags: ['新增'] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 422 });
    expect(await localStore.getPlace(place.id)).toEqual(place);
    expect(await draftInbox.list()).toEqual(drafts);
  });

  it('rejects extra tags, links and oversized link titles without truncating approved additions', () => {
    const existing = {
      note: null,
      tags: Array.from({ length: 50 }, (_, index) => 'Tag ' + index),
      links: Array.from({ length: 50 }, (_, index) => ({ url: 'https://example.org/' + index })),
    };
    expect(() => buildDraftMergePatch(existing, { tags: ['One more tag'] })).toThrow('50 个标签');
    expect(() => buildDraftMergePatch(existing, { links: [{ url: 'https://example.org/addition' }] }))
      .toThrow('50 个链接');
    const url = 'https://example.org/valid-title';
    const title = '🌉'.repeat(160);
    const target = { ...existing, links: [] };
    expect(buildDraftMergePatch(target, { links: [{ url, title }] })).toEqual({ links: [{ url, title }] });
    expect(() => buildDraftMergePatch(target, { links: [{ url, title: title + '🌉' }] })).toThrow('160 字');
  });

  it('leaves inbox, receipt and pairing state outside backup and restore and clears them on explicit reset', async () => {
    await resetLocalLibrary();
    const place = await localStore.createPlace({ name: 'Synthetic saved place', coordinate });
    await draftInbox.setRelay(relayConfig);
    await draftInbox.receive(makeBatch(), relayOrigin);
    const drafts = await draftInbox.list();
    const backup = await blobToFile(await localStore.exportBackupBlob());
    const zip = await JSZip.loadAsync(await backup.arrayBuffer());
    expect(Object.keys(zip.files).sort()).toEqual(['data.json', 'images/', 'manifest.json']);
    const exported = await zip.file('data.json')!.async('string');
    for (const privateValue of [relayConfig.receiverToken, relayConfig.relayUrl, relayOrigin.batchId, drafts[0].item.name]) {
      expect(exported).not.toContain(privateValue);
    }

    const summary = await localStore.validateBackup(backup);
    await localStore.restoreBackup(backup, summary.sha256);
    await __resetLocalStoreRuntimeForTests();
    expect(await localStore.getPlace(place.id)).toEqual(place);
    expect(await draftInbox.getRelay()).toEqual(relayConfig);
    expect(await draftInbox.list()).toEqual(drafts);
    await draftInbox.discard(drafts[0].id);
    expect(await draftInbox.receive(makeBatch(), relayOrigin)).toBe(0);

    await draftInbox.setRelay(null);
    expect(await draftInbox.getRelay()).toBeNull();
    await draftInbox.setRelay(relayConfig);
    await draftInbox.receive(makeBatch(), { kind: 'file' });
    await clearAllLocalData();
    expect(await draftInbox.getRelay()).toBeNull();
    expect(await draftInbox.list()).toEqual([]);
    expect((await localStore.listPlaces()).items).toEqual([]);
    await localStore.restoreBackup(backup, summary.sha256);
    expect(await draftInbox.getRelay()).toBeNull();
    expect(await draftInbox.list()).toEqual([]);
    expect(await draftInbox.receive(makeBatch(), relayOrigin)).toBe(1);
  });
});
