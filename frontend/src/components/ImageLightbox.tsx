// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionStyle,
} from 'motion/react';
import { ChevronLeft, ChevronRight, Trash2, X } from 'lucide-react';
import type { PlaceImage } from '../api/types';
import { formatByteSize } from '../utils/format';
import { glassHaptics } from '../utils/glassHaptics';
import { applyRubberBand, GLASS_SPRING } from '../utils/glassOptics';
import { GlassConfirmDialog } from './glass/GlassConfirmDialog';
import { shouldDismissSheet } from './mobile/useDismissibleSheet';
import '../styles/v14-apple-sheets.css';

interface ImageLightboxProps {
  placeName: string;
  images: PlaceImage[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
  onDelete: (imageId: string) => void | Promise<void>;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
}

const SWIPE_THRESHOLD_PX = 64;
const SWIPE_VELOCITY_PX_MS = 0.35;
const DOUBLE_TAP_WINDOW_MS = 260;
const DRAG_SLOP_PX = 7;

interface GestureState {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  velocityX: number;
  velocityY: number;
  originPanX: number;
  originPanY: number;
  mode: 'pending' | 'swipe' | 'dismiss' | 'pan';
  moved: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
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
  const [chromeVisible, setChromeVisible] = useState(true);
  const [zoomed, setZoomed] = useState(false);

  const reduceMotion = Boolean(useReducedMotion());
  const stageRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<GestureState | null>(null);
  const lastTapAtRef = useRef(0);
  const singleTapTimerRef = useRef<number | null>(null);

  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const scaleMv = useMotionValue(1);
  const bgAlpha = useTransform(dragY, (val) => {
    if (val <= 0) return 0.96;
    return clamp(0.96 * (1 - val / 340), 0.14, 0.96);
  });

  const resetTransform = useCallback(
    (instant = false) => {
      if (instant || reduceMotion) {
        dragX.jump(0);
        dragY.jump(0);
        scaleMv.jump(1);
      } else {
        animate(dragX, 0, GLASS_SPRING);
        animate(dragY, 0, GLASS_SPRING);
        animate(scaleMv, 1, GLASS_SPRING);
      }
      setZoomed(false);
    },
    [dragX, dragY, reduceMotion, scaleMv],
  );

