// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  platform: vi.fn(() => 'android'),
  available: vi.fn(() => true),
  consume: vi.fn(),
  acknowledge: vi.fn(),
  addListener: vi.fn(),
  getUri: vi.fn(),
  convertFileSrc: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: native.platform,
    isPluginAvailable: native.available,
    convertFileSrc: native.convertFileSrc,
  },
  registerPlugin: () => ({
    consumePendingShare: native.consume,
    acknowledgeShare: native.acknowledge,
    addListener: native.addListener,
  }),
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: { getUri: native.getUri },
}));

const text = { id: 'link-1', kind: 'text', text: 'https://example.com/spot', receivedAt: 1000 } as const;
const image = {
  id: 'image-1',
  kind: 'image',
  imageMimeType: 'image/jpeg',
  imageFilename: 'share-123.jpg',
  imageSizeBytes: 8,
  receivedAt: 1001,
} as const;

let emit: (share: unknown) => void;
const remove = vi.fn(async () => {});

describe('native share inbox', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    native.platform.mockReturnValue('android');
    native.available.mockReturnValue(true);
    native.consume.mockResolvedValue({ share: null });
    native.acknowledge.mockResolvedValue(undefined);
    native.addListener.mockImplementation(async (_event, listener) => {
      emit = listener;
      return { remove };
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('pulls cold-start shares in queue order until empty', async () => {
    native.consume
      .mockResolvedValueOnce({ share: text })
      .mockResolvedValueOnce({ share: image });
    const { consumePendingNativeShare } = await import('../src/utils/shareInbox');

    expect(await consumePendingNativeShare()).toEqual(text);
    expect(await consumePendingNativeShare()).toEqual(image);
    expect(await consumePendingNativeShare()).toBeNull();
  });

  it('dispatches and acknowledges a hot share, and removes the listener on cleanup', async () => {
    const { subscribeNativeShare } = await import('../src/utils/shareInbox');
    const handler = vi.fn();
    const subscription = await subscribeNativeShare(handler);
    expect(native.addListener).toHaveBeenCalledWith('shareReceived', expect.any(Function));

    emit(image);
    expect(handler).toHaveBeenCalledExactlyOnceWith(image);
    expect(native.acknowledge).toHaveBeenCalledExactlyOnceWith({ id: image.id });
    await subscription.remove();
    expect(remove).toHaveBeenCalledOnce();
  });

  it('discards malformed, unsupported and oversized shares on both paths', async () => {
    const badShares = [
      { ...text, id: '' },
      { ...text, receivedAt: Infinity },
      { ...text, text: ' ' },
      { ...text, text: '界'.repeat(5500) },
      { ...text, text: 'x'.repeat(16 * 1024), subject: 'y' },
      { ...image, imageSizeBytes: 20 * 1024 * 1024 + 1 },
      { ...image, imageMimeType: 'image/svg+xml', imageFilename: 'share-1.svg' },
      { ...image, imageFilename: '../share-1.jpg' },
    ];
    const { consumePendingNativeShare, subscribeNativeShare } = await import('../src/utils/shareInbox');
    const handler = vi.fn();
    await subscribeNativeShare(handler);
    for (const share of badShares) {
      emit(share);
      native.consume.mockResolvedValueOnce({ share });
    }
    native.consume.mockResolvedValueOnce({ share: image });

    expect(handler).not.toHaveBeenCalled();
    expect(native.acknowledge).not.toHaveBeenCalled();
    expect(await consumePendingNativeShare()).toEqual(image);
    expect(await consumePendingNativeShare()).toBeNull();
  });

  it('deduplicates event/pull races in both orders while allowing re-shares with a new ID', async () => {
    const { consumePendingNativeShare, subscribeNativeShare } = await import('../src/utils/shareInbox');
    const handler = vi.fn();
    await subscribeNativeShare(handler);

    native.consume.mockResolvedValueOnce({ share: text });
    expect(await consumePendingNativeShare()).toEqual(text);
    emit(text);
    emit(image);
    emit(image);
    native.consume.mockResolvedValueOnce({ share: image });
    expect(await consumePendingNativeShare()).toBeNull();
    expect(handler).toHaveBeenCalledExactlyOnceWith(image);

    emit({ ...text, id: 'link-2' });
    expect(handler).toHaveBeenLastCalledWith({ ...text, id: 'link-2' });
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('reads original bytes by the validated cache filename', async () => {
    const { readNativeShareImage } = await import('../src/utils/shareInbox');
    const bytes = Uint8Array.of(255, 216, 255, 225, 69, 120, 105, 102);
    native.getUri.mockResolvedValue({ uri: 'file:///cache/incoming-share/share-123.jpg' });
    native.convertFileSrc.mockReturnValue('https://localhost/cached-image');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes)));

    const result = await readNativeShareImage(image);
    expect(native.getUri).toHaveBeenCalledWith({ directory: 'CACHE', path: 'incoming-share/share-123.jpg' });
    expect(result?.type).toBe('image/jpeg');
    expect(new Uint8Array(await result!.arrayBuffer())).toEqual(bytes);
  });

  it('does nothing on web or on an Android bridge without the inbox plugin', async () => {
    const { consumePendingNativeShare, readNativeShareImage, subscribeNativeShare } = await import('../src/utils/shareInbox');
    native.platform.mockReturnValue('web');
    const subscription = await subscribeNativeShare(vi.fn());
    await subscription.remove();
    expect(await consumePendingNativeShare()).toBeNull();
    expect(await readNativeShareImage(image)).toBeNull();

    native.platform.mockReturnValue('android');
    native.available.mockReturnValue(false);
    expect(await consumePendingNativeShare()).toBeNull();
    expect(native.consume).not.toHaveBeenCalled();
    expect(native.addListener).not.toHaveBeenCalled();
    expect(native.getUri).not.toHaveBeenCalled();
  });
});
