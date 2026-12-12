import { isNativeApp } from '../local/amapKeys';

export interface GallerySaveResult {
  uri: string;
  savedToGallery: boolean;
}

/**
 * Cross-worker interface contract owned by W2-A (real Android MediaStore / Share /
 * Clipboard / Settings implementations) and consumed by W2-B & W2-C.
 * Do NOT change exported function signatures in Wave 2 without coordinator sign-off.
 */
export function canNativeShareFiles(): boolean {
  if (isNativeApp()) return true;
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  );
}

export async function saveImageToGallery(
  blob: Blob,
  filename: string,
): Promise<GallerySaveResult> {
  if (isNativeApp()) {
    throw new Error('原生相册保存插件尚未接入（待 W2-A 实现）');
  }
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    return { uri: filename, savedToGallery: false };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function shareImageFile(
  blob: Blob,
  filename: string,
  title?: string,
): Promise<void> {
  if (isNativeApp()) {
    throw new Error('原生系统分享尚未接入（待 W2-A 实现）');
  }
  const file = new File([blob], filename, { type: blob.type || 'image/png' });
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    (!navigator.canShare || navigator.canShare({ files: [file] }))
  ) {
    await navigator.share({ title, files: [file] });
    return;
  }
  throw new Error('当前浏览器不支持文件分享');
}

export async function readClipboardText(): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    return navigator.clipboard.readText();
  }
  return null;
}

export async function writeClipboardText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
}

export async function openAppSettings(): Promise<boolean> {
  return false;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
