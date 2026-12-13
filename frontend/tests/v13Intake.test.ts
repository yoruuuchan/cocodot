// SPDX-License-Identifier: AGPL-3.0-only
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceDetail, PlacePatchPayload } from '../src/api/types';
import {
  buildDraftPrefillFromIncomingShare,
  inspectPhotoExif,
  NO_GPS_PHOTO_NOTICE,
  resolveIncomingSharePayload,
  startIncomingShareIntake,
  type NormalizedIncomingShare,
} from '../src/hooks/useIncomingShare';
import {
  buildQuickPinDefaultName,
  submitQuickFieldPin,
} from '../src/components/mobile/MobileAddPlaceSheet';
import {
  addCustomTags,
  applyPhotoDateToDraft,
  buildDuplicateMergePatch,
  MAX_PLACE_IMAGES,
  mergeDraftIntoExistingPlace,
  PRESET_SCENE_TAGS,
  toggleSceneTag,
} from '../src/components/PlaceFormSheet';
import { mergeFilterTags } from '../src/components/FilterPopover';
import {
  buildPlacesGeoExportBlob,
  formatBackupReminderCopy,
  formatDistributionFlavorLabel,
  importKmlOrGpxDocument,
  resolveDownloadPageUrl,
} from '../src/components/SettingsModal';
import { parseCoordinateText } from '../src/local/coordInputParser';
import { GeoParseError, parseGeoDocument } from '../src/local/geoParsers';
import { clearAllLocalData, localStore } from '../src/local/localStore';
import {
  clearLastBackupExportedAt,
  evaluateBackupReminder,
  markBackupExportedNow,
} from '../src/local/storagePersist';
import type { IncomingSharePayload } from '../src/utils/shareInbox';
import { installMemoryLocalStorage, resetTestDatabase } from './testHelpers';

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from([...text, '\0'], (ch) => ch.charCodeAt(0));
}