  useEffect(() => {
    resetTransform(true);
  }, [safeIndex, resetTransform]);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(singleTapTimerRef.current);
      }
    };
  }, []);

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

  const toggleZoom = () => {
    glassHaptics.selection();
    if (zoomed) {
      resetTransform(false);
    } else {
      setZoomed(true);
      if (reduceMotion) {
        dragX.jump(0);
        dragY.jump(0);
        scaleMv.jump(2);
      } else {
        animate(dragX, 0, GLASS_SPRING);
        animate(dragY, 0, GLASS_SPRING);
        animate(scaleMv, 2, GLASS_SPRING);
      }
    }
  };

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0 || pendingDeleteId !== null) return;
    if (event.target instanceof Element && event.target.closest('button')) return;

    dragX.stop();
    dragY.stop();
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      lastTime: performance.now(),
      velocityX: 0,
      velocityY: 0,
      originPanX: dragX.get(),
      originPanY: dragY.get(),
      mode: zoomed ? 'pan' : 'pending',
      moved: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events without capture support.
    }
  };

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    const now = performance.now();
    const dt = Math.max(1, now - gesture.lastTime);
    if (dt < 120) {
      gesture.velocityX = gesture.velocityX * 0.45 + ((event.clientX - gesture.lastX) / dt) * 0.55;
      gesture.velocityY = gesture.velocityY * 0.45 + ((event.clientY - gesture.lastY) / dt) * 0.55;
    }
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
    gesture.lastTime = now;

    if (!gesture.moved && Math.hypot(dx, dy) <= DRAG_SLOP_PX) return;
    gesture.moved = true;

    if (gesture.mode === 'pending') {
      if (Math.abs(dx) >= Math.abs(dy)) {
        gesture.mode = 'swipe';
      } else if (dy > 0) {
        gesture.mode = 'dismiss';
      } else {
        gesture.mode = 'swipe';
      }
    }

    if (gesture.mode === 'pan') {
      const rect = stageRef.current?.getBoundingClientRect();
      const maxPanX = rect ? rect.width * 0.48 : 220;
      const maxPanY = rect ? rect.height * 0.48 : 240;
      dragX.set(clamp(gesture.originPanX + dx, -maxPanX, maxPanX));
      dragY.set(clamp(gesture.originPanY + dy, -maxPanY, maxPanY));
      return;
    }

    if (gesture.mode === 'swipe') {
      const atStartEdge = safeIndex === 0 && dx > 0;
      const atEndEdge = safeIndex === images.length - 1 && dx < 0;
      const nextX =
        atStartEdge || atEndEdge
          ? reduceMotion
            ? 0
            : applyRubberBand(dx, 72)
          : dx;
      dragX.set(nextX);
      return;
    }

    if (gesture.mode === 'dismiss') {
      const nextY = dy >= 0 ? dy : reduceMotion ? 0 : applyRubberBand(dy, 24);
      dragY.set(nextY);
    }
  };

  const finishStageGesture = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;

    if (!gesture.moved) {
      if (cancelled) return;
      const now = performance.now();
      if (now - lastTapAtRef.current <= DOUBLE_TAP_WINDOW_MS) {
        lastTapAtRef.current = 0;
        if (singleTapTimerRef.current !== null) {
          window.clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        toggleZoom();
      } else {
        lastTapAtRef.current = now;
        if (singleTapTimerRef.current !== null) {
          window.clearTimeout(singleTapTimerRef.current);
        }
        singleTapTimerRef.current = window.setTimeout(() => {
          singleTapTimerRef.current = null;
          setChromeVisible((prev) => !prev);
        }, DOUBLE_TAP_WINDOW_MS);
      }
      return;
    }

    const recentVelocity = !cancelled && performance.now() - gesture.lastTime < 100;
    const vx = recentVelocity ? gesture.velocityX : 0;
    const vy = recentVelocity ? gesture.velocityY : 0;

    if (gesture.mode === 'dismiss') {
      if (!cancelled && shouldDismissSheet(dragY.get(), vy)) {
        glassHaptics.snap();
        onClose();
        return;
      }
      if (reduceMotion) dragY.jump(0);
      else animate(dragY, 0, GLASS_SPRING);
      return;
    }

    if (gesture.mode === 'swipe') {
      const dx = dragX.get();
      if (!cancelled && (dx < -SWIPE_THRESHOLD_PX || vx < -SWIPE_VELOCITY_PX_MS) && safeIndex < images.length - 1) {
        glassHaptics.selection();
        onIndexChange(safeIndex + 1);
        dragX.jump(0);
        return;
      }
      if (!cancelled && (dx > SWIPE_THRESHOLD_PX || vx > SWIPE_VELOCITY_PX_MS) && safeIndex > 0) {
        glassHaptics.selection();
        onIndexChange(safeIndex - 1);
        dragX.jump(0);
        return;
      }
      if (reduceMotion) dragX.jump(0);
      else animate(dragX, 0, GLASS_SPRING);
    }
  };

  const backdropStyle = {
    '--v14-lb-bg-alpha': bgAlpha,
  } as CSSProperties & MotionStyle;

  return (
    <>
      <motion.div
        className="lightbox-backdrop v14-lightbox"
        style={backdropStyle}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduceMotion ? 0.01 : 0.18 }}
        role="dialog"
        aria-modal="true"
        aria-label={`${placeName} 参考图预览`}
      >
        <div
          className={`lightbox-topbar v14-lb-topbar${chromeVisible ? '' : ' is-hidden'}`}
          onClick={(e) => e.stopPropagation()}
        >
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
              className="lightbox-btn v14-lb-glass-btn"
              onClick={() => setPendingDeleteId(current.id)}
              title="删除这张参考图"
              aria-label="删除这张参考图"
            >
              <Trash2 size={18} strokeWidth={1.85} />
            </button>
            <button
              type="button"
              className="lightbox-btn v14-lb-glass-btn"
              onClick={onClose}
              aria-label="关闭预览"
            >
              <X size={19} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div
          ref={stageRef}
          className="lightbox-stage v14-lb-stage"
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={(e) => finishStageGesture(e, false)}
          onPointerCancel={(e) => finishStageGesture(e, true)}
        >
          {safeIndex > 0 && chromeVisible && !zoomed && (
            <button
              type="button"
              className="lightbox-nav prev v14-lb-glass-btn"
              onClick={() => {
                glassHaptics.selection();
                onIndexChange(safeIndex - 1);
              }}
              aria-label="上一张"
            >
              <ChevronLeft size={22} strokeWidth={1.9} />
            </button>
          )}

          <motion.div
            className="v14-lb-canvas"
            style={{ x: dragX, y: dragY, scale: scaleMv }}
          >
            <img
              src={current.url}
              alt={`${placeName} 参考图 ${safeIndex + 1}`}
              className="lightbox-img"
              draggable={false}
            />
          </motion.div>

          {safeIndex < images.length - 1 && chromeVisible && !zoomed && (
            <button
              type="button"
              className="lightbox-nav next v14-lb-glass-btn"
              onClick={() => {
                glassHaptics.selection();
                onIndexChange(safeIndex + 1);
              }}
              aria-label="下一张"
            >
              <ChevronRight size={22} strokeWidth={1.9} />
            </button>
          )}
        </div>

        {images.length > 1 && (
          <div
            className={`v14-lb-dots${chromeVisible ? '' : ' is-hidden'}`}
            role="tablist"
            aria-label="图片页码"
          >
            {images.map((img, i) => (
              <button
                key={img.id}
                type="button"
                role="tab"
                aria-selected={i === safeIndex}
                aria-label={`第 ${i + 1} 张`}
                className={`v14-lb-dot${i === safeIndex ? ' is-active' : ''}`}
                onClick={() => {
                  glassHaptics.selection();
                  onIndexChange(i);
                }}
              />
            ))}
          </div>
        )}
      </motion.div>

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
