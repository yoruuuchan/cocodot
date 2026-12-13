// SPDX-License-Identifier: AGPL-3.0-only
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { PlaceSummary } from '../api/types';
import { isNativeApp } from '../local/amapKeys';
import {
  canNativeShareFiles as bridgeCanShareFiles,
  saveImageToGallery,
  shareImageFile as bridgeShareImageFile,
  writeClipboardText,
} from './nativeBridge';
import { amapMarkerUrl } from './routeExport';

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('文件编码失败'));
    reader.readAsDataURL(blob);
  });
}

export async function shareOrDownloadBlob(
  blob: Blob,
  fileName: string,
  title: string,
): Promise<string | null> {
  if (isNativeApp()) {
    try {
      const base64 = await blobToBase64(blob);
      const safeName = fileName.replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_');
      const written = await Filesystem.writeFile({
        path: `share/${safeName}`,
        data: base64,
        directory: Directory.Cache,
        recursive: true,
      });
      await Share.share({
        title,
        files: [written.uri],
        dialogTitle: title,
      });
      return '已打开系统分享与保存';
    } catch (err) {
      if (err instanceof Error && /cancel|abort|dismiss/i.test(err.message)) {
        return null;
      }
    }
  }
  downloadBlob(blob, fileName);
  return '已开始下载文件';
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function copyTextToClipboard(content: string): Promise<boolean> {
  try {
    if (await writeClipboardText(content)) return true;
  } catch {
    // Fall through to the legacy textarea copy fallback.
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = content;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    textarea.remove();
  }
  return copied;
}

export function canNativeShareText(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

export function canNativeShareFiles(mimeType: 'image/png' | 'image/jpeg' = 'image/png'): boolean {
  if (!bridgeCanShareFiles()) return false;
  if (isNativeApp()) return true;
  try {
    const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png';
    const probe = new File([new Uint8Array(1)], `route.${ext}`, { type: mimeType });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export async function shareTextNative(
  title: string,
  content: string,
  fileName: string,
): Promise<string | null> {
  if (isNativeApp()) {
    try {
      await Share.share({ title, text: content, dialogTitle: title });
      return '已打开系统分享';
    } catch (err) {
      if (err instanceof Error && /cancel|abort|dismiss/i.test(err.message)) return null;
    }
  }
  if (canNativeShareText()) {
    try {
      await navigator.share({ title, text: content });
      return '已打开系统分享';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
    }
  }
  const copied = await copyTextToClipboard(content);
  if (copied) return '已复制到剪贴板';
  downloadBlob(new Blob([content], { type: 'text/plain;charset=utf-8' }), fileName);
  return '已保存为文本文件';
}

export async function saveImageFile(
  blob: Blob,
  fileName: string,
): Promise<{ message: string; tone: 'ok' | 'info' }> {
  if (isNativeApp()) {
    const result = await saveImageToGallery(blob, fileName);
    if (!result.savedToGallery || !result.uri.trim()) {
      throw new Error('相册未确认写入图片');
    }
    return { message: '已保存至相册', tone: 'ok' };
  }

  downloadBlob(blob, fileName);
  return { message: '已开始下载图片', tone: 'info' };
}

export async function shareImageFile(
  blob: Blob,
  fileName: string,
  title: string,
): Promise<string | null> {
  try {
    await bridgeShareImageFile(blob, fileName, title);
    return '已打开系统分享';
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || /cancel|dismiss/i.test(error.message))) {
      return null;
    }
    throw error;
  }
}

export function sharePlace(place: PlaceSummary): Promise<string | null> {
  return shareTextNative(
    place.name,
    [place.name, place.address, amapMarkerUrl(place.name, place.amapCoordinate)]
      .filter(Boolean)
      .join('\n'),
    '地点分享.txt',
  );
}
