// SPDX-License-Identifier: AGPL-3.0-only
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  __resetLocalStoreRuntimeForTests,
  getCoordinateQuarantineReport,
  localStore,
  markCoordinateQuarantineNotified,
} from '../src/local/localStore';
import { isValidWgs84 } from '../src/local/coords';
import { fitCameraToPoints } from '../src/components/MapCanvas/safeCamera';
import { resetTestDatabase } from './testHelpers';

const DB_NAME = 'urbex-route-local-v1';

function legacyPlace(id: string, wgsLng: number, wgsLat: number) {
  return {
    id,
    name: `Legacy ${id}`,
    wgsLng,
    wgsLat,
    address: null,
    province: null,
    city: null,
    district: null,
    adcode: null,
    category: null,
    additionalCategories: [],
    tags: [],
    status: 'want_to_visit',
    accessStatus: 'unknown',
    accessInfoDate: null,
    note: null,
    transportNote: null,
    links: [],
    imageIds: [],
    deletedAt: null,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
}

async function writeRaw(
  storeName: 'places' | 'departures' | 'state',
  record: unknown,
): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function readRaw<T>(storeName: 'places' | 'departures', key: string): Promise<T | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const request = tx.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** A MapLibre stand-in that rejects coordinates exactly the way the real library does. */
function strictCamera() {
  const fail = (lng: number, lat: number) => {
    if (!(lng >= -180 && lng <= 180)) {
      throw new Error('Invalid LngLat longitude value: must be between -180 and 180');
    }
    if (!(lat >= -90 && lat <= 90)) {
      throw new Error('Invalid LngLat latitude value: must be between -90 and 90');
    }
  };
  return {
    calls: [] as string[],
    easeTo(options: { center: [number, number] }) {
      fail(options.center[0], options.center[1]);
      this.calls.push('easeTo');
    },
    fitBounds(bounds: { length: number }) {
      if (bounds.length < 2) throw new Error('fitBounds called without usable points');
      this.calls.push('fitBounds');
    },
  };
}

function strictBounds() {
  const points: Array<[number, number]> = [];
  return {
    extend(point: [number, number]) {
      if (!(point[0] >= -180 && point[0] <= 180)) {
        throw new Error('Invalid LngLat longitude value: must be between -180 and 180');
      }
      if (!(point[1] >= -90 && point[1] <= 90)) {
        throw new Error('Invalid LngLat latitude value: must be between -90 and 90');
      }
      points.push(point);
    },
    get length() {
      return points.length;
    },
  };
}

const fitOptions = {
  duration: 0,
  singleZoom: 13.5,
  maxZoom: 14.5,
  padding: { top: 40, left: 40, right: 40, bottom: 40 },
};

/**
 * Rewrite the singleton state the way the previous release left it: no coordinate-quarantine
 * marker yet. The migration is versioned, so this is what an in-place upgrade sees.
 */
async function markLibraryAsPreHotfix(): Promise<void> {
  await writeRaw('state', { key: 'singleton', basketIds: [], seeded: true, seedVersion: 2 });
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterEach(async () => {
  await __resetLocalStoreRuntimeForTests();
});

describe('legacy out-of-range coordinates', () => {
  it('rejects 181/91 as a WGS-84 position and keeps normal coordinates', () => {
    expect(isValidWgs84(181, 91)).toBe(false);
    expect(isValidWgs84(106.565, 29.555)).toBe(true);
    expect(isValidWgs84(Number.NaN, 29.555)).toBe(false);
    expect(isValidWgs84(0, 0)).toBe(true);
  });

  it('reads a library holding lng 181 / lat 91 without handing it to the map', async () => {
    await localStore.listPlaces();
    await writeRaw('places', legacyPlace('legacy-outside', 181, 91));
    await writeRaw('places', legacyPlace('legacy-fine', 106.5772, 29.5572));
    await markLibraryAsPreHotfix();
    await __resetLocalStoreRuntimeForTests();

    const { items } = await localStore.listPlaces();
    const ids = items.map((item) => item.id);
    expect(ids).not.toContain('legacy-outside');
    expect(ids).toContain('legacy-fine');

    // Non-destructive: the row and its original numbers are still in the database.
    const stored = await readRaw<{ wgsLng: number; wgsLat: number; coordinateQuarantine?: unknown }>(
      'places',
      'legacy-outside',
    );
    expect(stored?.wgsLng).toBe(181);
    expect(stored?.wgsLat).toBe(91);
    expect(stored?.coordinateQuarantine).toBeTruthy();

    await expect(localStore.getPlaceFilters()).resolves.toBeTruthy();
    await expect(localStore.getPlace('legacy-outside')).resolves.toBeTruthy();
  });

  it('reports the quarantine once and stops counting on the next launch', async () => {
    await localStore.listPlaces();
    await writeRaw('places', legacyPlace('legacy-outside', 181, 91));
    await markLibraryAsPreHotfix();
    await __resetLocalStoreRuntimeForTests();

    const first = await getCoordinateQuarantineReport();
    expect(first).toEqual({ count: 1, notified: false });

    await markCoordinateQuarantineNotified();
    expect(await getCoordinateQuarantineReport()).toEqual({ count: 1, notified: true });

    // A restart keeps the same report: the migration runs once per install.
    await __resetLocalStoreRuntimeForTests();
    expect(await getCoordinateQuarantineReport()).toEqual({ count: 1, notified: true });
  });

  it('quarantines an invalid departure point as well', async () => {
    await localStore.listPlaces();
    await writeRaw('departures', {
      id: 'legacy-departure',
      name: 'Legacy departure',
      wgsLng: 200,
      wgsLat: 91,
      updatedAt: '2025-01-01T00:00:00.000Z',
    });
    await markLibraryAsPreHotfix();
    await __resetLocalStoreRuntimeForTests();

    const departures = await localStore.listDeparturePoints();
    expect(departures.map((departure) => departure.id)).not.toContain('legacy-departure');
    expect((await getCoordinateQuarantineReport()).count).toBe(1);
  });

  it('switching to the vector map with a poisoned library cannot throw', async () => {
    const camera = strictCamera();
    // The style load path used to feed every stored place straight into `LngLatBounds.extend`.
    expect(() => {
      const raw = strictBounds();
      raw.extend([181, 91]);
    }).toThrow(/longitude|latitude/);

    const places = [
      { lng: 106.5772, lat: 29.5572 },
      { lng: 181, lat: 91 },
      { lng: Number.NaN, lat: 29.5 },
      { lng: -106.5, lat: 91.4 },
      { lng: 106.58, lat: 29.6 },
    ];
    expect(() => fitCameraToPoints(camera, strictBounds, places, fitOptions)).not.toThrow();
    expect(camera.calls).toEqual(['fitBounds']);
  });

  it('leaves the camera alone when every point is unusable', () => {
    const camera = strictCamera();
    expect(fitCameraToPoints(camera, strictBounds, [{ lng: 181, lat: 91 }], fitOptions)).toBe(false);
    expect(camera.calls).toEqual([]);
  });

  it('still fits a single usable point', () => {
    const camera = strictCamera();
    expect(
      fitCameraToPoints(camera, strictBounds, [{ lng: 181, lat: 91 }, { lng: 106.58, lat: 29.56 }], fitOptions),
    ).toBe(true);
    expect(camera.calls).toEqual(['easeTo']);
  });
});
