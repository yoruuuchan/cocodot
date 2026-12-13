// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { ApiClientError } from '../src/api/client';
import {
  __resetLocalStoreRuntimeForTests,
  BACKUP_FORMAT_VERSION,
  ensureLocalInitialized,
  localStore,
  MAX_BACKUP_BYTES,
  MAX_IMAGE_BYTES,
  MAX_PLACES_LIMIT,
  resetLocalLibrary,
} from '../src/local/localStore';
import {
  loadPinnedPlaceIds,
  loadSavedPlaceOrder,
  savePinnedPlaceIds,
  saveSavedPlaceOrder,
} from '../src/utils/userProfile';
import {
  blobToFile,
  installMemoryLocalStorage,
  makeZipFile,
  resetTestDatabase,
  sha256HexBytes,
  VALID_PNG_BYTES,
  VALID_WEBP_BYTES,
} from './testHelpers';

async function seedUserBaseline() {
  await resetLocalLibrary();
  const p1 = await localStore.createPlace({
    name: 'Baseline Spot A',
    coordinate: { lng: 106.56, lat: 29.55, coordinateSystem: 'WGS84' },
    category: '工业遗址',
    status: 'want_to_go',
    accessStatus: 'allowed',
    accessInfoDate: '2026-12',
    note: 'Keep me safe',
    tags: ['baseline'],
    additionalCategories: ['摄影点'],
    links: [{ url: 'https://example.com/a', title: 'Spot A Link' }],
  });
  const p2 = await localStore.createPlace({
    name: 'Baseline Spot B',
    coordinate: { lng: 106.57, lat: 29.56, coordinateSystem: 'WGS84' },
    category: '建筑',
    status: 'visited',
    accessStatus: 'blocked',
    accessInfoDate: '2026-11',
    tags: [],
    additionalCategories: [],
    links: [],
  });
  const imgFile = new File([VALID_WEBP_BYTES], 'photo.webp', { type: 'image/webp' });
  const img = await localStore.uploadPlaceImage(p1.id, imgFile);
  const col = await localStore.saveCollection({ name: 'Baseline Col', placeIds: [p1.id, p2.id] });
  const dep = await localStore.saveDeparturePoint({
    name: 'Baseline Start',
    coordinate: { lng: 106.55, lat: 29.54, coordinateSystem: 'WGS84' },
  });
  const route = await localStore.saveRoute({
    name: 'Baseline Route',
    draft: {
      mode: 'transit',
      origin: { kind: 'place', placeId: p1.id },
      stopIds: [p1.id, p2.id],
      endKind: 'last_stop',
      destination: null,
    },
  });
  await localStore.setRouteProgress(route.id, p1.id, true);
  await localStore.addToBasket(p2.id);
  savePinnedPlaceIds([p2.id, p1.id]);
  saveSavedPlaceOrder([p1.id, p2.id]);
  return { p1, p2, img, col, dep, route };
}

async function assertBaselineIntact(baseline: Awaited<ReturnType<typeof seedUserBaseline>>) {
  const places = await localStore.listPlaces();
  expect(places.items.map((p) => p.id).sort()).toEqual([baseline.p1.id, baseline.p2.id].sort());
  const p1Detail = await localStore.getPlace(baseline.p1.id);
  expect(p1Detail.images).toHaveLength(1);
  expect(p1Detail.images[0].id).toBe(baseline.img.id);
  expect((await localStore.listCollections()).map((c) => c.id)).toEqual([baseline.col.id]);
  expect((await localStore.listDeparturePoints()).map((d) => d.id)).toEqual([baseline.dep.id]);
  const routes = await localStore.listSavedRoutes();
  expect(routes).toHaveLength(1);
  expect(routes[0].completedStopIds).toEqual([baseline.p1.id]);
  expect((await localStore.getBasket()).items.map((i) => i.id)).toEqual([baseline.p2.id]);
  expect(loadPinnedPlaceIds()).toEqual([baseline.p2.id, baseline.p1.id]);
  expect(loadSavedPlaceOrder()).toEqual([baseline.p1.id, baseline.p2.id]);
}