function buildTestExifJpeg(options: {
  includeGps?: boolean;
  dateTimeOriginal?: string;
  model?: string;
} = {}): Uint8Array {
  const includeGps = options.includeGps ?? true;
  const original = asciiBytes(options.dateTimeOriginal ?? '2026:11:20 08:30:00');
  const model = asciiBytes(options.model ?? 'CocoCam-X');

  const ifd0Count = 2 + (includeGps ? 1 : 0);
  const ifd0Offset = 8;
  const ifd0Size = 2 + ifd0Count * 12 + 4;
  const exifOffset = ifd0Offset + ifd0Size;
  const exifSize = 2 + 12 + 4;
  const gpsOffset = exifOffset + exifSize;
  const gpsSize = includeGps ? 2 + 4 * 12 + 4 : 0;

  let cursor = gpsOffset + gpsSize;
  const alloc = (len: number): number => {
    const start = cursor;
    cursor += len + (len % 2);
    return start;
  };
  const modelOffset = alloc(model.length);
  const originalOffset = alloc(original.length);
  const latOffset = includeGps ? alloc(24) : 0;
  const lngOffset = includeGps ? alloc(24) : 0;

  const tiff = new Uint8Array(cursor);
  const view = new DataView(tiff.buffer);
  tiff[0] = 0x49;
  tiff[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifd0Offset, true);

  const writeEntry = (base: number, idx: number, tag: number, type: number, count: number, val: number) => {
    const pos = base + 2 + idx * 12;
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    view.setUint32(pos + 8, val, true);
  };

  const writeRational = (base: number, num: number, den: number, slot: number) => {
    view.setUint32(base + slot * 8, num, true);
    view.setUint32(base + slot * 8 + 4, den, true);
  };

  view.setUint16(ifd0Offset, ifd0Count, true);
  writeEntry(ifd0Offset, 0, 0x0110, 2, model.length, modelOffset);
  writeEntry(ifd0Offset, 1, 0x8769, 4, 1, exifOffset);
  if (includeGps) {
    writeEntry(ifd0Offset, 2, 0x8825, 4, 1, gpsOffset);
  }
  view.setUint32(ifd0Offset + 2 + ifd0Count * 12, 0, true);

  view.setUint16(exifOffset, 1, true);
  writeEntry(exifOffset, 0, 0x9003, 2, original.length, originalOffset);
  view.setUint32(exifOffset + 2 + 12, 0, true);

  if (includeGps) {
    view.setUint16(gpsOffset, 4, true);
    const writeInlineChar = (idx: number, tag: number, ch: string) => {
      const pos = gpsOffset + 2 + idx * 12;
      view.setUint16(pos, tag, true);
      view.setUint16(pos + 2, 2, true);
      view.setUint32(pos + 4, 2, true);
      tiff[pos + 8] = ch.charCodeAt(0);
      tiff[pos + 9] = 0;
    };
    writeInlineChar(0, 0x0001, 'N');
    writeEntry(gpsOffset, 1, 0x0002, 5, 3, latOffset);
    writeInlineChar(2, 0x0003, 'E');
    writeEntry(gpsOffset, 3, 0x0004, 5, 3, lngOffset);
    view.setUint32(gpsOffset + 2 + 4 * 12, 0, true);

    writeRational(latOffset, 29, 1, 0);
    writeRational(latOffset, 33, 1, 1);
    writeRational(latOffset, 2590, 100, 2);
    writeRational(lngOffset, 106, 1, 0);
    writeRational(lngOffset, 34, 1, 1);
    writeRational(lngOffset, 3760, 100, 2);
  }

  tiff.set(model, modelOffset);
  tiff.set(original, originalOffset);

  const payloadLen = 6 + tiff.length;
  const jpeg = new Uint8Array(2 + 4 + payloadLen + 2);
  jpeg[0] = 0xff;
  jpeg[1] = 0xd8;
  jpeg[2] = 0xff;
  jpeg[3] = 0xe1;
  jpeg[4] = ((payloadLen + 2) >> 8) & 0xff;
  jpeg[5] = (payloadLen + 2) & 0xff;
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

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(async () => {
  installMemoryLocalStorage();
  await resetTestDatabase();
  await clearAllLocalData();
  clearLastBackupExportedAt();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------------------------------------
 * 1. NEED-01: useIncomingShare cold/hot queue ordering, EXIF no-GPS fallback & privacy boundary
 * ---------------------------------------------------------------------------------------------- */

describe('NEED-01 · useIncomingShare & zero-friction intake', () => {
  it('subscribes to hot-launch events BEFORE draining the cold-start share queue', async () => {
    const order: string[] = [];
    let emitHot: ((share: IncomingSharePayload) => void) | null = null;
    const remove = vi.fn(async () => {});
    const delivered: NormalizedIncomingShare[] = [];

    const cold1: IncomingSharePayload = {
      id: 'cold-1',
      kind: 'text',
      text: '29.5572, 106.5771',
      receivedAt: 1000,
    };
    const cold2: IncomingSharePayload = {
      id: 'cold-2',
      kind: 'text',
      text: 'https://example.com/urbex-spot',
      receivedAt: 1001,
    };
    const hot1: IncomingSharePayload = {
      id: 'hot-1',
      kind: 'text',
      subject: '老厂房入口',
      text: '29°33\'25.9"N 106°34\'37.6"E',
      receivedAt: 1002,
    };

    const queue: Array<IncomingSharePayload | null> = [cold1, cold2, null];

    const cleanup = startIncomingShareIntake(
      {
        onShare: (share) => {
          order.push(`deliver:${share.id}`);
          delivered.push(share);
        },
      },
      {
        subscribeNativeShare: async (handler) => {
          order.push('subscribe');
          emitHot = handler;
          return { remove };
        },
        consumePendingNativeShare: async () => {
          order.push('consume');
          return queue.shift() ?? null;
        },
      },
    );

    await flushMicrotasks();
    expect(order[0]).toBe('subscribe');
    expect(order.indexOf('subscribe')).toBeLessThan(order.indexOf('consume'));
    expect(delivered.map((s) => s.id)).toEqual(['cold-1', 'cold-2']);

    // Duplicate ID delivered on hot channel is ignored, new hot share is delivered
    emitHot!(cold1);
    emitHot!(hot1);
    await flushMicrotasks();
    expect(delivered.map((s) => s.id)).toEqual(['cold-1', 'cold-2', 'hot-1']);

    cleanup();
    expect(remove).toHaveBeenCalledOnce();
  });

  it('keeps shared links strictly non-silent (zero fetch calls) while highlighting online parse', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Network fetch must never run automatically for shared links');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const payload: IncomingSharePayload = {
      id: 'xhs-link-1',
      kind: 'text',
      text: '发现一个很棒的废弃厂区 https://xhslink.com/abc123 复制打开查看',
      receivedAt: 2000,
    };

    const normalized = await resolveIncomingSharePayload(payload);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(normalized?.kind).toBe('text');
    if (normalized?.kind === 'text') {
      expect(normalized.containsLink).toBe(true);
      expect(normalized.highlightOnlineParse).toBe(true);
      expect(normalized.parsedCoordinate).toBeNull();
    }

    const prefill = buildDraftPrefillFromIncomingShare(normalized!);
    expect(prefill.sourceRawText).toContain('https://xhslink.com/abc123');
    expect(prefill.highlightOnlineParse).toBe(true);
    expect(prefill.coordinate).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('extracts GPS and capture date from original JPEG bytes before any compression', async () => {
    const jpegWithGps = buildTestExifJpeg({
      includeGps: true,
      dateTimeOriginal: '2026:11:20 08:30:00',
      model: 'FieldCam-Pro',
    });
    const payload: IncomingSharePayload = {
      id: 'img-gps-1',
      kind: 'image',
      imageMimeType: 'image/jpeg',
      imageFilename: 'share-gps.jpg',
      imageSizeBytes: jpegWithGps.byteLength,
      receivedAt: 3000,
    };

    const resolved = await resolveIncomingSharePayload(payload, {
      readNativeShareImage: async () => new Blob([jpegWithGps], { type: 'image/jpeg' }),
    });

    expect(resolved?.kind).toBe('image');
    if (resolved?.kind === 'image') {
      expect(resolved.hasGps).toBe(true);
      expect(resolved.coordinate?.coordinateSystem).toBe('WGS84');
      expect(resolved.coordinate?.lat).toBeCloseTo(29 + 33 / 60 + 25.9 / 3600, 5);
      expect(resolved.coordinate?.lng).toBeCloseTo(106 + 34 / 60 + 37.6 / 3600, 5);
      expect(resolved.capturedDate).toBe('2026-11-20');
      expect(resolved.exif?.model).toBe('FieldCam-Pro');
      expect(resolved.file.name).toBe('share-gps.jpg');
    }
  });

  it('gracefully preserves cover photo and capture date when Android strips GPS EXIF', async () => {
    const jpegNoGps = buildTestExifJpeg({
      includeGps: false,
      dateTimeOriginal: '2026:09:15 17:45:00',
      model: 'Pixel-Clean',
    });
    const payload: IncomingSharePayload = {
      id: 'img-stripped-1',
      kind: 'image',
      imageMimeType: 'image/jpeg',
      imageFilename: 'share-stripped.jpg',
      imageSizeBytes: jpegNoGps.byteLength,
      receivedAt: 4000,
    };

    const resolved = await resolveIncomingSharePayload(payload, {
      readNativeShareImage: async () => new Blob([jpegNoGps], { type: 'image/jpeg' }),
    });

    expect(resolved?.kind).toBe('image');
    if (resolved?.kind === 'image') {
      expect(resolved.hasGps).toBe(false);
      expect(resolved.coordinate).toBeNull();
      expect(resolved.capturedDate).toBe('2026-09-15');
      expect(resolved.notice).toContain(NO_GPS_PHOTO_NOTICE);
      expect(resolved.file.size).toBe(jpegNoGps.byteLength);
    }

    const prefill = buildDraftPrefillFromIncomingShare(resolved!);
    expect(prefill.coordinate).toBeUndefined();
    expect(prefill.initialFiles).toHaveLength(1);
    expect(prefill.capturedDate).toBe('2026-09-15');
    expect(prefill.photoNotice).toContain(NO_GPS_PHOTO_NOTICE);

    // Date fills note when accessStatus is unknown, and fills accessInfoDate when known
    const unknownDraft = applyPhotoDateToDraft({
      accessStatus: 'unknown',
      accessInfoDate: '',
      note: '',
      capturedAt: '2026-09-15',
    });
    expect(unknownDraft.note).toBe('拍摄日期：2026-09-15');
    expect(unknownDraft.accessInfoDate).toBe('');

    const allowedDraft = applyPhotoDateToDraft({
      accessStatus: 'allowed',
      accessInfoDate: '',
      note: '',
      capturedAt: '2026-09-15',
    });
    expect(allowedDraft.accessInfoDate).toBe('2026-09-15');
    expect(allowedDraft.note).toBe('');
  });

  it('supports pure-local coordinate parsing with GCJ-02/WGS-84 and lat/lng swap', () => {
    const dms = parseCoordinateText(`29°33'25.9"N 106°34'37.6"E`);
    expect(dms).not.toBeNull();
    expect(dms?.format).toBe('dms');
    expect(dms?.lat).toBeCloseTo(29.557194, 5);
    expect(dms?.lng).toBeCloseTo(106.577111, 5);

    const gcj = parseCoordinateText('29.5572, 106.5771', { sourceSystem: 'GCJ02' });
    const wgs = parseCoordinateText('29.5572, 106.5771', { sourceSystem: 'WGS84' });
    expect(gcj).not.toBeNull();
    expect(wgs).not.toBeNull();
    expect(gcj!.lng).not.toBeCloseTo(wgs!.lng, 5);

    const swapped = parseCoordinateText('30.1234, 40.5678', { swap: true });
    expect(swapped?.lat).toBeCloseTo(40.5678, 4);
    expect(swapped?.lng).toBeCloseTo(30.1234, 4);
  });

  it('returns null safely when inspecting non-JPEG binary photos', async () => {
    const pngStub = new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47)], { type: 'image/png' });
    expect(await inspectPhotoExif(pngStub)).toBeNull();
  });
});

