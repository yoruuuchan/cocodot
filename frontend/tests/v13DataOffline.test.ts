// SPDX-License-Identifier: AGPL-3.0-only
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_GEO_FEATURES,
  MAX_GEO_FILE_BYTES,
  MAX_GEO_VERTICES,
  escapeXmlText,
  exportPlacesToGpx,
  exportPlacesToKml,
  extractPointsFromGeoDocument,
  parseGeoDocument,
  parseGeoJsonText,
  parseGpxText,
  parseKmlText,
  readGeoFile,
  type GeoLineStringGeometry,
  type GeoPolygonGeometry,
} from '../src/local/geoParsers';
import {
  AIRSPACE_DISCLAIMER,
  MAX_OVERLAY_FEATURES,
  __resetOverlayStoreRuntimeForTests,
  buildCustomTileRequestUrl,
  clearAllOverlaySources,
  createCustomTileSource,
  createLocalFileSource,
  createLocalFileSourceFromDocument,
  deleteCustomTileSource,
  deleteLocalFileSource,
  exportOverlayConfigForSharing,
  formatWgs84ClipboardText,
  getCustomTileSourceAuth,
  getExternalCheckSources,
  hasCustomTileSourceAuth,
  listCustomTileSources,
  listLocalFileSources,
  setCustomTileSourceAuth,
  updateCustomTileSource,
  updateLocalFileSource,
  validateCustomTileUrlTemplate,
} from '../src/local/overlaySources';
import {
  ED269_NAA_REGISTRY,
  FAA_UASFM_QUERY_URL,
  OPENAIP_TILE_TEMPLATE,
  OfficialAirspaceError,
  airspaceFeaturesToGeoFeatures,
  buildOpenAipTileUrl,
  createEd269Provider,
  createFaaUasfmProvider,
  createOpenAipReferenceLayer,
  findEd269RegistryEntry,
  parseEd269Json,
  toOpenAipCustomTileDraft,
} from '../src/local/officialAirspace';
import { parseCoordinateText } from '../src/local/coordInputParser';
import {
  parseExifFromBlob,
  parseExifFromBytes,
  parseExifMetadataFromBytes,
} from '../src/local/exifParser';
import {
  BACKUP_REMINDER_AFTER_DAYS,
  ensurePersistentStorage,
  evaluateBackupReminder,
  getLastBackupExportedAt,
  markBackupExportedNow,
  readPersistentStorageStatus,
} from '../src/local/storagePersist';
import { localStore, resetLocalLibrary } from '../src/local/localStore';
import { installMemoryLocalStorage, resetTestDatabase } from './testHelpers';

const WGS_LAT_DMS = 29 + 33 / 60 + 25.9 / 3600; // 29.557194444...
const WGS_LNG_DMS = 106 + 34 / 60 + 37.6 / 3600; // 106.577111111...

beforeEach(() => {
  installMemoryLocalStorage();
});

function expectThrowsWithCode(task: () => unknown, code: string): void {
  try {
    task();
  } catch (error) {
    expect(error, `expected error code ${code}`).toMatchObject({ code });
    return;
  }
  throw new Error(`expected the call to throw ${code}`);
}

/* ------------------------------------------------------------------------------------------------
 * GeoJSON parser
 * ---------------------------------------------------------------------------------------------- */

describe('geoParsers · GeoJSON', () => {
  it('parses every geometry type and sanitises text + links', () => {
    const doc = parseGeoJsonText(
      JSON.stringify({
        type: 'FeatureCollection',
        name: '测试数据',
        features: [
          {
            type: 'Feature',
            id: 'p1',
            geometry: { type: 'Point', coordinates: [106.5771, 29.5572] },
            properties: {
              name: '老街',
              description: '<b>危楼</b><script>alert(1)</script>',
              links: [
                { url: 'https://example.com/a', title: '资料' },
                { url: 'javascript:alert(1)', title: 'x' },
              ],
            },
          },
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [106.5, 29.5],
                [106.6, 29.6],
              ],
            },
            properties: { name: '轨迹' },
          },
          {
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [106.5, 29.5],
                  [106.6, 29.5],
                  [106.6, 29.6],
                ],
              ],
            },
            properties: { name: '边界' },
          },
          {
            type: 'Feature',
            geometry: {
              type: 'MultiPolygon',
              coordinates: [
                [
                  [
                    [106.5, 29.5],
                    [106.6, 29.5],
                    [106.6, 29.6],
                    [106.5, 29.5],
                  ],
                ],
              ],
            },
            properties: { name: '多面' },
          },
        ],
      }),
    );

    expect(doc.format).toBe('geojson');
    expect(doc.name).toBe('测试数据');
    expect(doc.features).toHaveLength(4);
    expect(doc.features[0].name).toBe('老街');
    expect(doc.features[0].description).toBe('危楼');
    expect(doc.features[0].links).toEqual([{ url: 'https://example.com/a', title: '资料' }]);
    expect(doc.features[1].geometry.type).toBe('LineString');
    expect(doc.features[2].geometry.type).toBe('Polygon');
    expect((doc.features[2].geometry as GeoPolygonGeometry).coordinates[0]).toHaveLength(4);
    expect(doc.features[3].geometry.type).toBe('MultiPolygon');
  });

  it('drops non-finite, out-of-range and non-numeric coordinates with exact counts', () => {
    const doc = parseGeoJsonText(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: { type: 'Point', coordinates: [181, 91] } },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [null, null] } },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [' ', ' '] } },
          { type: 'Feature', geometry: { type: 'Point', coordinates: ['106.5', '29.5'] } },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [-180, -90] },
            properties: { name: '边界点' },
          },
        ],
      }),
    );

    expect(doc.features).toHaveLength(1);
    expect(doc.features[0].name).toBe('边界点');
    expect(doc.skippedFeatureCount).toBe(4);
    expect(doc.skippedVertexCount).toBe(4);
  });

  it('rejects oversized feature collections and vertex counts with clear Chinese errors', () => {
    const tooMany = {
      type: 'FeatureCollection',
      features: Array.from({ length: MAX_GEO_FEATURES + 1 }, () => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [106.5, 29.5] },
      })),
    };
    expectThrowsWithCode(() => parseGeoJsonText(JSON.stringify(tooMany)), 'TOO_MANY_FEATURES');

    const longLine = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: Array.from({ length: MAX_GEO_VERTICES + 1 }, (_, index) => [
              106 + (index % 10) * 0.001,
              29 + (index % 7) * 0.001,
            ]),
          },
        },
      ],
    };
    expectThrowsWithCode(() => parseGeoJsonText(JSON.stringify(longLine)), 'TOO_MANY_VERTICES');
  });

  it('rejects malformed JSON and unknown top-level types', () => {
    expectThrowsWithCode(() => parseGeoJsonText('{not json'), 'INVALID_GEOJSON');
    expectThrowsWithCode(() => parseGeoJsonText('{"type":"NotCollection"}'), 'INVALID_GEOJSON');
  });

  it('does not read files above the byte cap (checked before reading)', async () => {
    const fakeFile = {
      size: MAX_GEO_FILE_BYTES + 1,
      name: 'huge.kml',
      text: async () => '',
    } as unknown as File;
    await expect(readGeoFile(fakeFile)).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
      status: 413,
    });
  });

  it('detects the format from content and rejects unknown text', () => {
    const point = { type: 'Feature', geometry: { type: 'Point', coordinates: [106.5, 29.5] } };
    expect(parseGeoDocument(JSON.stringify(point)).format).toBe('geojson');
    expectThrowsWithCode(() => parseGeoDocument('just some words'), 'UNSUPPORTED_FORMAT');
  });
});

/* ------------------------------------------------------------------------------------------------
 * KML parser
 * ---------------------------------------------------------------------------------------------- */

const KML_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>空域样本</name>
    <Folder>
      <name>子目录</name>
      <Placemark id="pm1">
        <name>机场禁飞区</name>
        <description><![CDATA[<b>注意</b><script>alert(1)</script>请勿进入]]></description>
        <Style><LineStyle><color>ff0000ff</color></LineStyle></Style>
        <Polygon>
          <outerBoundaryIs><LinearRing><coordinates>
            106.5,29.5,0 106.6,29.5,0 106.6,29.6,0 106.5,29.5,0
          </coordinates></LinearRing></outerBoundaryIs>
        </Polygon>
      </Placemark>
      <Placemark>
        <name>点位</name>
        <Point><coordinates>106.5771,29.5572,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>轨迹</name>
        <LineString><coordinates>106.5,29.5 106.6,29.6 999,999</coordinates></LineString>
      </Placemark>
      <NetworkLink>
        <name>远程图层</name>
        <Link><href>https://evil.example.com/tracker.kml</href></Link>
      </NetworkLink>
    </Folder>
  </Document>
