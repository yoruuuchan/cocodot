// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react';
import type { PluginListenerHandle } from '@capacitor/core';
import type { CoordinateInput, Wgs84 } from '../api/types';
import { parseCoordinateText, type ParsedCoordinateText } from '../local/coordInputParser';
import {
  EXIF_SCAN_LIMIT,
  parseExifMetadataFromBytes,
  type PhotoExif,
} from '../local/exifParser';
import { wgs84ToGcj02Display } from '../utils/format';
import {
  consumePendingNativeShare,
  readNativeShareImage,
  subscribeNativeShare,
  type IncomingSharePayload,
} from '../utils/shareInbox';

export const NO_GPS_PHOTO_NOTICE =
  '未在照片中读取到定位信息，已保留为参考图，请搜索或在地图上选点';

export const LINK_OR_SHARE_TEXT_RE = /https?:\/\/|xhslink|xiaohongshu|douyin|dianping|【|】/i;

const MAX_SEEN_SHARE_IDS = 256;

export interface IncomingTextShare {
  kind: 'text';
  id: string;
  receivedAt: number;
  rawText: string;
  subject?: string;
  parsedCoordinate: ParsedCoordinateText | null;
  containsLink: boolean;
  /** True when the UI should draw attention to the explicit "联网识别" button (never auto-fetch). */
  highlightOnlineParse: boolean;
}

export interface IncomingImageShare {
  kind: 'image';
  id: string;
  receivedAt: number;
  file: File;
  mimeType: string;
  exif: PhotoExif | null;
  coordinate: Wgs84 | null;
  hasGps: boolean;
  capturedDate: string | null;
  notice: string;
}

export type NormalizedIncomingShare = IncomingTextShare | IncomingImageShare;

export interface IncomingShareDraftPayload {
  name?: string;
  note?: string;
  coordinate?: CoordinateInput;
  amapDisplay?: { lng: number; lat: number };
  triggerReverseGeocode?: boolean;
  initialFiles?: File[];
  capturedDate?: string;
  photoNotice?: string;
  sourceRawText?: string;
  highlightOnlineParse?: boolean;
}

export interface IncomingShareDeps {
  subscribeNativeShare: (
    handler: (share: IncomingSharePayload) => void,
  ) => Promise<PluginListenerHandle>;
  consumePendingNativeShare: () => Promise<IncomingSharePayload | null>;
  readNativeShareImage: (payload: IncomingSharePayload) => Promise<Blob | null>;
  inspectPhotoExif: (blob: Blob) => Promise<PhotoExif | null>;
}

export interface UseIncomingShareOptions {
  enabled?: boolean;
  onShare: (share: NormalizedIncomingShare) => void;
  onError?: (error: Error) => void;
}

/**
 * Inspect original image bytes BEFORE any compression so GPS, DateTimeOriginal and camera model
 * are preserved even when Android media pickers strip GPS tags.
 */
export async function inspectPhotoExif(fileOrBlob: Blob): Promise<PhotoExif | null> {
  try {
    const slice = fileOrBlob.slice(0, EXIF_SCAN_LIMIT);
    const buffer = await slice.arrayBuffer();
    return parseExifMetadataFromBytes(new Uint8Array(buffer));
  } catch {
    return null;
  }
}

export function buildPhotoExifNotice(exif: PhotoExif | null): string {
  if (exif?.gps) {
    return exif.capturedAt
      ? `已从照片读取到拍摄定位（${exif.capturedAt}），并设为参考图封面`
      : '已从照片读取到拍摄定位，并设为参考图封面';
  }
  if (exif?.capturedAt) {
    return `${NO_GPS_PHOTO_NOTICE}（已带入拍摄日期 ${exif.capturedAt}）`;
  }
  return NO_GPS_PHOTO_NOTICE;
}

export function formatIncomingShareText(subject?: string, text?: string): string {
  const cleanSubject = subject?.trim() ?? '';
  const cleanText = text?.trim() ?? '';
  if (cleanSubject && cleanText) {
    return cleanText.includes(cleanSubject) ? cleanText : `${cleanSubject}\n${cleanText}`;
  }
  return cleanText || cleanSubject;
}

function blobToShareFile(blob: Blob, filename: string, mimeType: string, lastModified: number): File {
  if (typeof File !== 'undefined') {
    return new File([blob], filename, {
      type: mimeType || blob.type || 'image/jpeg',
      lastModified,
    });
  }
  return Object.assign(blob, { name: filename, lastModified }) as File;
}

/**
 * Resolve a raw Android ShareInbox payload into a normalized UI prefill.
 * Purely local: never performs any network request for pasted links or share text.
 */