/* ------------------------------------------------------------------------------------------------
 * 2. NEED-02: Quick Field Pin minimal contract
 * ---------------------------------------------------------------------------------------------- */

describe('NEED-02 · Quick Field Pin', () => {
  it('formats default HH:MM quick-pin name and saves via minimal createPlace contract', async () => {
    const fixedDate = new Date(2026, 11, 13, 9, 5);
    expect(buildQuickPinDefaultName(fixedDate)).toBe('户外速记 09:05');

    const createPlace = vi.fn(async (payload) => localStore.createPlace(payload));
    const uploadPlaceImage = vi.fn(async () => ({
      id: 'img-1',
      url: 'blob:mock',
      mediaType: 'image/webp' as const,
      width: 100,
      height: 100,
      byteSize: 128,
      createdAt: new Date().toISOString(),
    }));
    const getPlace = vi.fn(async (id: string) => localStore.getPlace(id));

    const result = await submitQuickFieldPin(
      {
        name: '江边老码头',
        coordinate: { lng: 106.58, lat: 29.56, coordinateSystem: 'WGS84' },
        note: '铁门右侧有小路',
      },
      { createPlace, uploadPlaceImage, getPlace },
    );

    expect(createPlace).toHaveBeenCalledWith({
      name: '江边老码头',
      coordinate: { lng: 106.58, lat: 29.56, coordinateSystem: 'WGS84' },
      note: '铁门右侧有小路',
    });
    expect(uploadPlaceImage).not.toHaveBeenCalled();
    expect(result.place.name).toBe('江边老码头');
  });

  it('keeps the saved place even if optional photo upload fails', async () => {
    const file = new File([Uint8Array.of(1, 2, 3)], 'snap.jpg', { type: 'image/jpeg' });
    const result = await submitQuickFieldPin(
      {
        name: '',
        coordinate: { lng: 106.58, lat: 29.56, coordinateSystem: 'WGS84' },
        photoFile: file,
      },
      {
        createPlace: (payload) => localStore.createPlace(payload),
        uploadPlaceImage: async () => {
          throw new Error('图片格式不支持');
        },
        getPlace: (id) => localStore.getPlace(id),
      },
    );

    expect(result.place.name).toMatch(/^户外速记 \d{2}:\d{2}$/);
    expect(result.imageSummary).toContain('照片未上传');
  });
});