</kml>`;

describe('geoParsers · KML', () => {
  it('flattens folders, parses Point/LineString/Polygon and KML colours', () => {
    const doc = parseKmlText(KML_SAMPLE);

    expect(doc.format).toBe('kml');
    expect(doc.name).toBe('空域样本');
    expect(doc.features).toHaveLength(3);
    expect(doc.features.map((feature) => feature.name)).toEqual(['机场禁飞区', '点位', '轨迹']);
    expect(doc.features[0].geometry.type).toBe('Polygon');
    expect(doc.features[0].color).toBe('#ff0000');
    expect(doc.features[0].description).toBe('注意 请勿进入');
    expect(doc.features[1].geometry.type).toBe('Point');
    expect(doc.features[2].geometry.type).toBe('LineString');
    expect((doc.features[2].geometry as GeoLineStringGeometry).coordinates).toHaveLength(2);
    expect(doc.skippedVertexCount).toBe(1);
  });

  it('never fetches or parses a KML <NetworkLink>, and counts it', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const doc = parseKmlText(KML_SAMPLE);

    expect(doc.skippedNetworkLinks).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(doc.features.some((feature) => feature.name === '远程图层')).toBe(false);
    fetchSpy.mockRestore();
  });

  it('ignores external overlay elements without requesting them', () => {
    const doc = parseKmlText(`<kml><Document>
      <GroundOverlay><name>外面图</name><Icon><href>https://evil.example.com/a.png</href></Icon></GroundOverlay>
      <Placemark><name>点</name><Point><coordinates>106.5,29.5</coordinates></Point></Placemark>
    </Document></kml>`);
    expect(doc.features).toHaveLength(1);
    expect(doc.skippedFeatureCount).toBe(1);
  });

  it('does not turn an Icon href into a link, but keeps ExtendedData URLs', () => {
    const doc = parseKmlText(`<kml><Document>
      <Placemark>
        <name>点</name>
        <Style><IconStyle><Icon><href>https://capture.example.com/pixel.png</href></Icon></IconStyle></Style>
        <ExtendedData><Data name="参考资料"><value>https://example.com/note</value></Data></ExtendedData>
        <Point><coordinates>106.5,29.5</coordinates></Point>
      </Placemark>
      <NetworkLinkControl><Update /></NetworkLinkControl>
    </Document></kml>`);
    expect(doc.features[0].links).toEqual([{ url: 'https://example.com/note', title: '参考资料' }]);
    expect(doc.skippedNetworkLinks).toBe(1);
  });

  it('does not expand DOCTYPE entities (no XXE) and keeps unknown entities literal', () => {
    const doc = parseKmlText(`<?xml version="1.0"?>
      <!DOCTYPE kml [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
      <kml><Document><Placemark><name>&xxe;</name>
      <Point><coordinates>106.5,29.5</coordinates></Point></Placemark></Document></kml>`);
    expect(doc.features).toHaveLength(1);
    expect(doc.features[0].name).toBe('&xxe;');
  });

  it('rejects malformed XML and non-KML roots', () => {
    expectThrowsWithCode(() => parseKmlText('<kml><Placemark></kml>'), 'INVALID_XML');
    expectThrowsWithCode(() => parseKmlText('<gpx version="1.1"></gpx>'), 'INVALID_XML');
  });

  it('reports placemarks without usable geometry as skipped features', () => {
    const doc = parseKmlText(`<kml><Document>
      <Placemark><name>坏的</name><Point><coordinates>999,999</coordinates></Point></Placemark>
      <Placemark><name>好的</name><Point><coordinates>106.5,29.5</coordinates></Point></Placemark>
    </Document></kml>`);
    expect(doc.features).toHaveLength(1);
    expect(doc.skippedFeatureCount).toBe(1);
  });
});

/* ------------------------------------------------------------------------------------------------
 * GPX parser
 * ---------------------------------------------------------------------------------------------- */

const GPX_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>两步路导出</name></metadata>
  <wpt lat="29.5572" lon="106.5771">
    <name>入口</name><desc>铁门</desc>
    <link href="https://example.com/p"><text>参考</text></link>
  </wpt>
  <trk>
    <name>徒步</name>
    <trkseg><trkpt lat="29.5" lon="106.5"/><trkpt lat="29.51" lon="106.51"/></trkseg>
    <trkseg><trkpt lat="29.52" lon="106.52"/><trkpt lat="29.53" lon="106.53"/></trkseg>
  </trk>
  <rte>
    <name>路线</name>
    <rtept lat="29.6" lon="106.6"/><rtept lat="29.61" lon="106.61"/>
  </rte>
</gpx>`;

describe('geoParsers · GPX', () => {
  it('parses waypoints, multi-segment tracks and routes', () => {
    const doc = parseGpxText(GPX_SAMPLE);

    expect(doc.format).toBe('gpx');
    expect(doc.name).toBe('两步路导出');
    expect(doc.features).toHaveLength(3);
    const [waypoint, track, route] = doc.features;
    expect(waypoint.geometry.type).toBe('Point');
    expect(waypoint.name).toBe('入口');
    expect(waypoint.description).toBe('铁门');
    expect(waypoint.links).toEqual([{ url: 'https://example.com/p', title: '参考' }]);
    expect(track.geometry.type).toBe('MultiLineString');
    expect(track.geometry.type === 'MultiLineString' ? track.geometry.coordinates : []).toHaveLength(
      2,
    );
    expect(route.geometry.type).toBe('LineString');
  });

  it('counts invalid track points and rejects non-GPX XML', () => {
    const doc = parseGpxText(`<gpx version="1.1"><trk><trkseg>
      <trkpt lat="29.5" lon="106.5"/><trkpt lat="29.51" lon="106.51"/><trkpt lat="91" lon="106.5"/>
    </trkseg></trk></gpx>`);
    expect(doc.features).toHaveLength(1);
    expect(doc.skippedVertexCount).toBe(1);
    expectThrowsWithCode(() => parseGpxText('<kml></kml>'), 'INVALID_XML');
  });
});

/* ------------------------------------------------------------------------------------------------
 * KML/GPX export + point extraction (NEED-06)
 * ---------------------------------------------------------------------------------------------- */

describe('geoParsers · export and extraction', () => {
  const places = [
    { name: '旧厂 & <北岸> "A"', lng: 106.5771, lat: 29.5572, description: '备注 <b>不要</b>' },
    { name: '第二个', lng: -0.001, lat: 51.5, description: null },
  ];

  it('exports standards-compliant, XML-escaped KML that round-trips', () => {
    const kml = exportPlacesToKml(places, '导出 & 测试');

    expect(kml).toContain('<kml xmlns="http://www.opengis.net/kml/2.2">');
    expect(kml).toContain('<name>导出 &amp; 测试</name>');
    expect(kml).toContain('<name>旧厂 &amp; &lt;北岸&gt; "A"</name>');
    expect(kml).toContain('<description>备注 &lt;b&gt;不要&lt;/b&gt;</description>');
    expect(kml).toContain('<coordinates>106.5771,29.5572,0</coordinates>');
    expect(escapeXmlText('a & b < c')).toBe('a &amp; b &lt; c');

    const parsed = parseKmlText(kml);
    expect(parsed.features.map((feature) => feature.name)).toEqual([
      '旧厂 & <北岸> "A"',
      '第二个',
    ]);
    expect(parsed.features[0].geometry.type).toBe('Point');
    expect(parsed.features[0].description).toContain('备注 不要');
    const zero = parseKmlText(exportPlacesToKml([{ name: '零', lng: 0, lat: 0 }]));
    expect(zero.features[0].geometry.type).toBe('Point');
  });

  it('exports GPX 1.1 waypoints that round-trip', () => {
    const gpx = exportPlacesToGpx(places, '导出测试');

    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('lat="29.5572" lon="106.5771"');
    expect(gpx).toContain('<name>旧厂 &amp; &lt;北岸&gt; "A"</name>');

    const parsed = parseGpxText(gpx);
    expect(parsed.features).toHaveLength(2);
    expect(parsed.features[0].geometry).toEqual({
      type: 'Point',
      coordinates: [106.5771, 29.5572],
    });
  });

  it('refuses to export invalid coordinates', () => {
    expectThrowsWithCode(() => exportPlacesToKml([{ name: 'x', lng: 200, lat: 0 }]), 'INVALID_POINT');
    expectThrowsWithCode(
      () => exportPlacesToGpx([{ name: 'x', lng: 0, lat: Number.NaN }]),
      'INVALID_POINT',
    );
  });

  it('extracts points from mixed documents, optionally flattening boundaries to a centroid', () => {
    const doc = parseKmlText(`<kml><Document>
      <Placemark><name>点位一</name><Point><coordinates>106.5,29.5</coordinates></Point></Placemark>
      <Placemark><name>点位二</name><Point><coordinates>106.6,29.6</coordinates></Point></Placemark>
      <Placemark><name>边界</name><Polygon><outerBoundaryIs><LinearRing><coordinates>
        106.4,29.4 106.8,29.4 106.8,29.8 106.4,29.4
      </coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
    </Document></kml>`);

    const plain = extractPointsFromGeoDocument(doc);
    expect(plain).toHaveLength(2);
    expect(plain[0]).toMatchObject({ name: '点位一', lng: 106.5, lat: 29.5, derivedFrom: 'Point' });

    const flattened = extractPointsFromGeoDocument(doc, { includeGeometryCentroids: true });
    expect(flattened).toHaveLength(3);
    expect(flattened[2].derivedFrom).toBe('Polygon');
    expect(flattened[2].lng).toBeCloseTo(106.6, 6);
    expect(flattened[2].lat).toBeCloseTo(29.6, 6);
  });
});

/* ------------------------------------------------------------------------------------------------
 * Overlay sources
 * ---------------------------------------------------------------------------------------------- */

describe('overlaySources · local file layers', () => {
  beforeEach(async () => {
    await __resetOverlayStoreRuntimeForTests();
    await clearAllOverlaySources();
  });

  it('persists an imported KML layer with visibility and opacity controls', async () => {
    const doc = parseKmlText(KML_SAMPLE);
    const source = await createLocalFileSourceFromDocument(doc, { name: '空域图层' });

    expect(source.featureCount).toBe(3);
    expect(source.vertexCount).toBeGreaterThan(0);
    expect(source.format).toBe('kml');
    expect(source.opacity).toBe(1);
    expect(source.geojson.type).toBe('FeatureCollection');
    expect(source.geojson.features[0].geometry.type).toBe('Polygon');

    const listed = await listLocalFileSources();
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe(source.id);

    const hidden = await updateLocalFileSource(source.id, { visible: false, opacity: 0 });
    expect(hidden.visible).toBe(false);
    expect(hidden.opacity).toBe(0.1);
    const loud = await updateLocalFileSource(source.id, { opacity: 5 });
    expect(loud.opacity).toBe(1);
    const renamed = await updateLocalFileSource(source.id, { name: '改名', note: '备注' });
    expect(renamed.name).toBe('改名');
    expect(renamed.note).toBe('备注');

    await deleteLocalFileSource(source.id);
    expect(await listLocalFileSources()).toHaveLength(0);
  });

  it('enforces the per-layer feature cap and input validation', async () => {
    const features = new Array(MAX_OVERLAY_FEATURES + 1).fill(null);
    await expect(
      createLocalFileSource({
        name: '超限',
        format: 'geojson',
        features: features as never,
      }),
    ).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED', status: 413 });

    const doc = parseKmlText(KML_SAMPLE);
    await expect(
      createLocalFileSourceFromDocument(doc, { name: 'x'.repeat(200) }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

describe('overlaySources · custom tile layers', () => {
  beforeEach(async () => {
    await __resetOverlayStoreRuntimeForTests();
    await clearAllOverlaySources();
  });

  it('accepts https XYZ templates only', () => {
    for (const template of [
      'https://tiles.example.com/{z}/{x}/{y}.png',
      'https://api.example.com/{z}/{x}/{y}.pbf?style=basic',
      'https://tiles.example.com/{s}/{z}/{x}/{y}.png',
      'https://tiles.example.com/{z}/{x}/{y}.png?apiKey={token}',
    ]) {
      expect(validateCustomTileUrlTemplate(template), template).toEqual({
        urlTemplate: template,
        error: null,
      });
    }

    const rejected: Array<[string, RegExp]> = [
      ['http://tiles.example.com/{z}/{x}/{y}.png', /https/],
      ['javascript:alert(1)//{z}/{x}/{y}', /https|合法/],
      ['file:///sdcard/{z}/{x}/{y}.png', /https|合法/],
      ['data:text/plain,{z}/{x}/{y}', /https|合法/],
      ['https://localhost/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://127.0.0.1/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://10.0.0.5/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://192.168.1.2/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://172.20.1.1/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://100.100.1.2/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://[::1]/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://tileserver/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://tiles.local/{z}/{x}/{y}.png', /内网|私有|本机/],
      ['https://user:pass@tiles.example.com/{z}/{x}/{y}.png', /账号密码/],
      ['https://tiles.example.com/{z}/{x}.png', /占位符/],
      ['https://tiles.example.com/{z}/{x}/{y}.png with space', /空格|控制/],
    ];
    for (const [template, message] of rejected) {
      const result = validateCustomTileUrlTemplate(template);
      expect(result.urlTemplate, template).toBeNull();
      expect(result.error ?? '', template).toMatch(message);
    }
    expect(validateCustomTileUrlTemplate(null).error).toBeTruthy();
  });

  it('stores the token outside the layer record and never serialises it', async () => {
    const token = 'SECRET_TILE_TOKEN_9f3a1c';
    const source = await createCustomTileSource({
      name: '卫星参考',
      urlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png?apiKey={token}',
      attribution: 'Example Imagery',
      token,
    });
    expect(source.requiresToken).toBe(true);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const listed = await listCustomTileSources();
    const serialized = JSON.stringify(listed);
    const shared = await exportOverlayConfigForSharing();
    const auth = await getCustomTileSourceAuth(source.id);

    expect(serialized).not.toContain(token);
    expect(shared).not.toContain(token);
    expect(shared).toContain('cocodot-overlays-v1');
    expect(auth?.token).toBe(token);
    expect(await hasCustomTileSourceAuth(source.id)).toBe(true);
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    logSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('keeps the token out of the ZIP backup entirely', async () => {
    await resetTestDatabase();
    await resetLocalLibrary();
    await localStore.createPlace({
      name: '备份里的地点',
      coordinate: { lng: 106.56, lat: 29.55, coordinateSystem: 'WGS84' },
      tags: [],
      additionalCategories: [],
      links: [],
    });
    const token = 'BACKUP_LEAK_CANARY_77';
    await createCustomTileSource({
      name: '带 Key 的瓦片',
      urlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png?apiKey={token}',
      attribution: 'Example',
      token,
    });

    const blob = await localStore.exportBackupBlob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const ascii = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
    expect(ascii).not.toContain(token);
    expect(ascii).not.toContain('tileSecrets');
  });

  it('builds tile URLs with placeholders and revalidates the result', async () => {
    const source = await createCustomTileSource({
      name: '无 Key 瓦片',
      urlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png',
      attribution: 'Example',
    });
    expect(buildCustomTileRequestUrl(source, { z: 10, x: 512, y: 340 })).toBe(
      'https://tiles.example.com/10/512/340.png',
    );
    expectThrowsWithCode(
      () => buildCustomTileRequestUrl(source, { z: 10, x: 1024, y: 340 }),
      'INVALID_INPUT',
    );

    const secured = await createCustomTileSource({
      name: '带 Key 瓦片',
      urlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png?apiKey={token}',
      attribution: 'Example',
      token: 'abc/123+=',
    });
    expectThrowsWithCode(
      () => buildCustomTileRequestUrl(secured, { z: 3, x: 1, y: 2 }),
      'INVALID_SECRET',
    );
    const auth = await getCustomTileSourceAuth(secured.id);
    expect(buildCustomTileRequestUrl(secured, { z: 3, x: 1, y: 2, auth })).toBe(
      'https://tiles.example.com/3/1/2.png?apiKey=abc%2F123%2B%3D',
    );
  });

  it('updates and clears the stored secret', async () => {
    const source = await createCustomTileSource({
      name: '临时 Key',
      urlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png?apiKey={token}',
      attribution: 'Example',
      token: 'first-token',
    });
    await setCustomTileSourceAuth(source.id, { token: 'second-token' });
    expect((await getCustomTileSourceAuth(source.id))?.token).toBe('second-token');

    const updated = await updateCustomTileSource(source.id, { token: null });
    expect(updated.requiresToken).toBe(false);
    expect(await hasCustomTileSourceAuth(source.id)).toBe(false);

    const withHeaders = await createCustomTileSource({
      name: 'Header 瓦片',
      urlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png',
      attribution: 'Example',
      headers: { 'X-Api-Key': 'header-secret' },
    });
    const auth = await getCustomTileSourceAuth(withHeaders.id);
    expect(auth?.headers).toEqual({ 'X-Api-Key': 'header-secret' });
    expect(JSON.stringify(await listCustomTileSources())).not.toContain('header-secret');
  });

  it('rejects forbidden/invalid headers and unsafe URLs', async () => {
    for (const headers of [
      { Cookie: 'session=1' },
      { Host: 'evil' },
      { 'X-Test': 'bad\nline' },
      { 'Bad Name': 'x' },
    ]) {
      await expect(
        createCustomTileSource({
          name: '坏 Header',
          urlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png',
          attribution: 'Example',
          headers,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_SECRET' });
    }

    await expect(
      createCustomTileSource({
        name: '坏地址',
        urlTemplate: 'http://tiles.example.com/{z}/{x}/{y}.png',
        attribution: 'Example',
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_URL' });
  });

  it('deletes the layer together with its secret', async () => {
    const source = await createCustomTileSource({
      name: '删除我',
      urlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png',
      attribution: 'Example',
      token: 'to-delete',
    });
    await deleteCustomTileSource(source.id);
    expect(await listCustomTileSources()).toHaveLength(0);
    expect(await getCustomTileSourceAuth(source.id)).toBeNull();
  });

  it('exposes the official mainland verification entries and disclaimer', () => {
    const sources = getExternalCheckSources();
    expect(sources.map((source) => source.url)).toEqual([
      'https://uom.caac.gov.cn/',
      'https://fly-safe.dji.com/',
    ]);
    expect(sources.every((source) => source.coordinateSystem === 'WGS84')).toBe(true);
    expect(AIRSPACE_DISCLAIMER).toContain('不构成飞行许可或空域批准');
    expect(AIRSPACE_DISCLAIMER).toContain('民航 UOM');
    expect(AIRSPACE_DISCLAIMER).toContain('DJI GEO');
    expect(formatWgs84ClipboardText({ lng: 106.5771, lat: 29.5572 })).toBe(
      '29.557200, 106.577100（WGS-84）',
    );
  });
});

/* ------------------------------------------------------------------------------------------------
 * Official airspace providers
 * ---------------------------------------------------------------------------------------------- */

function makeJsonResponse(
  body: unknown,
  init: { status?: number; url?: string; contentType?: string; contentLength?: string } = {},
): Response {
  const headers = new Headers({ 'content-type': init.contentType ?? 'application/json' });
  if (init.contentLength) headers.set('content-length', init.contentLength);
  const response = new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status: init.status ?? 200,
    headers,
  });
  Object.defineProperty(response, 'url', { value: init.url ?? FAA_UASFM_QUERY_URL });
  return response;
}

const FAA_BOUNDS = { west: 106.4, south: 29.4, east: 106.7, north: 29.7 };

describe('officialAirspace · FAA UASFM', () => {
  it('queries the ArcGIS feature service by bbox and normalises the result', async () => {
    let requestedUrl = '';
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [106.5, 29.5],
                  [106.6, 29.5],
                  [106.6, 29.6],
                  [106.5, 29.5],
                ],
              ],
            },
            properties: { AP_ID: 'CN-1', CEILING: 400, UNIT: 'FT', TYPE: 'LAANC' },
          },
        ],
      });
    });

    const provider = createFaaUasfmProvider();
    const layer = await provider.fetchGeoJson(FAA_BOUNDS, {
      zoom: 12,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const decoded = decodeURIComponent(requestedUrl);
    expect(decoded).toContain('geometry=106.400000,29.400000,106.700000,29.700000');
    expect(decoded).toContain('geometryType=esriGeometryEnvelope');
    expect(decoded).toContain('outSR=4326');
    expect(decoded).toContain('f=geojson');
    expect(requestedUrl.startsWith(FAA_UASFM_QUERY_URL)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    expect(layer.featureCount).toBe(1);
    expect(layer.truncated).toBe(false);
    expect(layer.attribution).toContain('FAA');
    expect(layer.attribution).toContain('公有领域');
    expect(layer.geojson.features[0].properties.verticalLimit).toBe('400 FT AGL');
    expect(layer.geojson.features[0].geometry.type).toBe('Polygon');
  });

  it('refuses low zoom levels and oversized viewports', async () => {
    const provider = createFaaUasfmProvider();
    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        zoom: 7,
        fetchImpl: vi.fn() as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'ZOOM_TOO_LOW' });
    await expect(
      provider.fetchGeoJson(
        { west: 100, south: 20, east: 110, north: 30 },
        { zoom: 12, fetchImpl: vi.fn() as unknown as typeof fetch },
      ),
    ).rejects.toMatchObject({ code: 'BOUNDS_TOO_LARGE' });
    await expect(
      provider.fetchGeoJson(
        { west: 106.7, south: 29.4, east: 106.4, north: 29.7 },
        { zoom: 12, fetchImpl: vi.fn() as unknown as typeof fetch },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_BOUNDS' });
  });

  it('surfaces HTTP errors, unsafe redirects and oversized responses', async () => {
    const provider = createFaaUasfmProvider();

    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        zoom: 12,
        fetchImpl: (async () =>
          makeJsonResponse({ error: 'boom' }, { status: 500 })) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'HTTP_ERROR' });

    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        zoom: 12,
        fetchImpl: (async () =>
          makeJsonResponse(
            { type: 'FeatureCollection', features: [] },
            { url: 'https://evil.example.com/collect' },
          )) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_REDIRECT' });

    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        zoom: 12,
        fetchImpl: (async () =>
          makeJsonResponse(
            { type: 'FeatureCollection', features: [] },
            { contentLength: String(MAX_GEO_FILE_BYTES * 100) },
          )) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' });

    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        zoom: 12,
        fetchImpl: (async () =>
          makeJsonResponse('<html>blocked</html>', {
            contentType: 'text/html',
          })) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('times out hanging requests and honours caller aborts', async () => {
    const provider = createFaaUasfmProvider();
    const hangingFetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        zoom: 12,
        fetchImpl: hangingFetch as unknown as typeof fetch,
        timeoutMs: 1_000,
      }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });

    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        zoom: 12,
        signal: controller.signal,
        fetchImpl: hangingFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

const ED269_SAMPLE = {
  title: '德国 UAS 地理区域',
  features: [
    {
      identifier: 'DEU-1',
      country: 'DEU',
      name: '机场禁飞',
      type: 'COMMON_INFORMATION',
      restriction: 'PROHIBITED',
      reason: ['AIR_TRAFFIC'],
      message: '请勿进入',
      zoneAuthority: [{ name: 'DFS', email: 'ops@example.de' }],
      geometry: [
        {
          uomDimensions: 'M',
          lowerLimit: 0,
          upperLimit: 120,
          lowerVerticalReference: 'AGL',
          upperVerticalReference: 'AGL',
          horizontalProjection: {
            type: 'Polygon',
            coordinates: [
              [
                [29.5, 106.5],
                [29.6, 106.5],
                [29.6, 106.6],
                [29.5, 106.5],
              ],
            ],
          },
        },
      ],
    },
    {
      identifier: 'DEU-2',
      country: 'DEU',
      name: '圆形限制区',
      type: 'COMMON_INFORMATION',
      restriction: 'REQ_AUTHORISATION',
      geometry: [
        {
          uomDimensions: 'M',
          lowerLimit: 0,
          upperLimit: 50,
          lowerVerticalReference: 'AGL',
          upperVerticalReference: 'AGL',
          horizontalProjection: {
            type: 'Circle',
            center: [29.55, 106.55],
            radius: 500,
          },
        },
      ],
    },
    {
      identifier: 'FRA-1',
      country: 'FRA',
      name: '范围之外',
      type: 'COMMON_INFORMATION',
      restriction: 'CONDITIONAL',
      geometry: [
        {
          uomDimensions: 'M',
          horizontalProjection: {
            type: 'Polygon',
            coordinates: [
              [
                [48.8, 2.3],
                [48.9, 2.3],
                [48.9, 2.4],
                [48.8, 2.3],
              ],
            ],
          },
        },
      ],
    },
  ],
};

describe('officialAirspace · ED-269', () => {
  it('parses ED-269 zones (lat/lng order), filters by bbox and converts circles', async () => {
    const fetchImpl = vi.fn(async () =>
      makeJsonResponse(ED269_SAMPLE, { url: 'https://ed269.example.de/data.json' }),
    );
    const provider = createEd269Provider({
      id: 'ed269-deu',
      country: 'DEU',
      name: 'DFS ED-269',
      endpointUrl: 'https://ed269.example.de/data.json',
    });
    const layer = await provider.fetchGeoJson(
      { west: 106.4, south: 29.4, east: 106.7, north: 29.7 },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );

    expect(layer.region).toBe('EU-DEU');
    expect(layer.featureCount).toBe(2);
    expect(layer.truncated).toBe(false);
    expect(layer.disclaimer).toContain('ED-269');
    expect(layer.disclaimer).toContain('EUROCONTROL EAD Basic');

    const [polygonZone, circleZone] = layer.geojson.features;
    expect(polygonZone.geometry.type).toBe('Polygon');
    expect(polygonZone.geometry.type === 'Polygon' ? polygonZone.geometry.coordinates[0][0] : null)
      .toEqual([106.5, 29.5]);
    expect(polygonZone.properties.restriction).toBe('PROHIBITED');
    expect(polygonZone.properties.verticalLimit).toBe('0 M AGL – 120 M AGL');
    expect(polygonZone.properties.attributes.zoneAuthority).toBe('DFS');
    expect(polygonZone.properties.attributes.reason).toBe('AIR_TRAFFIC');
    expect(polygonZone.properties.name).toBe('机场禁飞');

    expect(circleZone.geometry.type).toBe('Polygon');
    const ring = circleZone.geometry.type === 'Polygon' ? circleZone.geometry.coordinates[0] : [];
    expect(ring).toHaveLength(65);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it('validates the configured endpoint and country code', () => {
    expectThrowsWithCode(
      () =>
        createEd269Provider({
          id: 'x',
          country: 'DEU',
          name: 'x',
          endpointUrl: 'http://ed269.example.de/data.json',
        }),
      'INVALID_ENDPOINT',
    );
    expectThrowsWithCode(
      () =>
        createEd269Provider({
          id: 'x',
          country: 'DEU',
          name: 'x',
          endpointUrl: 'https://localhost/data.json',
        }),
      'INVALID_ENDPOINT',
    );
    expectThrowsWithCode(
      () =>
        createEd269Provider({
          id: 'x',
          country: 'Germany',
          name: 'x',
          endpointUrl: 'https://ed269.example.de/data.json',
        }),
      'INVALID_ENDPOINT',
    );
  });

  it('rejects malformed ED-269 payloads', async () => {
    const provider = createEd269Provider({
      id: 'ed269-deu',
      country: 'DEU',
      name: 'DFS ED-269',
      endpointUrl: 'https://ed269.example.de/data.json',
    });
    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        fetchImpl: (async () =>
          makeJsonResponse(
            { nope: true },
            { url: 'https://ed269.example.de/data.json' },
          )) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });

    await expect(
      provider.fetchGeoJson(FAA_BOUNDS, {
        fetchImpl: (async () =>
          makeJsonResponse('not json at all', {
            url: 'https://ed269.example.de/data.json',
          })) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('parses a downloaded ED-269 file offline and converts it to overlay features', () => {
    const { features } = parseEd269Json(JSON.stringify(ED269_SAMPLE));
    expect(features).toHaveLength(3);
    const geo = airspaceFeaturesToGeoFeatures(features);
    expect(geo[0].name).toBe('机场禁飞');
    expect(geo[0].description).toContain('禁止飞行');
    expect(geo[0].description).toContain('0 M AGL – 120 M AGL');
    expect(geo[0].geometry.type).toBe('Polygon');
  });

  it('ships a member-state registry without hardcoded unauthorised endpoints', () => {
    expect(ED269_NAA_REGISTRY.length).toBeGreaterThanOrEqual(10);
    expect(ED269_NAA_REGISTRY.every((entry) => /^[A-Z]{3}$/.test(entry.country))).toBe(true);
    expect(ED269_NAA_REGISTRY.every((entry) => entry.ed269EndpointUrl === null)).toBe(true);
    const germany = findEd269RegistryEntry('deu');
    expect(germany?.name).toContain('DFS');
    expect(findEd269RegistryEntry('CHN')).toBeNull();
  });
});

describe('officialAirspace · OpenAIP BYO-Key reference layer', () => {
  it('stays disabled without a key and never embeds the key in the template', () => {
    const disabled = createOpenAipReferenceLayer(null);
    expect(disabled.enabled).toBe(false);
    expect(disabled.tileUrlTemplate).toBeNull();
    expect(disabled.requiresKey).toBe(true);
    expect(disabled.disclaimer).toContain('不能替代中国大陆民航 UOM');

    const key = 'openaip-key-123';
    const enabled = createOpenAipReferenceLayer(key);
    expect(enabled.enabled).toBe(true);
    expect(enabled.tileUrlTemplate).toBe(OPENAIP_TILE_TEMPLATE);
    expect(enabled.tileUrlTemplate).not.toContain(key);
    expect(enabled.attribution).toContain('openAIP');
    expect(enabled.attribution).toContain('CC BY-NC-SA');
    expect(enabled.licenseNotice).toContain('商业');
  });

  it('builds tile URLs and a custom-tile draft', async () => {
    expect(buildOpenAipTileUrl('key-1', 10, 512, 340)).toBe(
      'https://api.tiles.openaip.net/api/data/openaip/10/512/340.png?apiKey=key-1',
    );
    expectThrowsWithCode(() => buildOpenAipTileUrl('', 10, 512, 340), 'MISSING_KEY');
    expectThrowsWithCode(() => buildOpenAipTileUrl('key-1', 10, 2048, 340), 'INVALID_BOUNDS');

    const draft = toOpenAipCustomTileDraft('key-2');
    expect(draft.token).toBe('key-2');
    expect(draft.urlTemplate).toContain('{token}');
    const source = await createCustomTileSource(draft);
    expect(source.requiresToken).toBe(true);
    expect(JSON.stringify(await listCustomTileSources())).not.toContain('key-2');
    await deleteCustomTileSource(source.id);
  });

  it('exposes distinct providers per region without a fake global provider', () => {
    const faa = createFaaUasfmProvider();
    expect(faa.region).toBe('US');
    expect(faa.minZoom).toBe(9);
    const ed269 = createEd269Provider({
      id: 'ed269-fra',
      country: 'FRA',
      name: 'SIA ED-269',
      endpointUrl: 'https://ed269.example.fr/data.json',
    });
    expect(ed269.region).toBe('EU-FRA');
    const error = new OfficialAirspaceError('NOT_SUPPORTED', 'x');
    expect(error.code).toBe('NOT_SUPPORTED');
  });
});

/* ------------------------------------------------------------------------------------------------
 * Coordinate text parser
 * ---------------------------------------------------------------------------------------------- */

describe('coordInputParser', () => {
  it('parses decimal degrees in both orders and Chinese punctuation', () => {
    const latFirst = parseCoordinateText('29.5572, 106.5771');
    expect(latFirst).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
      coordinateSystem: 'WGS84',
      swapped: false,
      format: 'decimal',
    });

    const lngFirst = parseCoordinateText('106.5771，29.5572');
    expect(lngFirst).toMatchObject({ lat: 29.5572, lng: 106.5771, swapped: true });

    expect(parseCoordinateText('29.5572   106.5771')).toMatchObject({ lat: 29.5572, lng: 106.5771 });
    expect(parseCoordinateText('(29.5572, 106.5771)')).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
    });
  });

  it('parses hemisphere markers and labelled fields with high confidence', () => {
    expect(parseCoordinateText('N29.5572 E106.5771')).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
      confidence: 'high',
    });
    expect(parseCoordinateText('29.5572N 106.5771E')).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
      confidence: 'high',
    });
    expect(parseCoordinateText('lat=29.5572 lng=106.5771')).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
      confidence: 'high',
    });
    expect(parseCoordinateText('纬度：29.5572 经度：106.5771')).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
    });
    expect(parseCoordinateText('29.5572 S, 106.5771 W')).toMatchObject({
      lat: -29.5572,
      lng: -106.5771,
    });
  });

  it('parses DMS and degrees-minutes notations', () => {
    const dms = parseCoordinateText('29°33\'25.9"N 106°34\'37.6"E');
    expect(dms?.format).toBe('dms');
    expect(dms?.lat).toBeCloseTo(WGS_LAT_DMS, 9);
    expect(dms?.lng).toBeCloseTo(WGS_LNG_DMS, 9);

    const unicodeDms = parseCoordinateText('29° 33′ 25.9″ N, 106° 34′ 37.6″ E');
    expect(unicodeDms?.lat).toBeCloseTo(WGS_LAT_DMS, 9);
    expect(unicodeDms?.lng).toBeCloseTo(WGS_LNG_DMS, 9);

    const dm = parseCoordinateText("29°33.43'N 106°34.37'E");
    expect(dm?.format).toBe('dm');
    expect(dm?.lat).toBeCloseTo(29 + 33.43 / 60, 9);
    expect(dm?.lng).toBeCloseTo(106 + 34.37 / 60, 9);

    const chineseDms = parseCoordinateText('29度33分25.9秒N 106度34分37.6秒E');
    expect(chineseDms?.lat).toBeCloseTo(WGS_LAT_DMS, 9);
    expect(chineseDms?.lng).toBeCloseTo(WGS_LNG_DMS, 9);

    expect(parseCoordinateText('29°N 106°E')).toMatchObject({
      lat: 29,
      lng: 106,
      format: 'degrees',
    });
  });

  it('converts GCJ-02 input to WGS-84 and supports manual swapping', () => {
    const wgs84 = parseCoordinateText('29.5572, 106.5771');
    const gcj02 = parseCoordinateText('29.5572, 106.5771', { sourceSystem: 'GCJ02' });
    expect(gcj02?.sourceSystem).toBe('GCJ02');
    expect(gcj02?.coordinateSystem).toBe('WGS84');
    expect(gcj02?.notes.join(' ')).toContain('GCJ-02');
    expect(gcj02?.lat).not.toBeCloseTo(wgs84?.lat ?? 0, 6);
    expect(Math.abs((gcj02?.lat ?? 0) - 29.5572)).toBeLessThan(0.02);
    expect(Math.abs((gcj02?.lng ?? 0) - 106.5771)).toBeLessThan(0.02);

    expect(parseCoordinateText('30.5, 29.5')).toMatchObject({ lat: 30.5, lng: 29.5 });
    expect(parseCoordinateText('30.5, 29.5', { swap: true })).toMatchObject({
      lat: 29.5,
      lng: 30.5,
    });

    // Swapping a pair that would leave latitude out of range is refused, not silently applied.
    expect(parseCoordinateText('29.5572, 106.5771', { swap: true })).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
    });
  });

  it('rejects text without two plausible coordinates', () => {
    for (const input of [
      '',
      'hello world',
      '29.5572',
      '91, 181',
      '200, 300',
      '纬度 29.5 经度 200.5',
      '29°61\'00"N 106°00\'00"E',
    ]) {
      expect(parseCoordinateText(input), input).toBeNull();
    }
    expect(parseCoordinateText('x'.repeat(600))).toBeNull();
  });

  it('ignores CRS noise prefixes instead of treating them as coordinates', () => {
    expect(parseCoordinateText('WGS84 29.5572, 106.5771')).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
    });
    expect(parseCoordinateText('EPSG:4326 106.5771, 29.5572')).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
    });
    expect(parseCoordinateText('alt=120 29.5572, 106.5771')).toMatchObject({
      lat: 29.5572,
      lng: 106.5771,
    });
  });
});