export async function resolveIncomingSharePayload(
  payload: IncomingSharePayload,
  deps: Partial<IncomingShareDeps> = {},
): Promise<NormalizedIncomingShare | null> {
  if (payload.kind === 'text') {
    const rawText = formatIncomingShareText(payload.subject, payload.text);
    if (!rawText) return null;
    const parsedCoordinate = parseCoordinateText(rawText);
    const containsLink = LINK_OR_SHARE_TEXT_RE.test(rawText);
    return {
      kind: 'text',
      id: payload.id,
      receivedAt: payload.receivedAt,
      rawText,
      subject: payload.subject?.trim() || undefined,
      parsedCoordinate,
      containsLink,
      highlightOnlineParse: containsLink,
    };
  }

  const readImage = deps.readNativeShareImage ?? readNativeShareImage;
  const inspectExif = deps.inspectPhotoExif ?? inspectPhotoExif;
  const blob = await readImage(payload);
  if (!blob) return null;

  const file = blobToShareFile(
    blob,
    payload.imageFilename,
    payload.imageMimeType,
    payload.receivedAt,
  );
  const exif = await inspectExif(file);
  const coordinate = exif?.gps ?? null;

  return {
    kind: 'image',
    id: payload.id,
    receivedAt: payload.receivedAt,
    file,
    mimeType: file.type,
    exif,
    coordinate,
    hasGps: Boolean(coordinate),
    capturedDate: exif?.capturedAt ?? null,
    notice: buildPhotoExifNotice(exif),
  };
}

export function buildDraftPrefillFromIncomingShare(
  incoming: NormalizedIncomingShare,
): IncomingShareDraftPayload {
  if (incoming.kind === 'text') {
    const coord = incoming.parsedCoordinate
      ? {
          lng: incoming.parsedCoordinate.lng,
          lat: incoming.parsedCoordinate.lat,
          coordinateSystem: 'WGS84' as const,
        }
      : undefined;
    const display = coord ? wgs84ToGcj02Display(coord.lng, coord.lat) : null;
    return {
      sourceRawText: incoming.rawText,
      highlightOnlineParse: incoming.highlightOnlineParse,
      ...(coord && display
        ? {
            coordinate: coord,
            amapDisplay: { lng: display[0], lat: display[1] },
            triggerReverseGeocode: true,
          }
        : {}),
    };
  }

  const display = incoming.coordinate
    ? wgs84ToGcj02Display(incoming.coordinate.lng, incoming.coordinate.lat)
    : null;
  return {
    initialFiles: [incoming.file],
    capturedDate: incoming.capturedDate ?? undefined,
    photoNotice: incoming.notice,
    ...(incoming.coordinate && display
      ? {
          coordinate: incoming.coordinate,
          amapDisplay: { lng: display[0], lat: display[1] },
          triggerReverseGeocode: true,
        }
      : {}),
  };
}

/**
 * Subscribe to hot-launch native share events FIRST, then drain cold-start queued shares.
 * Returns a cleanup callback that removes the listener and suppresses in-flight deliveries.
 */
export function startIncomingShareIntake(
  options: Pick<UseIncomingShareOptions, 'onShare' | 'onError'>,
  deps: Partial<IncomingShareDeps> = {},
): () => void {
  const subscribe = deps.subscribeNativeShare ?? subscribeNativeShare;
  const consumePending = deps.consumePendingNativeShare ?? consumePendingNativeShare;

  let cancelled = false;
  let listenerHandle: PluginListenerHandle | null = null;
  const seenIds = new Set<string>();
  let queue: Promise<void> = Promise.resolve();

  const rememberId = (id: string): boolean => {
    if (seenIds.has(id)) return false;
    seenIds.add(id);
    if (seenIds.size > MAX_SEEN_SHARE_IDS) {
      const oldest = seenIds.values().next().value;
      if (oldest !== undefined) seenIds.delete(oldest);
    }
    return true;
  };

  const enqueuePayload = (raw: IncomingSharePayload): Promise<void> => {
    if (cancelled || !rememberId(raw.id)) return queue;
    const task = queue.then(async () => {
      if (cancelled) return;
      try {
        const normalized = await resolveIncomingSharePayload(raw, deps);
        if (cancelled || !normalized) return;
        options.onShare(normalized);
      } catch (err) {
        if (cancelled) return;
        const error = err instanceof Error ? err : new Error('读取分享内容失败');
        options.onError?.(error);
      }
    });
    queue = task.catch(() => {});
    return task;
  };

  void (async () => {
    try {
      // W1-A ordering requirement: register hot-launch listener BEFORE draining cold-start queue.
      const handle = await subscribe((share) => {
        void enqueuePayload(share);
      });
      if (cancelled) {
        await handle.remove().catch(() => {});
        return;
      }
      listenerHandle = handle;

      while (!cancelled) {
        const pending = await consumePending();
        if (!pending || cancelled) break;
        await enqueuePayload(pending);
      }
    } catch (err) {
      if (!cancelled) {
        const error = err instanceof Error ? err : new Error('初始化分享接收失败');
        options.onError?.(error);
      }
    }
  })();

  return () => {
    cancelled = true;
    const handle = listenerHandle;
    listenerHandle = null;
    if (handle) {
      void handle.remove().catch(() => {});
    }
  };
}

/**
 * React hook for consuming Android ACTION_SEND shares (text/link/image) in App.tsx.
 * Strictly non-silent: shared URLs are prefilled into the input with "联网识别" highlighted,
 * never automatically sent to the backend.
 */
export function useIncomingShare({
  enabled = true,
  onShare,
  onError,
}: UseIncomingShareOptions): void {
  const onShareRef = useRef(onShare);
  const onErrorRef = useRef(onError);
  onShareRef.current = onShare;
  onErrorRef.current = onError;

  useEffect(() => {
    if (!enabled) return;
    return startIncomingShareIntake({
      onShare: (share) => onShareRef.current(share),
      onError: (err) => onErrorRef.current?.(err),
    });
  }, [enabled]);
}