/* ------------------------------------------------------------------------------------------------
 * 3. LOOP-01: Duplicate merge (additive note, deduped links/tags, 5-image cap)
 * ---------------------------------------------------------------------------------------------- */

describe('LOOP-01 · duplicate additive merge', () => {
  const baseExisting: Pick<PlaceDetail, 'note' | 'transportNote' | 'links' | 'tags'> = {
    note: '南侧铁门可进',
    transportNote: '轻轨 2 号线步行 10 分钟',
    links: [{ url: 'https://example.com/a', title: '原始帖子' }],
    tags: ['废墟', '日落'],
  };

  it('appends new note with a blank line, never overwrites, and deduplicates links and tags', () => {
    const result = buildDuplicateMergePatch(baseExisting, {
      note: '顶楼东侧适合拍夜景',
      transportNote: '门口可停两台车',
      links: [
        { url: 'https://example.com/a', title: '重复链接' },
        { url: 'https://example.com/b', title: '新参考' },
      ],
      tags: ['日落', '夜景', '高机位'],
    });

    expect(result.hasChanges).toBe(true);
    expect(result.patch.note).toBe('南侧铁门可进\n\n顶楼东侧适合拍夜景');
    expect(result.patch.transportNote).toBe('轻轨 2 号线步行 10 分钟\n\n门口可停两台车');
    expect(result.patch.links).toEqual([
      { url: 'https://example.com/a', title: '原始帖子' },
      { url: 'https://example.com/b', title: '新参考' },
    ]);
    expect(result.patch.tags).toEqual(['废墟', '日落', '夜景', '高机位']);
    expect(result.addedLinks).toBe(1);
    expect(result.addedTags).toBe(2);
  });

  it('does not duplicate identical notes, links, or tags', () => {
    const result = buildDuplicateMergePatch(baseExisting, {
      note: '南侧铁门可进',
      links: [{ url: 'https://example.com/a', title: '原始帖子' }],
      tags: ['废墟'],
    });

    expect(result.hasChanges).toBe(false);
    expect(result.patch).toEqual({});
  });

  it('enforces the 5-image per-place cap and reports overflow clearly during merge', async () => {
    const existingImages = Array.from({ length: 4 }, (_, i) => ({
      id: `existing-${i}`,
      url: `blob:existing-${i}`,
      mediaType: 'image/webp' as const,
      width: 400,
      height: 300,
      byteSize: 1024,
      createdAt: '2026-11-01T00:00:00.000Z',
    }));

    const stored: PlaceDetail = {
      id: 'place-dup-1',
      name: '旧纺织厂',
      coordinate: { lng: 106.58, lat: 29.56, coordinateSystem: 'WGS84' },
      amapCoordinate: { lng: 106.583, lat: 29.557, coordinateSystem: 'GCJ02' },
      address: '渝中区示例路 1 号',
      province: '重庆市',
      city: '重庆市',
      district: '渝中区',
      adcode: null,
      category: '废墟',
      additionalCategories: [],
      tags: ['废墟'],
      status: 'want_to_go',
      accessStatus: 'allowed',
      accessInfoDate: '2026-11',
      note: '原备注内容',
      transportNote: null,
      links: [{ url: 'https://example.com/1', title: '旧链接' }],
      images: existingImages,
      coverImageUrl: existingImages[0].url,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };

    const patches: PlacePatchPayload[] = [];
    const uploadedNames: string[] = [];
    const mockClient = {
      getPlace: vi.fn(async () => ({ ...stored, images: [...stored.images] })),
      updatePlace: vi.fn(async (_id: string, patch: PlacePatchPayload) => {
        patches.push(patch);
        if (patch.note !== undefined) stored.note = patch.note;
        if (patch.links !== undefined) stored.links = patch.links;
        if (patch.tags !== undefined) stored.tags = patch.tags;
        return { ...stored };
      }),
      uploadPlaceImage: vi.fn(async (_id: string, file: File) => {
        uploadedNames.push(file.name);
        const added = {
          id: `uploaded-${uploadedNames.length}`,
          url: `blob:${file.name}`,
          mediaType: 'image/webp' as const,
          width: 400,
          height: 300,
          byteSize: 2048,
          createdAt: new Date().toISOString(),
        };
        stored.images = [...stored.images, added];
        return added;
      }),
    };

    const files = [
      new File([Uint8Array.of(1)], 'new-1.jpg', { type: 'image/jpeg' }),
      new File([Uint8Array.of(2)], 'new-2.jpg', { type: 'image/jpeg' }),
      new File([Uint8Array.of(3)], 'new-3.jpg', { type: 'image/jpeg' }),
    ];

    const merged = await mergeDraftIntoExistingPlace(
      stored.id,
      {
        note: '补充：东墙有阶梯',
        links: [
          { url: 'https://example.com/1', title: '重复' },
          { url: 'https://example.com/2', title: '新链接' },
        ],
        tags: ['废墟', '雨天'],
      },
      files,
      mockClient,
    );

    expect(patches).toHaveLength(1);
    expect(patches[0].note).toBe('原备注内容\n\n补充：东墙有阶梯');
    expect(patches[0].links).toHaveLength(2);
    expect(patches[0].tags).toEqual(['废墟', '雨天']);
    expect(uploadedNames).toEqual(['new-1.jpg']);
    expect(merged.uploadedCount).toBe(1);
    expect(merged.overflowCount).toBe(2);
    expect(merged.place.images).toHaveLength(MAX_PLACE_IMAGES);
    expect(merged.summary).toContain('最多 5 张上限');
  });
});