/* ------------------------------------------------------------------------------------------------
 * EXIF parser (synthetic JPEG fixtures)
 * ---------------------------------------------------------------------------------------------- */

interface ExifFixtureOptions {
  littleEndian?: boolean;
  make?: string | null;
  model?: string | null;
  dateTime?: string | null;
  latDeg?: number;
  latMin?: number;
  latSec?: number;
  latRef?: 'N' | 'S';
  lngDeg?: number;
  lngMin?: number;
  lngSec?: number;
  lngRef?: 'E' | 'W';
  includeGps?: boolean;
}

function buildExifJpeg(options: ExifFixtureOptions = {}): Uint8Array {
  const little = options.littleEndian ?? true;
  const make = options.make === null ? null : (options.make ?? 'CocoCam');
  const model = options.model === null ? null : (options.model ?? 'CC-1');
  const dateTime = options.dateTime === null ? null : (options.dateTime ?? '2026:11:20 08:30:00');
  const includeGps = options.includeGps ?? true;

  const encoder = new TextEncoder();
  const toBytes = (value: string): Uint8Array => {
    const encoded = encoder.encode(value);
    const bytes = new Uint8Array(encoded.length + 1);
    bytes.set(encoded);
    return bytes;
  };
  const makeBytes = make ? toBytes(make) : new Uint8Array(0);
  const modelBytes = model ? toBytes(model) : new Uint8Array(0);
  const dateTimeBytes = dateTime ? toBytes(dateTime) : new Uint8Array(0);
  const originalBytes = dateTime ? toBytes(dateTime) : new Uint8Array(0);

  const ifd0EntryCount =
    (makeBytes.length > 0 ? 1 : 0) +
    (modelBytes.length > 0 ? 1 : 0) +
    (dateTimeBytes.length > 0 ? 1 : 0) +
    1 +
    (includeGps ? 1 : 0);
  const ifd0Offset = 8;
  const exifIfdOffset = ifd0Offset + 2 + ifd0EntryCount * 12 + 4;
  const exifEntryCount = originalBytes.length > 0 ? 1 : 0;
  const gpsIfdOffset = exifIfdOffset + 2 + exifEntryCount * 12 + 4;
  const gpsEntryCount = 4;
  const dataStart = includeGps
    ? gpsIfdOffset + 2 + gpsEntryCount * 12 + 4
    : exifIfdOffset + 2 + exifEntryCount * 12 + 4;

  let cursor = dataStart;
  const allocate = (length: number): number => {
    const offset = cursor;
    cursor += length;
    return offset;
  };

  const makeOffset = makeBytes.length ? allocate(makeBytes.length) : 0;
  const modelOffset = modelBytes.length ? allocate(modelBytes.length) : 0;
  const dateTimeOffset = dateTimeBytes.length ? allocate(dateTimeBytes.length) : 0;
  const originalOffset = originalBytes.length ? allocate(originalBytes.length) : 0;
  const latRationalOffset = includeGps ? allocate(24) : 0;
  const lngRationalOffset = includeGps ? allocate(24) : 0;
  const tiffLength = cursor;

  const tiff = new Uint8Array(tiffLength);
  const view = new DataView(tiff.buffer);
  const writeRational = (
    offset: number,
    numerator: number,
    denominator: number,
    index: number,
  ): void => {
    view.setUint32(offset + index * 8, numerator, little);
    view.setUint32(offset + index * 8 + 4, denominator, little);
  };
  const writeEntry = (
    ifdOffset: number,
    index: number,
    tag: number,
    type: number,
    count: number,
    value: number,
  ): void => {
    const entryOffset = ifdOffset + 2 + index * 12;
    view.setUint16(entryOffset, tag, little);
    view.setUint16(entryOffset + 2, type, little);
    view.setUint32(entryOffset + 4, count, little);
    view.setUint32(entryOffset + 8, value, little);
  };

  if (little) {
    tiff[0] = 0x49;
    tiff[1] = 0x49;
  } else {
    tiff[0] = 0x4d;
    tiff[1] = 0x4d;
  }
  view.setUint16(2, 42, little);
  view.setUint32(4, ifd0Offset, little);

  view.setUint16(ifd0Offset, ifd0EntryCount, little);
  let entryIndex = 0;
  if (makeBytes.length) {
    writeEntry(ifd0Offset, entryIndex, 0x010f, 2, makeBytes.length, makeOffset);
    entryIndex += 1;
  }
  if (modelBytes.length) {
    writeEntry(ifd0Offset, entryIndex, 0x0110, 2, modelBytes.length, modelOffset);
    entryIndex += 1;
  }
  if (dateTimeBytes.length) {
    writeEntry(ifd0Offset, entryIndex, 0x0132, 2, dateTimeBytes.length, dateTimeOffset);
    entryIndex += 1;
  }
  writeEntry(ifd0Offset, entryIndex, 0x8769, 4, 1, exifIfdOffset);
  entryIndex += 1;
  if (includeGps) {
    writeEntry(ifd0Offset, entryIndex, 0x8825, 4, 1, gpsIfdOffset);
  }
  view.setUint32(ifd0Offset + 2 + ifd0EntryCount * 12, 0, little);

  view.setUint16(exifIfdOffset, exifEntryCount, little);
  if (originalBytes.length) {
    writeEntry(exifIfdOffset, 0, 0x9003, 2, originalBytes.length, originalOffset);
  }
  view.setUint32(exifIfdOffset + 2 + exifEntryCount * 12, 0, little);

  if (includeGps) {
    view.setUint16(gpsIfdOffset, gpsEntryCount, little);
    const writeInlineAscii = (index: number, tag: number, char: string): void => {
      const entryOffset = gpsIfdOffset + 2 + index * 12;
      view.setUint16(entryOffset, tag, little);
      view.setUint16(entryOffset + 2, 2, little);
      view.setUint32(entryOffset + 4, 2, little);
      tiff[entryOffset + 8] = char.charCodeAt(0);
      tiff[entryOffset + 9] = 0;
    };
    writeInlineAscii(0, 0x0001, options.latRef ?? 'N');
    writeEntry(gpsIfdOffset, 1, 0x0002, 5, 3, latRationalOffset);
    writeInlineAscii(2, 0x0003, options.lngRef ?? 'E');
    writeEntry(gpsIfdOffset, 3, 0x0004, 5, 3, lngRationalOffset);
    view.setUint32(gpsIfdOffset + 2 + gpsEntryCount * 12, 0, little);

    writeRational(latRationalOffset, options.latDeg ?? 29, 1, 0);
    writeRational(latRationalOffset, options.latMin ?? 33, 1, 1);
    writeRational(latRationalOffset, Math.round((options.latSec ?? 25.9) * 100), 100, 2);
    writeRational(lngRationalOffset, options.lngDeg ?? 106, 1, 0);
    writeRational(lngRationalOffset, options.lngMin ?? 34, 1, 1);
    writeRational(lngRationalOffset, Math.round((options.lngSec ?? 37.6) * 100), 100, 2);
  }

  if (makeBytes.length) tiff.set(makeBytes, makeOffset);
  if (modelBytes.length) tiff.set(modelBytes, modelOffset);
  if (dateTimeBytes.length) tiff.set(dateTimeBytes, dateTimeOffset);
  if (originalBytes.length) tiff.set(originalBytes, originalOffset);

  const app1PayloadLength = 6 + tiff.length;
  const jpeg = new Uint8Array(2 + 4 + app1PayloadLength + 2);
  jpeg[0] = 0xff;
  jpeg[1] = 0xd8;
  jpeg[2] = 0xff;
  jpeg[3] = 0xe1;
  jpeg[4] = ((app1PayloadLength + 2) >> 8) & 0xff;
  jpeg[5] = (app1PayloadLength + 2) & 0xff;
  jpeg[6] = 0x45;
  jpeg[7] = 0x78;
  jpeg[8] = 0x69;
  jpeg[9] = 0x66;
  jpeg[10] = 0x00;
  jpeg[11] = 0x00;
  jpeg.set(tiff, 12);
  jpeg[jpeg.length - 2] = 0xff;
  jpeg[jpeg.length - 1] = 0xd9;
  return jpeg;
}

