// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetLocalStoreRuntimeForTests,
  DEMO_COLLECTION_ID,
  DEMO_COLLECTION_NAME,
  ensureLocalInitialized,
  localStore,
  resetLocalLibrary,
  seedDemoDataset,
} from '../src/local/localStore';
import { DEMO_SEED_PLACES } from '../src/local/seedDemo';
import {
  loadPinnedPlaceIds,
  loadSavedPlaceOrder,
  savePinnedPlaceIds,
  saveSavedPlaceOrder,
} from '../src/utils/userProfile';
import { installMemoryLocalStorage, resetTestDatabase } from './testHelpers';

describe('demo seed non-destructive merge and resetLocalLibrary (CD-01)', () => {
  beforeEach(async () => {
    installMemoryLocalStorage();
    await resetTestDatabase();
  });

  it('merges demo places into independent collection "示例 · 重庆" without overwriting user library', async () => {
    // Start with a clean user library containing custom place, collection, departure, route, basket, pins, order
    await resetLocalLibrary();
    const userPlace = await localStore.createPlace({
      name: 'User Private Spot',
      coordinate: { lng: 106.51, lat: 29.51, coordinateSystem: 'WGS84' },
      category: '废墟',
      note: 'Do not wipe me',
      status: 'visited',
      accessStatus: 'allowed',
      tags: ['private'],
      additionalCategories: [],
      links: [{ url: 'https://example.com/private', title: 'Private Ref' }],
    });
    const userCollection = await localStore.saveCollection({
      name: 'My Personal Album',
      placeIds: [userPlace.id],
    });
    const userDeparture = await localStore.saveDeparturePoint({
      name: 'My Home',
      coordinate: { lng: 106.52, lat: 29.52, coordinateSystem: 'WGS84' },
    });
    const userRoute = await localStore.saveRoute({
      name: 'My Private Route',
      draft: {
        mode: 'walking',
        origin: {
          kind: 'pin',
          name: 'My Home',
          coordinate: { lng: 106.52, lat: 29.52, coordinateSystem: 'WGS84' },
        },
        stopIds: [userPlace.id],
        endKind: 'last_stop',
        destination: null,
      },
    });
    await localStore.addToBasket(userPlace.id);
    savePinnedPlaceIds([userPlace.id]);
    saveSavedPlaceOrder([userPlace.id]);

    // Trigger demo import (formerly wiped everything!)
    await seedDemoDataset();

    const places = await localStore.listPlaces();
    expect(places.items.some((p) => p.id === userPlace.id && p.name === 'User Private Spot')).toBe(true);
    expect(places.items.length).toBe(1 + DEMO_SEED_PLACES.length);

    const collections = await localStore.listCollections();
    expect(collections.some((c) => c.id === userCollection.id && c.name === 'My Personal Album')).toBe(true);
    const demoCol = collections.find((c) => c.id === DEMO_COLLECTION_ID);
    expect(demoCol?.name).toBe(DEMO_COLLECTION_NAME);
    expect(demoCol?.placeIds).toHaveLength(DEMO_SEED_PLACES.length);

    const departures = await localStore.listDeparturePoints();
    expect(departures.some((d) => d.id === userDeparture.id)).toBe(true);

    const routes = await localStore.listSavedRoutes();
    expect(routes.some((r) => r.id === userRoute.id)).toBe(true);

    // User basket, pins, and saved order must remain completely intact
    const basket = await localStore.getBasket();
    expect(basket.items.map((i) => i.id)).toEqual([userPlace.id]);
    expect(loadPinnedPlaceIds()).toEqual([userPlace.id]);
    expect(loadSavedPlaceOrder()).toEqual([userPlace.id]);

    // Edit one demo place, then import demo dataset again -> idempotent, no duplicates, user edit preserved
    await localStore.updatePlace(DEMO_SEED_PLACES[0].id, { note: 'Edited by user' });
    await seedDemoDataset();
    await seedDemoDataset();

    const placesAfterRepeat = await localStore.listPlaces();
    expect(placesAfterRepeat.items.length).toBe(1 + DEMO_SEED_PLACES.length);
    const editedDemo = await localStore.getPlace(DEMO_SEED_PLACES[0].id);
    expect(editedDemo.note).toBe('Edited by user');
  });

  it('resetLocalLibrary atomically clears all stores + profile state and prevents cold-restart demo reseed', async () => {
    await seedDemoDataset();
    savePinnedPlaceIds([DEMO_SEED_PLACES[0].id]);
    saveSavedPlaceOrder([DEMO_SEED_PLACES[1].id, DEMO_SEED_PLACES[0].id]);

    await resetLocalLibrary();

    expect((await localStore.listPlaces()).items).toHaveLength(0);
    expect(await localStore.listCollections()).toHaveLength(0);
    expect(await localStore.listDeparturePoints()).toHaveLength(0);
    expect(await localStore.listSavedRoutes()).toHaveLength(0);
    expect((await localStore.getBasket()).count).toBe(0);
    expect(loadPinnedPlaceIds()).toEqual([]);
    expect(loadSavedPlaceOrder()).toEqual([]);

    // Simulate cold app restart -> seedVersion is already latest so demo places must NOT re-populate
    await __resetLocalStoreRuntimeForTests();
    await ensureLocalInitialized();
    expect((await localStore.listPlaces()).items).toHaveLength(0);
  });
});