/* ------------------------------------------------------------------------------------------------
 * 4. NEED-09: Scene tags preset interaction & FilterPopover integration
 * ---------------------------------------------------------------------------------------------- */

describe('NEED-09 · scene tags and filtering', () => {
  it('exposes core preset tags, toggles cleanly, and parses comma-separated custom tags', () => {
    for (const required of ['雨天', '夜景', '日落', '室内', '废墟', '航拍', '高机位', '需徒步']) {
      expect(PRESET_SCENE_TAGS).toContain(required);
    }

    let tags: string[] = [];
    tags = toggleSceneTag(tags, '雨天');
    tags = toggleSceneTag(tags, '夜景');
    expect(tags).toEqual(['雨天', '夜景']);

    tags = toggleSceneTag(tags, '雨天');
    expect(tags).toEqual(['夜景']);

    tags = addCustomTags(tags, '赛博霓虹， 夜景,  顶楼天台；雨天');
    expect(tags).toEqual(['夜景', '赛博霓虹', '顶楼天台', '雨天']);
  });

  it('merges library tags with presets and preserves multi-tag filtering in localStore', async () => {
    const merged = mergeFilterTags(['自建标签', '雨天'], ['选中旧标签']);
    expect(merged[0]).toBe('自建标签');
    expect(merged).toContain('雨天');
    expect(merged).toContain('高机位');
    expect(merged).toContain('选中旧标签');
    expect(new Set(merged).size).toBe(merged.length);

    await localStore.createPlace({
      name: '高空机位 A',
      coordinate: { lng: 106.58, lat: 29.56, coordinateSystem: 'WGS84' },
      tags: ['夜景', '高机位'],
      status: 'want_to_go',
    });
    await localStore.createPlace({
      name: '雨天室内 B',
      coordinate: { lng: 106.59, lat: 29.57, coordinateSystem: 'WGS84' },
      tags: ['雨天', '室内'],
      status: 'visited',
    });

    const filters = await localStore.getPlaceFilters();
    expect(filters.tags).toEqual(expect.arrayContaining(['夜景', '高机位', '雨天', '室内']));

    // Multi-tag OR within tags + AND with status
    const orMatched = await localStore.listPlaces({ tag: ['夜景', '雨天'] });
    expect(orMatched.items.map((p) => p.name).sort()).toEqual(['雨天室内 B', '高空机位 A']);

    const andMatched = await localStore.listPlaces({ tag: ['夜景', '雨天'], status: ['visited'] });
    expect(andMatched.items.map((p) => p.name)).toEqual(['雨天室内 B']);
  });
});