describe('exifParser', () => {
  it('reads GPS, DateTimeOriginal, Make and Model from a little-endian JPEG', () => {
    const exif = parseExifFromBytes(buildExifJpeg());
    expect(exif).not.toBeNull();
    expect(exif?.gps?.lat).toBeCloseTo(WGS_LAT_DMS, 6);
    expect(exif?.gps?.lng).toBeCloseTo(WGS_LNG_DMS, 6);
    expect(exif?.gps?.coordinateSystem).toBe('WGS84');
    expect(exif?.capturedAt).toBe('2026-11-20');
    expect(exif?.capturedTime).toBe('08:30:00');
    expect(exif?.make).toBe('CocoCam');
    expect(exif?.model).toBe('CC-1');
  });

  it('handles big-endian TIFF and S/W references', () => {
    const exif = parseExifFromBytes(
      buildExifJpeg({
        littleEndian: false,
        latRef: 'S',
        lngRef: 'W',
        latDeg: 33,
        latMin: 51,
        latSec: 0,
        lngDeg: 151,
        lngMin: 12,
        lngSec: 0,
      }),
    );
    expect(exif?.gps?.lat).toBeCloseTo(-(33 + 51 / 60), 6);
    expect(exif?.gps?.lng).toBeCloseTo(-(151 + 12 / 60), 6);
    expect(exif?.make).toBe('CocoCam');
  });

  it('returns null when there is no usable GPS, but metadata still exposes the date', () => {
    const withoutGps = buildExifJpeg({ includeGps: false });
    expect(parseExifFromBytes(withoutGps)).toBeNull();
    const metadata = parseExifMetadataFromBytes(withoutGps);
    expect(metadata?.gps).toBeNull();
    expect(metadata?.capturedAt).toBe('2026-11-20');

    const zeroPlaceholder = buildExifJpeg({
      latDeg: 0,
      latMin: 0,
      latSec: 0,
      lngDeg: 0,
      lngMin: 0,
      lngSec: 0,
    });
    expect(parseExifFromBytes(zeroPlaceholder)).toBeNull();
    expect(parseExifMetadataFromBytes(zeroPlaceholder)?.gps).toBeNull();

    const noUsefulFields = buildExifJpeg({
      includeGps: false,
      make: null,
      model: null,
      dateTime: null,
    });
    expect(parseExifMetadataFromBytes(noUsefulFields)).toBeNull();
  });

  it('fails gracefully on non-JPEG, truncated and corrupted input', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    expect(parseExifFromBytes(png)).toBeNull();
    expect(parseExifFromBytes(new Uint8Array(0))).toBeNull();

    const jpeg = buildExifJpeg();
    expect(parseExifFromBytes(jpeg.subarray(0, 40))).toBeNull();
    expect(parseExifMetadataFromBytes(jpeg.subarray(0, 40))).toBeNull();

    const brokenExifHeader = jpeg.slice();
    brokenExifHeader[8] = 0x00;
    brokenExifHeader[9] = 0x00;
    expect(parseExifFromBytes(brokenExifHeader)).toBeNull();

    const badMagic = jpeg.slice();
    badMagic[14] = 0x00;
    badMagic[15] = 0x00;
    expect(parseExifMetadataFromBytes(badMagic)).toBeNull();
  });

  it('works through Blob/File based entry points', async () => {
    const jpeg = buildExifJpeg();
    const blob = new Blob([jpeg], { type: 'image/jpeg' });
    const exif = await parseExifFromBlob(blob);
    expect(exif?.gps?.lat).toBeCloseTo(WGS_LAT_DMS, 6);
  });
});

