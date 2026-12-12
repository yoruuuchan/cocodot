import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { LiquidGlassLayer } from './LiquidGlassLayer';

export interface GlassConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function GlassConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: GlassConfirmDialogProps) {
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="am-glass-dialog-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={() => {
            if (!busy) onCancel();
          }}
        >
          <motion.div
            className="am-glass-dialog"
            data-glass-host=""
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="am-glass-dialog-title"
            aria-describedby={description ? 'am-glass-dialog-desc' : undefined}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.92, y: 6, transition: { duration: 0.14 } }
            }
            transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
            onClick={(event) => event.stopPropagation()}
          >
            <LiquidGlassLayer tier="veil" />
            <div className="am-glass-dialog-body">
              <h3 id="am-glass-dialog-title" className="am-glass-dialog-title">
                {title}
              </h3>
              {description && (
                <p id="am-glass-dialog-desc" className="am-glass-dialog-desc">
                  {description}
                </p>
              )}
            </div>
            <div className="am-glass-dialog-actions">
              <button
                type="button"
                className="am-glass-dialog-btn cancel"
                disabled={busy}
                onClick={onCancel}
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                className={`am-glass-dialog-btn ${tone}`}
                disabled={busy}
                onClick={() => void onConfirm()}
              >
                {busy ? (
                  <>
                    <span className="ya-breathe" />
                    <span>处理中…</span>
                  </>
                ) : (
                  confirmLabel
                )}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