/* ------------------------------------------------------------------------------------------------
 * 5. NEED-06: KML / GPX bidirectional import & export (offline, safe NetworkLink & invalid count)
 * ---------------------------------------------------------------------------------------------- */

describe('NEED-06 · KML / GPX import and export', () => {
  it('imports KML points, skips duplicates, ignores <NetworkLink> offline, and reports invalid points', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('KML import must stay 100% offline');
    });
    vi.stubGlobal('fetch', fetchSpy);

    // Pre-seed one place to trigger duplicate skipping
    await localStore.createPlace({
      name: '朝天门旧址',
      coordinate: { lng: 106.586, lat: 29.567, coordinateSystem: 'WGS84' },
    });

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <NetworkLink>
      <name>External Feed</name>
      <Link><href>https://evil.example.com/live.kml</href></Link>
    </NetworkLink>
    <Placemark>
      <name>朝天门旧址</name>
      <Point><coordinates>106.586,29.567,0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>鹅岭老水塔</name>
      <description>视野开阔</description>
      <Point><coordinates>106.537,29.552,0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>越界坏点</name>
      <Point><coordinates>999,999,0</coordinates></Point>
    </Placemark>
  </Document>
</kml>`;

    const summary = await importKmlOrGpxDocument(
      { text: kml, fileName: 'spots.kml' },
      (fc) => localStore.importGeoJson(fc),
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(summary.format).toBe('kml');
    expect(summary.totalPoints).toBe(2);
    expect(summary.created).toBe(1);
    expect(summary.skippedDuplicates).toBe(1);
    expect(summary.skippedNetworkLinks).toBe(1);
    expect(summary.skippedInvalidPoints).toBeGreaterThanOrEqual(1);
    expect(summary.message).toContain('共解析 2 个点位');
    expect(summary.message).toContain('跳过重名同位 1 个');
    expect(summary.message).toContain('已安全忽略 1 个 <NetworkLink>');
    expect(summary.message).toContain('越界或无效点');
  });

  it('imports GPX waypoints and exports KML / GPX round-trip blobs', async () => {
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Test">
  <wpt lat="29.5572" lon="106.5771">
    <name>长江索道北站</name>
    <desc>傍晚光线好 &amp; 机位开阔</desc>
    <link href="https://example.com/cablecar"><text>攻略</text></link>
  </wpt>
  <trk>
    <name>沿江轨迹</name>
    <trkseg>
      <trkpt lat="29.55" lon="106.57" />
      <trkpt lat="29.56" lon="106.58" />
    </trkseg>
  </trk>
</gpx>`;

    const imported = await importKmlOrGpxDocument(
      { text: gpx, fileName: 'trip.gpx' },
      (fc) => localStore.importGeoJson(fc),
    );
    expect(imported.format).toBe('gpx');
    expect(imported.totalPoints).toBe(1);
    expect(imported.created).toBe(1);

    const kmlOut = await buildPlacesGeoExportBlob('kml', () => localStore.exportGeoJson());
    expect(kmlOut.fileName).toBe('cocodot-places.kml');
    expect(kmlOut.count).toBe(1);
    const kmlText = await kmlOut.blob.text();
    const reparsedKml = parseGeoDocument(kmlText, { fileName: kmlOut.fileName });
    expect(reparsedKml.format).toBe('kml');
    expect(reparsedKml.features).toHaveLength(1);
    expect(reparsedKml.features[0].name).toBe('长江索道北站');

    const gpxOut = await buildPlacesGeoExportBlob('gpx', () => localStore.exportGeoJson());
    expect(gpxOut.fileName).toBe('cocodot-places.gpx');
    const gpxText = await gpxOut.blob.text();
    const reparsedGpx = parseGeoDocument(gpxText, { fileName: gpxOut.fileName });
    expect(reparsedGpx.format).toBe('gpx');
    expect(reparsedGpx.features).toHaveLength(1);
    expect(reparsedGpx.features[0].name).toBe('长江索道北站');
  });

  it('rejects GeoJSON files passed to the KML / GPX importer', async () => {
    await expect(
      importKmlOrGpxDocument(
        { text: '{"type":"FeatureCollection","features":[]}', fileName: 'places.geojson' },
        (fc) => localStore.importGeoJson(fc),
      ),
    ).rejects.toBeInstanceOf(GeoParseError);
  });
});