/* ------------------------------------------------------------------------------------------------
 * Persistent storage + backup reminder
 * ---------------------------------------------------------------------------------------------- */

describe('storagePersist', () => {
  it('reports unsupported environments without throwing', async () => {
    expect(await ensurePersistentStorage(null)).toEqual({
      supported: false,
      persisted: false,
      granted: false,
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
      usageRatio: null,
    });
    expect((await readPersistentStorageStatus(null)).supported).toBe(false);
  });

  it('requests persistence and reports quota information', async () => {
    const manager = {
      persisted: vi.fn(async () => false),
      persist: vi.fn(async () => true),
      estimate: vi.fn(async () => ({ quota: 1_000, usage: 250 })),
    };
    const status = await ensurePersistentStorage(manager);
    expect(status).toMatchObject({
      supported: true,
      persisted: true,
      granted: true,
      quotaBytes: 1_000,
      usageBytes: 250,
      availableBytes: 750,
      usageRatio: 0.25,
    });
    expect(manager.persist).toHaveBeenCalledTimes(1);

    const skipped = await ensurePersistentStorage({
      persisted: async () => true,
      persist: vi.fn(async () => false),
    });
    expect(skipped.persisted).toBe(true);
    expect(skipped.granted).toBe(true);
  });

  it('stays quiet when the storage API rejects or is missing', async () => {
    const manager = {
      persisted: async () => {
        throw new Error('denied');
      },
      persist: async () => {
        throw new Error('denied');
      },
      estimate: async () => {
        throw new Error('denied');
      },
    };
    const status = await ensurePersistentStorage(manager);
    expect(status).toMatchObject({
      supported: true,
      persisted: false,
      granted: false,
      quotaBytes: null,
    });

    const safariLike = await ensurePersistentStorage({});
    expect(safariLike.supported).toBe(true);
    expect(safariLike.granted).toBe(false);
  });

  it('tracks the last backup export and computes a gentle reminder', () => {
    expect(getLastBackupExportedAt()).toBeNull();
    expect(evaluateBackupReminder({ placeCount: 2 })).toMatchObject({
      shouldRemind: false,
      reason: 'too_few_places',
      thresholdDays: BACKUP_REMINDER_AFTER_DAYS,
    });
    expect(evaluateBackupReminder({ placeCount: 5 })).toMatchObject({
      shouldRemind: true,
      reason: 'never_exported',
      lastExportedAt: null,
    });

    markBackupExportedNow(new Date('2026-12-01T00:00:00.000Z'));
    expect(getLastBackupExportedAt()).toBe('2026-12-01T00:00:00.000Z');

    expect(
      evaluateBackupReminder({ placeCount: 5, now: '2026-12-10T00:00:00.000Z' }),
    ).toMatchObject({ shouldRemind: false, reason: 'fresh', daysSinceExport: 9 });
    expect(
      evaluateBackupReminder({ placeCount: 5, now: '2026-12-20T00:00:00.000Z' }),
    ).toMatchObject({ shouldRemind: true, reason: 'stale', daysSinceExport: 19 });

    localStorage.setItem('cocodot-backup-last-export-v1', 'not-a-date');
    expect(evaluateBackupReminder({ placeCount: 5 })).toMatchObject({
      shouldRemind: true,
      reason: 'never_exported',
    });
  });
});

