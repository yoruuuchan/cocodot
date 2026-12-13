// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Trash2, X } from 'lucide-react';
import type { PlaceImage } from '../api/types';
import { formatByteSize } from '../utils/format';
import { GlassConfirmDialog } from './glass/GlassConfirmDialog';

interface ImageLightboxProps {
  placeName: string;
  images: PlaceImage[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
  onDelete: (imageId: string) => void | Promise<void>;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
}

export function ImageLightbox({
  placeName,
  images,
  index,
  onIndexChange,
  onClose,
  onDelete,
  registerBackHandler,
}: ImageLightboxProps) {
  const safeIndex = Math.max(0, Math.min(index, images.length - 1));
  const current = images[safeIndex];
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pendingDeleteId !== null) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && safeIndex > 0) onIndexChange(safeIndex - 1);
      if (e.key === 'ArrowRight' && safeIndex < images.length - 1) onIndexChange(safeIndex + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [safeIndex, images.length, onIndexChange, onClose, pendingDeleteId]);

  useEffect(() => {
    if (!registerBackHandler) return;
    registerBackHandler(() => {
      if (pendingDeleteId !== null) {
        if (!deleting) setPendingDeleteId(null);
        return true;
      }
      onClose();
      return true;
    });
    return () => registerBackHandler(null);
  }, [registerBackHandler, pendingDeleteId, deleting, onClose]);

  if (!current) return null;

  const handleConfirmDelete = async () => {
    if (!pendingDeleteId || deleting) return;
    setDeleting(true);
    try {
      await onDelete(pendingDeleteId);
    } finally {
      setDeleting(false);
      setPendingDeleteId(null);
    }
  };

  return (
    <>
      <div className="lightbox-backdrop" onClick={onClose} role="dialog" aria-modal="true">
        <div className="lightbox-topbar" onClick={(e) => e.stopPropagation()}>
          <div className="lightbox-meta">
            <span className="lightbox-title">{placeName}</span>
            <span className="lightbox-sub ya-mono">
              {safeIndex + 1} / {images.length} · {current.width}×{current.height} ·{' '}
              {formatByteSize(current.byteSize)}
              {safeIndex === 0 ? ' · 封面' : ''}
            </span>
          </div>
          <div className="lightbox-actions">
            <button
              type="button"
              className="lightbox-btn"
              onClick={() => setPendingDeleteId(current.id)}
              title="删除这张参考图"
              aria-label="删除这张参考图"
            >
              <Trash2 size={18} strokeWidth={1.85} />
            </button>
            <button type="button" className="lightbox-btn" onClick={onClose} aria-label="关闭预览">
              <X size={19} strokeWidth={1.9} />
            </button>
          </div>
        </div>

        <div className="lightbox-stage" onClick={(e) => e.stopPropagation()}>
          {safeIndex > 0 && (
            <button
              type="button"
              className="lightbox-nav prev"
              onClick={() => onIndexChange(safeIndex - 1)}
              aria-label="上一张"
            >
              <ChevronLeft size={22} strokeWidth={1.75} />
            </button>
          )}

          <img src={current.url} alt={`${placeName} 参考图 ${safeIndex + 1}`} className="lightbox-img" />

          {safeIndex < images.length - 1 && (
            <button
              type="button"
              className="lightbox-nav next"
              onClick={() => onIndexChange(safeIndex + 1)}
              aria-label="下一张"
            >
              <ChevronRight size={22} strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      <GlassConfirmDialog
        open={pendingDeleteId !== null}
        title="删除这张参考图？"
        description="删除后无法恢复，若删除封面图将自动由下一张参考图接替封面。"
        confirmLabel="确认删除"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setPendingDeleteId(null);
        }}
      />
    </>
  );
}