/* ------------------------------------------------------------------------------------------------
 * 6. NEW-08 & Distribution Flavor / Static Download Page
 * ---------------------------------------------------------------------------------------------- */

describe('NEW-08 · backup reminder, flavor label & static download URL', () => {
  it('triggers calm backup reminder when >= 3 places and unbacked or >= 14 days stale', () => {
    expect(evaluateBackupReminder({ placeCount: 2 }).shouldRemind).toBe(false);

    const first = evaluateBackupReminder({ placeCount: 4 });
    expect(first.shouldRemind).toBe(true);
    expect(first.reason).toBe('never_exported');
    expect(formatBackupReminderCopy(first).body).toContain('4 个地点');

    const exportedAt = new Date('2026-11-01T10:00:00.000Z');
    markBackupExportedNow(exportedAt);
    expect(
      evaluateBackupReminder({ placeCount: 4, now: new Date('2026-11-10T10:00:00.000Z') })
        .shouldRemind,
    ).toBe(false);

    const stale = evaluateBackupReminder({
      placeCount: 4,
      now: new Date('2026-11-16T10:00:00.000Z'),
    });
    expect(stale.shouldRemind).toBe(true);
    expect(stale.reason).toBe('stale');
    expect(formatBackupReminderCopy(stale).body).toContain('15 天');
  });

  it('maps Android distribution flavors and resolves same-origin static download URL', () => {
    expect(formatDistributionFlavorLabel('foss')).toBe('FOSS 纯净开源版');
    expect(formatDistributionFlavorLabel('gms')).toBe('GMS 便利版');
    expect(formatDistributionFlavorLabel('web')).toBe('Web');

    vi.stubGlobal('window', {
      location: { protocol: 'https:', origin: 'https://urbex.yoru-and-akari.dev' },
    });
    expect(resolveDownloadPageUrl()).toBe('https://urbex.yoru-and-akari.dev/download/');
  });
});