/* ------------------------------------------------------------------------------------------------
 * Service worker
 * ---------------------------------------------------------------------------------------------- */

const SW_ORIGIN = 'https://cocodot.test';
const SHELL_CACHE_NAME = 'cocodot-shell-v13';

function cacheKey(input: unknown): string {
  const raw =
    typeof input === 'string'
      ? input
      : typeof (input as { url?: unknown })?.url === 'string'
        ? String((input as { url: string }).url)
        : String(input);
  try {
    return new URL(raw, SW_ORIGIN).href;
  } catch {
    return raw;
  }
}

class FakeCache {
  readonly entries = new Map<string, Response>();

  async add(input: unknown): Promise<void> {
    this.entries.set(cacheKey(input), new Response(`precached:${cacheKey(input)}`));
  }

  async put(input: unknown, response: Response): Promise<void> {
    this.entries.set(cacheKey(input), response);
  }

  async match(input: unknown): Promise<Response | undefined> {
    return this.entries.get(cacheKey(input));
  }
}

class FakeCacheStorage {
  readonly stores = new Map<string, FakeCache>();

  async open(name: string): Promise<FakeCache> {
    let store = this.stores.get(name);
    if (!store) {
      store = new FakeCache();
      this.stores.set(name, store);
    }
    return store;
  }

