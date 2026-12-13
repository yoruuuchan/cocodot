// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import {
  localStore,
  MAX_PLACES_LIMIT,
  resetLocalLibrary,
} from '../src/local/localStore';
import { installMemoryLocalStorage, resetTestDatabase } from './testHelpers';

describe('GeoJSON strict validation and URL sanitization (CD-06, CD-24, NEW-04)', () => {
  beforeEach(async () => {
    installMemoryLocalStorage();
    await resetTestDatabase();
    await resetLocalLibrary();
  });

  it('rejects all 4 invalid features matching QA08.json with 0 places imported', async () => {
    const qa08 = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [null, null] },
          properties: { name: 'QA Null', city: '重庆市', category: '公园', tags: ['QA1212'] },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [181, 91] },
          properties: { name: 'QA Outside', city: '重庆市', category: '公园', tags: ['QA1212'] },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [' ', ' '] },
          properties: { name: 'QA Blank', city: '重庆市', category: '公园', tags: ['QA1212'] },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: ['oops', 29.5] },
          properties: { name: 'QA Bad', city: '重庆市', category: '公园', tags: ['QA1212'] },
        },
      ],
    };

    const result = await localStore.importGeoJson(qa08);
    expect(result.importedCount).toBe(0);
    expect(result.duplicateCount).toBe(0);
    expect(result.invalidCount).toBe(4);
    expect(result.created).toBe(0);
    expect(result.skipped).toBe(4);
    expect((await localStore.listPlaces()).items).toHaveLength(0);
  });

  it('accurately splits importedCount, duplicateCount, invalidCount, and strips unsafe links', async () => {
    await localStore.createPlace({
      name: 'Existing Tower',
      coordinate: { lng: 106.56, lat: 29.55, coordinateSystem: 'WGS84' },
      tags: [],
      additionalCategories: [],
      links: [],
    });

    const mixed = {
      type: 'FeatureCollection',
      features: [
        // 1. Valid new place with mixed safe + malicious URLs
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [106.57, 29.56] },
          properties: {
            name: 'New Factory',
            links: [
              { url: 'https://example.com/safe', title: 'Safe' },
              { url: 'javascript:alert(1)', title: 'Bad JS' },
              { url: 'intent://evil/#Intent;end', title: 'Bad Intent' },
              { url: 'file:///etc/passwd', title: 'Bad File' },
              { url: 'data:text/html,<svg onload=alert(1)>', title: 'Bad Data' },
              { url: 'vbscript:msgbox(1)', title: 'Bad VBS' },
            ],
          },
        },
        // 2. Duplicate of Existing Tower (< 40m, same name)
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [106.56005, 29.55005] },
          properties: { name: 'Existing Tower' },
        },
        // 3. Intra-file duplicate of New Factory
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [106.57, 29.56] },
          properties: { name: 'New Factory' },
        },
        // 4. Valid boundary coordinates (-180, -90) and (180, 90)
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [-180, -90] },
          properties: { name: 'South Pole Edge' },
        },
        // 5. Invalid: NaN / Infinity / out-of-range / non-Point
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number.NaN, 29.5] },
          properties: { name: 'NaN Spot' },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [106.5, Number.POSITIVE_INFINITY] },
          properties: { name: 'Inf Spot' },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [-180.01, 29.5] },
          properties: { name: 'West Out' },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [106.5, -90.01] },
          properties: { name: 'South Out' },
        },
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[106.5, 29.5], [106.6, 29.6]] },
          properties: { name: 'Not A Point' },
        },
      ],
    };

    const result = await localStore.importGeoJson(mixed);
    expect(result.importedCount).toBe(2);
    expect(result.duplicateCount).toBe(2);
    expect(result.invalidCount).toBe(5);
    expect(result.created).toBe(2);
    expect(result.skipped).toBe(7);
    expect(result.rejectedLinkCount).toBe(5);

    const places = await localStore.listPlaces();
    expect(places.items).toHaveLength(3);
    const factory = places.items.find((p) => p.name === 'New Factory')!;
    const detail = await localStore.getPlace(factory.id);
    expect(detail.links).toEqual([{ url: 'https://example.com/safe', title: 'Safe' }]);
  });

  it('rejects GeoJSON exceeding 20,000 features cap and rejects unsafe direct createPlace links', async () => {
    const oversized = {
      type: 'FeatureCollection',
      features: new Array(MAX_PLACES_LIMIT + 1).fill(null),
    };
    await expect(localStore.importGeoJson(oversized)).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      status: 413,
    });

    await expect(localStore.importGeoJson({ type: 'NotCollection' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    });

    await expect(
      localStore.createPlace({
        name: 'XSS Place',
        coordinate: { lng: 106.5, lat: 29.5, coordinateSystem: 'WGS84' },
        tags: [],
        additionalCategories: [],
        links: [{ url: 'javascript:alert(1)', title: 'Bad' }],
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    });

    const created = await localStore.createPlace({
      name: 'Safe Place',
      coordinate: { lng: 106.5, lat: 29.5, coordinateSystem: 'WGS84' },
      tags: [],
      additionalCategories: [],
      links: [{ url: 'https://example.com/ok', title: 'OK' }],
    });
    await expect(
      localStore.updatePlace(created.id, {
        links: [{ url: 'intent://evil/#Intent;end', title: 'Bad Intent' }],
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    });

    // Export -> reset -> import roundtrip preserves safe places cleanly
    const exportedBlob = await localStore.exportGeoJson();
    const exportedJson = JSON.parse(await exportedBlob.text());
    await resetLocalLibrary();
    const roundtrip = await localStore.importGeoJson(exportedJson);
    expect(roundtrip.importedCount).toBe(1);
    expect(roundtrip.duplicateCount).toBe(0);
    expect(roundtrip.invalidCount).toBe(0);
    expect(roundtrip.rejectedLinkCount).toBe(0);
  });
});