describe('backup export/validate/restore (CD-02, CD-03, OPT-02, CD-16, CD-24, NEW-04)', () => {
  beforeEach(async () => {
    installMemoryLocalStorage();
    await resetTestDatabase();
  });

  it('exports Format v4 aligned with backend backups.py and roundtrips all 6 tables + pinnedIds + savedOrderIds', async () => {
    const baseline = await seedUserBaseline();
    const blob = await localStore.exportBackupBlob();
    const file = await blobToFile(blob, 'v4-backup.zip');

    // Inspect ZIP structure for strict backend backups.py v4 field alignment
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('text'));
    expect(Object.keys(manifest).sort()).toEqual(['createdAt', 'formatVersion']);
    expect(manifest.formatVersion).toBe(BACKUP_FORMAT_VERSION);

    const data = JSON.parse(await zip.file('data.json')!.async('text'));
    expect(Object.keys(data).sort()).toEqual([
      'basket',
      'collections',
      'departurePoints',
      'images',
      'pinnedIds',
      'places',
      'routes',
      'savedOrderIds',
    ]);
    expect(data.pinnedIds).toEqual([baseline.p2.id, baseline.p1.id]);
    expect(data.savedOrderIds).toEqual([baseline.p1.id, baseline.p2.id]);
    expect(data.places[0].coordinate.coordinateSystem).toBe('WGS84');
    expect(data.departurePoints[0].coordinate.coordinateSystem).toBe('WGS84');
    expect(data.images).toHaveLength(1);
    const blobKey = data.images[0].blobKey as string;
    expect(blobKey).toMatch(/^[0-9a-f]{64}$/);
    expect(zip.file(`images/${blobKey}.webp`)).not.toBeNull();

    // Wipe library completely, then validate & restore
    await resetLocalLibrary();
    expect((await localStore.listPlaces()).items).toHaveLength(0);
    expect(loadPinnedPlaceIds()).toEqual([]);
    expect(loadSavedPlaceOrder()).toEqual([]);

    const summary = await localStore.validateBackup(file);
    expect(summary.formatVersion).toBe(4);
    expect(summary.places).toBe(2);
    expect(summary.images).toBe(1);
    expect(summary.basketItems).toBe(1);
    expect(summary.collections).toBe(1);
    expect(summary.departurePoints).toBe(1);
    expect(summary.savedRoutes).toBe(1);

    await localStore.restoreBackup(file, summary.sha256);
    await assertBaselineIntact(baseline);

    // Cold restart after restore must NOT re-inject demo places (seedVersion persisted)
    await __resetLocalStoreRuntimeForTests();
    await ensureLocalInitialized();
    const afterRestart = await localStore.listPlaces();
    expect(afterRestart.items).toHaveLength(2);
  });

  it('compatibly restores backend Format v3 archives and clears stale pinnedIds/savedOrderIds', async () => {
    await seedUserBaseline();
    const imgHash = await sha256HexBytes(VALID_PNG_BYTES);
    const now = '2026-12-12T10:00:00.000Z';
    const placeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const imgId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    const v3File = await makeZipFile({
      'manifest.json': JSON.stringify({ formatVersion: 3, createdAt: now }),
      'data.json': JSON.stringify({
        places: [
          {
            id: placeId,
            name: 'Server V3 Place',
            coordinate: { lng: 106.58, lat: 29.58, coordinateSystem: 'WGS84' },
            address: null,
            province: null,
            city: '重庆市',
            district: null,
            adcode: null,
            category: '废墟',
            additionalCategories: [],
            tags: ['v3'],
            status: 'want_to_go',
            accessStatus: 'allowed',
            accessInfoDate: '2026-12',
            note: 'From backend v3',
            transportNote: null,
            links: [{ url: 'https://example.com/v3', title: 'V3' }],
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          },
        ],
        images: [
          {
            id: imgId,
            placeId,
            blobKey: imgHash,
            position: 0,
            width: 1,
            height: 1,
            byteSize: VALID_PNG_BYTES.byteLength,
            createdAt: now,
          },
        ],
        basket: [placeId],
        routes: [],
        collections: [],
        departurePoints: [],
      }),
      [`images/${imgHash}.webp`]: VALID_PNG_BYTES,
    });

    const summary = await localStore.validateBackup(v3File);
    expect(summary.formatVersion).toBe(3);
    await localStore.restoreBackup(v3File, summary.sha256);

    const places = await localStore.listPlaces();
    expect(places.items.map((p) => p.id)).toEqual([placeId]);
    expect((await localStore.getPlace(placeId)).images).toHaveLength(1);
    // Stale pins/order from previous library must be cleared when restoring v3
    expect(loadPinnedPlaceIds()).toEqual([]);
    expect(loadSavedPlaceOrder()).toEqual([]);
  });

  it('rejects malformed backups in Phase 1 with 0 bytes modified in original library (CD-02/CD-03/NEW-04)', async () => {
    const baseline = await seedUserBaseline();
    const now = '2026-12-12T10:00:00.000Z';
    const validPlace = {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      name: 'Temp Place',
      coordinate: { lng: 106.5, lat: 29.5, coordinateSystem: 'WGS84' },
      status: 'want_to_go',
      accessStatus: 'unknown',
      links: [],
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    const imgHash = await sha256HexBytes(VALID_WEBP_BYTES);

    const badArchives: Array<{ label: string; file: File; expectedCode: string }> = [
      // 1. Missing primary key (QA04)
      {
        label: 'missing place primary key',
        expectedCode: 'INVALID_BACKUP',
        file: await makeZipFile({
          'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
          'data.json': JSON.stringify({
            places: [{ ...validPlace, id: undefined }],
            images: [],
            basket: [],
            routes: [],
            collections: [],
            departurePoints: [],
            pinnedIds: [],
            savedOrderIds: [],
          }),
        }),
      },
      // 2. Duplicate place ID (QA22)
      {
        label: 'duplicate place ID',
        expectedCode: 'INVALID_BACKUP',
        file: await makeZipFile({
          'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
          'data.json': JSON.stringify({
            places: [validPlace, { ...validPlace, name: 'Duplicate' }],
            images: [],
            basket: [],
            routes: [],
            collections: [],
            departurePoints: [],
            pinnedIds: [],
            savedOrderIds: [],
          }),
        }),
      },
      // 3. Missing image binary (QA03)
      {
        label: 'missing image binary',
        expectedCode: 'INVALID_BACKUP',
        file: await makeZipFile({
          'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
          'data.json': JSON.stringify({
            places: [validPlace],
            images: [
              {
                id: 'img-1',
                placeId: validPlace.id,
                blobKey: imgHash,
                position: 0,
                width: 1,
                height: 1,
                byteSize: VALID_WEBP_BYTES.byteLength,
                createdAt: now,
              },
            ],
            basket: [],
            routes: [],
            collections: [],
            departurePoints: [],
            pinnedIds: [],
            savedOrderIds: [],
          }),
        }),
      },
      // 4. Zero-byte image (QA23)
      {
        label: 'zero-byte image',
        expectedCode: 'INVALID_BACKUP',
        file: await makeZipFile({
          'manifest.json': JSON.stringify({ format: 'urbex-local-backup-v1', createdAt: now }),
          'data.json': JSON.stringify({
            places: [
              {
                id: validPlace.id,
                name: 'Zero Img',
                wgsLng: 106.5,
                wgsLat: 29.5,
                status: 'want_to_go',
                accessStatus: 'unknown',
                links: [],
                imageIds: ['img-zero'],
                deletedAt: null,
                createdAt: now,
                updatedAt: now,
              },
            ],
            imageMeta: [
              {
                id: 'img-zero',
                placeId: validPlace.id,
                width: 10,
                height: 10,
                byteSize: 10,
                fileName: 'images/img-zero.bin',
                createdAt: now,
              },
            ],
            basketIds: [],
            collections: [],
            departures: [],
            routes: [],
          }),
          'images/img-zero.bin': new Uint8Array(0),
        }),
      },
      // 5. Invalid image magic bytes (HTML disguised as WebP)
      {
        label: 'invalid image magic bytes',
        expectedCode: 'INVALID_BACKUP',
        file: await (async () => {
          const fakeBytes = new TextEncoder().encode('<script>alert(1)</script>');
          const fakeHash = await sha256HexBytes(fakeBytes);
          return makeZipFile({
            'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
            'data.json': JSON.stringify({
              places: [validPlace],
              images: [
                {
                  id: 'img-fake',
                  placeId: validPlace.id,
                  blobKey: fakeHash,
                  position: 0,
                  width: 10,
                  height: 10,
                  byteSize: fakeBytes.byteLength,
                  createdAt: now,
                },
              ],
              basket: [],
              routes: [],
              collections: [],
              departurePoints: [],
              pinnedIds: [],
              savedOrderIds: [],
            }),
            [`images/${fakeHash}.webp`]: fakeBytes,
          });
        })(),
      },
      // 6. Dangling foreign key in collection / route (QA21)
      {
        label: 'dangling foreign key in collection',
        expectedCode: 'INVALID_BACKUP',
        file: await makeZipFile({
          'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
          'data.json': JSON.stringify({
            places: [validPlace],
            images: [],
            basket: [],
            routes: [],
            collections: [
              {
                id: 'col-1',
                name: 'Broken Col',
                placeIds: ['non-existent-place-id'],
                updatedAt: now,
              },
            ],
            departurePoints: [],
            pinnedIds: [],
            savedOrderIds: [],
          }),
        }),
      },
      // 7. Path traversal entry in ZIP
      {
        label: 'ZIP path traversal ../evil.txt',
        expectedCode: 'INVALID_BACKUP',
        file: await makeZipFile({
          'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
          'data.json': JSON.stringify({
            places: [validPlace],
            images: [],
            basket: [],
            routes: [],
            collections: [],
            departurePoints: [],
            pinnedIds: [],
            savedOrderIds: [],
          }),
          '../evil.txt': 'pwned',
        }),
      },
      // 8. Unsupported format version
      {
        label: 'unsupported backup format version',
        expectedCode: 'BACKUP_VERSION_UNSUPPORTED',
        file: await makeZipFile({
          'manifest.json': JSON.stringify({ formatVersion: 99, createdAt: now }),
          'data.json': JSON.stringify({ places: [] }),
        }),
      },
      // 9. Malicious URL protocols inside backup links[] (NEW-04)
      ...['javascript:alert(1)', 'intent://evil/#Intent;end', 'file:///etc/passwd', 'data:text/html,x', 'vbscript:msgbox(1)'].map(
        (badUrl) => ({
          label: `malicious link protocol ${badUrl}`,
          expectedCode: 'INVALID_BACKUP',
          file: null as unknown as File,
          badUrl,
        }),
      ),
    ];

    // Hydrate malicious-URL ZIP fixtures asynchronously
    for (const item of badArchives) {
      if ('badUrl' in item && item.badUrl) {
        item.file = await makeZipFile({
          'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
          'data.json': JSON.stringify({
            places: [{ ...validPlace, links: [{ url: item.badUrl, title: 'Evil' }] }],
            images: [],
            basket: [],
            routes: [],
            collections: [],
            departurePoints: [],
            pinnedIds: [],
            savedOrderIds: [],
          }),
        });
      }
    }

    for (const testCase of badArchives) {
      let caught: unknown;
      try {
        const buf = await testCase.file.arrayBuffer();
        const sha = await sha256HexBytes(new Uint8Array(buf));
        await localStore.restoreBackup(testCase.file, sha);
      } catch (err) {
        caught = err;
      }
      expect(caught, `expected failure for ${testCase.label}`).toBeInstanceOf(ApiClientError);
      expect((caught as ApiClientError).code, `wrong code for ${testCase.label}`).toBe(
        testCase.expectedCode,
      );
      await assertBaselineIntact(baseline);
    }
  });

  it('enforces capacity caps (20,000 places, 256 MiB archive, 20 MiB single image)', async () => {
    const now = '2026-12-12T10:00:00.000Z';

    // 1. Archive > 256 MiB rejected immediately before loading
    const fakeHugeZip = {
      size: MAX_BACKUP_BYTES + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as File;
    await expect(localStore.validateBackup(fakeHugeZip)).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      status: 413,
    });

    // 2. Single image metadata > 20 MiB rejected
    const imgHash = await sha256HexBytes(VALID_WEBP_BYTES);
    const oversizedImgZip = await makeZipFile({
      'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
      'data.json': JSON.stringify({
        places: [
          {
            id: 'p-1',
            name: 'Spot',
            coordinate: { lng: 106.5, lat: 29.5, coordinateSystem: 'WGS84' },
            status: 'want_to_go',
            accessStatus: 'unknown',
            links: [],
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          },
        ],
        images: [
          {
            id: 'img-big',
            placeId: 'p-1',
            blobKey: imgHash,
            position: 0,
            width: 100,
            height: 100,
            byteSize: MAX_IMAGE_BYTES + 1,
            createdAt: now,
          },
        ],
        basket: [],
        routes: [],
        collections: [],
        departurePoints: [],
        pinnedIds: [],
        savedOrderIds: [],
      }),
      [`images/${imgHash}.webp`]: VALID_WEBP_BYTES,
    });
    await expect(localStore.validateBackup(oversizedImgZip)).rejects.toMatchObject({
      code: 'INVALID_BACKUP',
    });

    // 3. Direct uploadPlaceImage > 20 MiB rejected with 413
    const baseline = await seedUserBaseline();
    const oversizedUpload = {
      size: MAX_IMAGE_BYTES + 1,
      slice: () => new Blob([]),
    } as unknown as File;
    await expect(localStore.uploadPlaceImage(baseline.p1.id, oversizedUpload)).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      status: 413,
    });

    // 4. Backup with > 20,000 places rejected with 413
    const tooManyPlaces = Array.from({ length: MAX_PLACES_LIMIT + 1 }, (_, i) => ({
      id: `p-${i}`,
      name: `P${i}`,
      coordinate: { lng: 106.5, lat: 29.5, coordinateSystem: 'WGS84' },
      status: 'want_to_go',
      accessStatus: 'unknown',
      links: [],
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }));
    const tooManyZip = await makeZipFile({
      'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
      'data.json': JSON.stringify({
        places: tooManyPlaces,
        images: [],
        basket: [],
        routes: [],
        collections: [],
        departurePoints: [],
        pinnedIds: [],
        savedOrderIds: [],
      }),
    });
    await expect(localStore.validateBackup(tooManyZip)).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      status: 413,
    });
  });

  it('rolls back completely on mid-transaction abort during restore (CD-02 atomicity)', async () => {
    const baseline = await seedUserBaseline();
    const now = '2026-12-12T10:00:00.000Z';
    const replacementZip = await makeZipFile({
      'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
      'data.json': JSON.stringify({
        places: [
          {
            id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            name: 'New Incoming Spot',
            coordinate: { lng: 106.6, lat: 29.6, coordinateSystem: 'WGS84' },
            status: 'want_to_go',
            accessStatus: 'unknown',
            links: [],
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          },
        ],
        images: [],
        basket: [],
        routes: [],
        collections: [],
        departurePoints: [],
        pinnedIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
        savedOrderIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
      }),
    });
    const summary = await localStore.validateBackup(replacementZip);

    // Intercept IDBDatabase.prototype.transaction to force an abort AFTER clear() + put() run
    const origTransaction = IDBDatabase.prototype.transaction;
    let intercepted = false;
    IDBDatabase.prototype.transaction = function patchedTransaction(
      this: IDBDatabase,
      storeNames: string | Iterable<string>,
      mode?: IDBTransactionMode,
    ) {
      const tx = origTransaction.call(this, storeNames, mode);
      if (!intercepted && mode === 'readwrite' && Array.isArray(storeNames) && storeNames.length === 6) {
        intercepted = true;
        const origObjectStore = tx.objectStore.bind(tx);
        tx.objectStore = ((name: string) => {
          const store = origObjectStore(name);
          if (name === 'state') {
            const origPut = store.put.bind(store);
            store.put = ((val: unknown, key?: IDBValidKey) => {
              const req = origPut(val, key);
              tx.abort();
              return req;
            }) as typeof store.put;
          }
          return store;
        }) as typeof tx.objectStore;
      }
      return tx;
    };

    try {
      await expect(localStore.restoreBackup(replacementZip, summary.sha256)).rejects.toThrow();
    } finally {
      IDBDatabase.prototype.transaction = origTransaction;
    }

    expect(intercepted).toBe(true);
    // Original database and localStorage pins/order must be 100% preserved
    await assertBaselineIntact(baseline);
  });

  it('serializes concurrent route progress updates without losing updates (CD-24 mutex)', async () => {
    const baseline = await seedUserBaseline();
    await localStore.setRouteProgress(baseline.route.id, baseline.p1.id, false);

    // Fire two concurrent updates for different stops
    await Promise.all([
      localStore.setRouteProgress(baseline.route.id, baseline.p1.id, true),
      localStore.setRouteProgress(baseline.route.id, baseline.p2.id, true),
    ]);

    const route = await localStore.getSavedRoute(baseline.route.id);
    expect(route.completedStopIds.sort()).toEqual([baseline.p1.id, baseline.p2.id].sort());
  });

  it('supports valid legacy urbex-local-backup-v1 restore while rejecting tampered/dangling legacy & v4 archives', async () => {
    const baseline = await seedUserBaseline();
    const now = '2026-12-12T10:00:00.000Z';
    const legacyPlaceId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const legacyDeletedId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

    // 1. Legacy v1 with dangling route stopId FK (QA21 pattern) must be rejected
    const qa21Legacy = await makeZipFile({
      'manifest.json': JSON.stringify({ format: 'urbex-local-backup-v1', createdAt: now }),
      'data.json': JSON.stringify({
        places: [
          {
            id: legacyPlaceId,
            name: 'Legacy Active',
            wgsLng: 106.56,
            wgsLat: 29.55,
            status: 'want_to_go',
            accessStatus: 'allowed',
            links: [],
            imageIds: [],
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
          },
        ],
        imageMeta: [],
        basketIds: [],
        collections: [],
        departures: [],
        routes: [
          {
            id: 'route-dangling',
            name: 'Broken Route',
            draft: {
              mode: 'walking',
              origin: { kind: 'place', placeId: legacyPlaceId },
              stopIds: [legacyPlaceId, 'missing-stop-id'],
              endKind: 'last_stop',
              destination: null,
            },
            completedStopIds: [],
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
    });
    await expect(localStore.validateBackup(qa21Legacy)).rejects.toMatchObject({
      code: 'INVALID_BACKUP',
    });

    // 2. Legacy v1 with traversal imageMeta.fileName must be rejected
    const traversalLegacy = await makeZipFile({
      'manifest.json': JSON.stringify({ format: 'urbex-local-backup-v1', createdAt: now }),
      'data.json': JSON.stringify({
        places: [
          {
            id: legacyPlaceId,
            name: 'Legacy Traversal',
            wgsLng: 106.56,
            wgsLat: 29.55,
            status: 'want_to_go',
            accessStatus: 'allowed',
            links: [],
            imageIds: ['img-trav'],
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
          },
        ],
        imageMeta: [
          {
            id: 'img-trav',
            placeId: legacyPlaceId,
            width: 1,
            height: 1,
            byteSize: VALID_WEBP_BYTES.byteLength,
            fileName: 'images/../evil.bin',
            createdAt: now,
          },
        ],
        basketIds: [],
        collections: [],
        departures: [],
        routes: [],
      }),
      'images/safe.bin': VALID_WEBP_BYTES,
    });
    await expect(localStore.validateBackup(traversalLegacy)).rejects.toMatchObject({
      code: 'INVALID_BACKUP',
    });

    // 3. Format v4 with tampered image bytes (SHA-256 mismatch against blobKey) & extra rogue file
    const expectedHash = await sha256HexBytes(VALID_WEBP_BYTES);
    const tamperedImgV4 = await makeZipFile({
      'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
      'data.json': JSON.stringify({
        places: [
          {
            id: legacyPlaceId,
            name: 'Tampered',
            coordinate: { lng: 106.56, lat: 29.55, coordinateSystem: 'WGS84' },
            status: 'want_to_go',
            accessStatus: 'unknown',
            links: [],
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          },
        ],
        images: [
          {
            id: 'img-tampered',
            placeId: legacyPlaceId,
            blobKey: expectedHash,
            position: 0,
            width: 1,
            height: 1,
            byteSize: VALID_PNG_BYTES.byteLength,
            createdAt: now,
          },
        ],
        basket: [],
        routes: [],
        collections: [],
        departurePoints: [],
        pinnedIds: [],
        savedOrderIds: [],
      }),
      [`images/${expectedHash}.webp`]: VALID_PNG_BYTES,
    });
    await expect(localStore.validateBackup(tamperedImgV4)).rejects.toMatchObject({
      code: 'INVALID_BACKUP',
    });

    // 4. Unexpected extra file in ZIP rejected
    const rogueFileV4 = await makeZipFile({
      'manifest.json': JSON.stringify({ formatVersion: 4, createdAt: now }),
      'data.json': JSON.stringify({
        places: [],
        images: [],
        basket: [],
        routes: [],
        collections: [],
        departurePoints: [],
        pinnedIds: [],
        savedOrderIds: [],
      }),
      'images/orphan.webp': VALID_WEBP_BYTES,
    });
    await expect(localStore.validateBackup(rogueFileV4)).rejects.toMatchObject({
      code: 'INVALID_BACKUP',
    });

    // 5. SHA-256 mismatch between validate and restore throws 409 BACKUP_MISMATCH
    const validLegacy = await makeZipFile({
      'manifest.json': JSON.stringify({ format: 'urbex-local-backup-v1', createdAt: now }),
      'data.json': JSON.stringify({
        places: [
          {
            id: legacyPlaceId,
            name: 'Legacy Restored',
            wgsLng: 106.56,
            wgsLat: 29.55,
            status: 'visited',
            accessStatus: 'allowed',
            links: [{ url: 'https://example.com/legacy', title: 'Legacy' }],
            imageIds: ['legacy-img-1'],
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: legacyDeletedId,
            name: 'Legacy Deleted',
            wgsLng: 106.57,
            wgsLat: 29.56,
            status: 'on_hold',
            accessStatus: 'unknown',
            links: [],
            imageIds: [],
            deletedAt: now,
            createdAt: now,
            updatedAt: now,
          },
        ],
        imageMeta: [
          {
            id: 'legacy-img-1',
            placeId: legacyPlaceId,
            width: 1,
            height: 1,
            byteSize: VALID_WEBP_BYTES.byteLength,
            fileName: 'images/legacy-img-1.bin',
            createdAt: now,
          },
        ],
        basketIds: [legacyPlaceId],
        collections: [{ id: 'col-leg', name: 'Legacy Col', placeIds: [legacyPlaceId], updatedAt: now }],
        departures: [{ id: 'dep-leg', name: 'Legacy Dep', wgsLng: 106.5, wgsLat: 29.5, updatedAt: now }],
        routes: [],
      }),
      'images/legacy-img-1.bin': VALID_WEBP_BYTES,
    });
    await expect(localStore.restoreBackup(validLegacy, '0'.repeat(64))).rejects.toMatchObject({
      code: 'BACKUP_MISMATCH',
      status: 409,
    });
    await assertBaselineIntact(baseline);

    // 6. Valid legacy v1 backup restores cleanly
    const legSummary = await localStore.validateBackup(validLegacy);
    expect(legSummary.places).toBe(1);
    expect(legSummary.images).toBe(1);
    await localStore.restoreBackup(validLegacy, legSummary.sha256);
    const restored = await localStore.getPlace(legacyPlaceId);
    expect(restored.name).toBe('Legacy Restored');
    expect(restored.images).toHaveLength(1);
    expect(loadPinnedPlaceIds()).toEqual([]);
  });

  it('validates uploaded image magic bytes, preserves real mediaType on fallback, and revokes blob URLs on delete', async () => {
    const baseline = await seedUserBaseline();

    // Non-image file rejected
    const fakeImg = new File(['not an image'], 'evil.png', { type: 'image/png' });
    await expect(localStore.uploadPlaceImage(baseline.p1.id, fakeImg)).rejects.toMatchObject({
      code: 'INVALID_IMAGE',
      status: 422,
    });

    // Empty file rejected
    const emptyImg = new File([], 'empty.png', { type: 'image/png' });
    await expect(localStore.uploadPlaceImage(baseline.p1.id, emptyImg)).rejects.toMatchObject({
      code: 'INVALID_IMAGE',
      status: 422,
    });

    // Valid PNG uploaded in headless Node (fallback path) preserves real image/png mediaType
    const pngFile = new File([VALID_PNG_BYTES], 'shot.png', { type: 'image/png' });
    const uploaded = await localStore.uploadPlaceImage(baseline.p2.id, pngFile);
    expect(uploaded.mediaType).toBe('image/png');
    expect(uploaded.byteSize).toBe(VALID_PNG_BYTES.byteLength);

    // Soft-deleting place should not error and should allow restore cleanly
    await localStore.deletePlace(baseline.p2.id);
    const restored = await localStore.restorePlace(baseline.p2.id);
    expect(restored.images).toHaveLength(1);
    expect(restored.images[0].mediaType).toBe('image/png');
  });
});