  async keys(): Promise<string[]> {
    return Array.from(this.stores.keys());
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }
}

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
  destination: string;
  headers: { get: (name: string) => string | null };
}

interface SwEvent {
  request?: FakeRequest;
  responded: Promise<Response> | null;
  waits: Promise<unknown>[];
  respondWith?: (response: Promise<Response> | Response) => void;
  waitUntil?: (promise: Promise<unknown>) => void;
}

interface SwHarness {
  listeners: Map<string, (event: SwEvent) => void>;
  storage: FakeCacheStorage;
  fetchCalls: string[];
  dispatch: (type: string, event: SwEvent) => Promise<SwEvent>;
}

function makeRequest(
  url: string,
  init: {
    method?: string;
    mode?: string;
    destination?: string;
    headers?: Record<string, string>;
  } = {},
): FakeRequest {
  const headerMap = new Map(
    Object.entries(init.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return {
    url: new URL(url, SW_ORIGIN).href,
    method: init.method ?? 'GET',
    mode: init.mode ?? 'cors',
    destination: init.destination ?? '',
    headers: { get: (name: string) => headerMap.get(name.toLowerCase()) ?? null },
  };
}

const swSource = readFileSync(fileURLToPath(new URL('../public/sw.js', import.meta.url)), 'utf8');

function createSwHarness(
  fetchImpl: (input: unknown, init?: RequestInit) => Promise<Response>,
): SwHarness {
  const listeners = new Map<string, (event: SwEvent) => void>();
  const storage = new FakeCacheStorage();
  const fetchCalls: string[] = [];
  const wrappedFetch = async (input: unknown, init?: RequestInit): Promise<Response> => {
    fetchCalls.push(cacheKey(input));
    return fetchImpl(input, init);
  };
  const selfFake = {
    location: { origin: SW_ORIGIN },
    addEventListener: (type: string, handler: (event: SwEvent) => void) => {
      listeners.set(type, handler);
    },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  vi.stubGlobal('caches', storage);
  vi.stubGlobal('fetch', wrappedFetch);
  new Function('self', swSource)(selfFake);

  const dispatch = async (type: string, event: SwEvent): Promise<SwEvent> => {
    const handler = listeners.get(type);
    if (!handler) throw new Error(`service worker has no ${type} listener`);
    handler(event);
    if (event.responded) await event.responded;
    await Promise.all(event.waits);
    return event;
  };
  return { listeners, storage, fetchCalls, dispatch };
}

function createEvent(request?: FakeRequest): SwEvent {
  const event: SwEvent = {
    request,
    responded: null,
    waits: [],
    respondWith(response) {
      event.responded = Promise.resolve(response);
    },
    waitUntil(promise) {
      event.waits.push(promise);
    },
  };
  return event;
}

describe('service worker (public/sw.js)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('precaches the shell under cocodot-shell-v13 and drops legacy caches', async () => {
    const harness = createSwHarness(async () => new Response('ok'));
    await harness.dispatch('install', createEvent());

    const shell = harness.storage.stores.get(SHELL_CACHE_NAME);
    expect(shell).toBeDefined();
    expect(shell?.entries.has(`${SW_ORIGIN}/`)).toBe(true);
    expect(shell?.entries.has(`${SW_ORIGIN}/index.html`)).toBe(true);
    expect(shell?.entries.has(`${SW_ORIGIN}/offline.html`)).toBe(true);

    await harness.storage.open('urbex-offline-v1');
    await harness.storage.open('cocodot-shell-v12');
    await harness.dispatch('activate', createEvent());
    expect(harness.storage.stores.has('urbex-offline-v1')).toBe(false);
    expect(harness.storage.stores.has('cocodot-shell-v12')).toBe(false);
    expect(harness.storage.stores.has(SHELL_CACHE_NAME)).toBe(true);
  });

  it('never intercepts API, AMap, cross-origin, POST or credentialed requests', async () => {
    const harness = createSwHarness(async () => new Response('network'));
    await harness.dispatch('install', createEvent());

    const skipped = [
      createEvent(makeRequest('/api/v1/places')),
      createEvent(makeRequest('/_AMapService/v4/map/styles')),
      createEvent(makeRequest('https://tiles.example.com/3/1/2.png')),
      createEvent(makeRequest('/api/v1/places', { method: 'POST' })),
      createEvent(makeRequest('/assets/app.js', { headers: { Authorization: 'Bearer x' } })),
      createEvent(makeRequest('/assets/app.js', { headers: { Range: 'bytes=0-100' } })),
    ];
    for (const event of skipped) {
      await harness.dispatch('fetch', event);
      expect(event.responded).toBeNull();
    }
    expect(harness.fetchCalls).toHaveLength(0);
    const shell = harness.storage.stores.get(SHELL_CACHE_NAME);
    expect(shell?.entries.has(`${SW_ORIGIN}/api/v1/places`)).toBe(false);
  });

  it('serves navigations network-first and falls back to the cached shell', async () => {
    let online = true;
    const harness = createSwHarness(async () =>
      online
        ? new Response('<html>app</html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          })
        : Promise.reject(new Error('offline')),
    );

    const onlineEvent = createEvent(
      makeRequest('/', { mode: 'navigate', destination: 'document' }),
    );
    await harness.dispatch('fetch', onlineEvent);
    const onlineBody = await (await onlineEvent.responded)?.text();
    expect(onlineBody).toContain('app');
    const shell = harness.storage.stores.get(SHELL_CACHE_NAME);
    expect(shell?.entries.has(`${SW_ORIGIN}/`)).toBe(true);

    online = false;
    const offlineEvent = createEvent(
      makeRequest('/route/42', { mode: 'navigate', destination: 'document' }),
    );
    await harness.dispatch('fetch', offlineEvent);
    const offlineBody = await (await offlineEvent.responded)?.text();
    expect(offlineBody).toContain('app');
  });

  it('never replaces the cached shell with a non-HTML document', async () => {
    const requestUrl = (input: unknown): string =>
      typeof input === 'string' ? input : String((input as { url?: string }).url ?? '');
    const harness = createSwHarness(async (input) =>
      requestUrl(input).includes('/legal/')
        ? new Response('# 隐私政策', {
            status: 200,
            headers: { 'content-type': 'text/markdown' },
          })
        : new Response('<html>app</html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
    );

    const shellEvent = createEvent(
      makeRequest('/', { mode: 'navigate', destination: 'document' }),
    );
    await harness.dispatch('fetch', shellEvent);
    const legalEvent = createEvent(
      makeRequest('/legal/PRIVACY.md', { mode: 'navigate', destination: 'document' }),
    );
    await harness.dispatch('fetch', legalEvent);

    const cache = await harness.storage.open(SHELL_CACHE_NAME);
    const cachedShell = await cache.match('/');
    expect(await cachedShell?.text()).toContain('app');
  });

  it('falls back to /offline.html when even the shell is missing', async () => {
    const harness = createSwHarness(async () => Promise.reject(new Error('offline')));
    const cache = await harness.storage.open(SHELL_CACHE_NAME);
    await cache.put('/offline.html', new Response('<html>offline page</html>'));

    const event = createEvent(
      makeRequest('/deep/link', { mode: 'navigate', destination: 'document' }),
    );
    await harness.dispatch('fetch', event);
    const body = await (await event.responded)?.text();
    expect(body).toContain('offline page');
  });

  it('serves hashed assets cache-first and refreshes them in the background', async () => {
    const harness = createSwHarness(async () => new Response('fresh-bundle', { status: 200 }));
    const event = createEvent(makeRequest('/assets/index-abc12345.js'));
    await harness.dispatch('fetch', event);
    expect(await (await event.responded)?.text()).toBe('fresh-bundle');

    const cache = await harness.storage.open(SHELL_CACHE_NAME);
    expect(cache.entries.has(`${SW_ORIGIN}/assets/index-abc12345.js`)).toBe(true);

    const cachedEvent = createEvent(makeRequest('/assets/index-abc12345.js'));
    await harness.dispatch('fetch', cachedEvent);
    expect(await (await cachedEvent.responded)?.text()).toBe('fresh-bundle');
    expect(
      harness.fetchCalls.filter((url) => url.endsWith('/assets/index-abc12345.js')).length,
    ).toBe(2);
  });

  it('bypasses standalone /download/ pages so they never overwrite the cached SPA shell', async () => {
    const harness = createSwHarness(async () => new Response('<html>download</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }));
    const navEvent = createEvent(
      makeRequest('/download/', { mode: 'navigate', destination: 'document' }),
    );
    const manifestEvent = createEvent(makeRequest('/download/release-manifest.json'));
    await harness.dispatch('fetch', navEvent);
    await harness.dispatch('fetch', manifestEvent);
    expect(navEvent.responded).toBeNull();
    expect(manifestEvent.responded).toBeNull();
    expect(harness.fetchCalls).toHaveLength(0);
  });
});
