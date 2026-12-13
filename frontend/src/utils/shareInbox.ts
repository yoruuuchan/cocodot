// SPDX-License-Identifier: AGPL-3.0-only
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';

const PLUGIN = 'ShareInbox';
const MAX_TEXT_BYTES = 16 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_DELIVERED_IDS = 256;
const SAFE_ID = /^[a-zA-Z0-9_-]{1,100}$/;
const IMAGE_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/avif': '.avif',
} as const;

type ImageMime = keyof typeof IMAGE_EXTENSIONS;

export type IncomingSharePayload = { id: string; receivedAt: number } & (
  | { kind: 'text'; text?: string; subject?: string }
  | { kind: 'image'; imageMimeType: ImageMime; imageFilename: string; imageSizeBytes: number }
);

interface ShareInboxPlugin {
  consumePendingShare(): Promise<{ share: unknown }>;
  acknowledgeShare(options: { id: string }): Promise<void>;
  addListener(event: 'shareReceived', handler: (share: unknown) => void): Promise<PluginListenerHandle>;
}

const inbox = registerPlugin<ShareInboxPlugin>(PLUGIN);
const deliveredIds = new Set<string>();
const encoder = new TextEncoder();

function isAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable(PLUGIN);
}

function isImageMime(value: unknown): value is ImageMime {
  return typeof value === 'string' && Object.hasOwn(IMAGE_EXTENSIONS, value);
}

function parsePayload(raw: unknown): IncomingSharePayload | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const { id, kind, receivedAt } = value;
  if (typeof id !== 'string' || !SAFE_ID.test(id)) return null;
  if (typeof receivedAt !== 'number' || !Number.isSafeInteger(receivedAt) || receivedAt <= 0) return null;

  if (kind === 'text') {
    const { text, subject } = value;
    if (text !== undefined && typeof text !== 'string') return null;
    if (subject !== undefined && typeof subject !== 'string') return null;
    if (!text?.trim() && !subject?.trim()) return null;
    if ((text?.length ?? 0) + (subject?.length ?? 0) > MAX_TEXT_BYTES) return null;
    if (encoder.encode(text).length + encoder.encode(subject).length > MAX_TEXT_BYTES) return null;
    return { id, kind, receivedAt, text, subject };
  }

  if (kind === 'image') {
    const { imageFilename, imageMimeType, imageSizeBytes } = value;
    if (!isImageMime(imageMimeType) || typeof imageFilename !== 'string') return null;
    const extension = IMAGE_EXTENSIONS[imageMimeType];
    if (!imageFilename.endsWith(extension) || !SAFE_ID.test(imageFilename.slice(0, -extension.length))) return null;
    if (
      typeof imageSizeBytes !== 'number' || !Number.isSafeInteger(imageSizeBytes)
      || imageSizeBytes <= 0 || imageSizeBytes > MAX_IMAGE_BYTES
    ) return null;
    return { id, kind, receivedAt, imageFilename, imageMimeType, imageSizeBytes };
  }

  return null;
}

function takeOnce(raw: unknown): IncomingSharePayload | null {
  const share = parsePayload(raw);
  if (!share || deliveredIds.has(share.id)) return null;
  deliveredIds.add(share.id);
  if (deliveredIds.size > MAX_DELIVERED_IDS) {
    const oldest = deliveredIds.values().next().value;
    if (oldest !== undefined) deliveredIds.delete(oldest);
  }
  return share;
}

/** Pull the next unread share. Call until null to drain shares queued before JS was ready. */
export async function consumePendingNativeShare(): Promise<IncomingSharePayload | null> {
  if (!isAvailable()) return null;
  for (;;) {
    const { share } = await inbox.consumePendingShare();
    if (share == null) return null;
    const received = takeOnce(share);
    if (received) return received;
  }
}

/** Subscribe first, then drain with consumePendingNativeShare. Both paths deliver each ID once. */
export async function subscribeNativeShare(
  handler: (share: IncomingSharePayload) => void,
): Promise<PluginListenerHandle> {
  if (!isAvailable()) return { remove: async () => {} };
  return inbox.addListener('shareReceived', (raw) => {
    const share = takeOnce(raw);
    if (!share) return;
    try {
      handler(share);
    } finally {
      void inbox.acknowledgeShare({ id: share.id }).catch(() => {});
    }
  });
}

/** Read the original image from app cache, including its EXIF, through Capacitor's local file proxy. */
export async function readNativeShareImage(payload: IncomingSharePayload): Promise<Blob | null> {
  if (!isAvailable()) return null;
  const share = parsePayload(payload);
  if (share?.kind !== 'image') return null;
  const { uri } = await Filesystem.getUri({
    directory: Directory.Cache,
    path: `incoming-share/${share.imageFilename}`,
  });
  const response = await fetch(Capacitor.convertFileSrc(uri), { cache: 'no-store' });
  if (!response.ok) throw new Error('分享的图片已失效，请重新分享');
  const blob = await response.blob();
  if (blob.size !== share.imageSizeBytes) throw new Error('分享的图片读取不完整，请重新分享');
  return blob.type === share.imageMimeType ? blob : blob.slice(0, blob.size, share.imageMimeType);
}
