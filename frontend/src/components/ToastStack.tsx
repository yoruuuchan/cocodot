// SPDX-License-Identifier: AGPL-3.0-only
import { AnimatePresence, motion } from 'motion/react';
import { RotateCcw, X } from 'lucide-react';
import { GLASS_SPRING } from '../utils/glassOptics';

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'ok' | 'info' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            initial={{ opacity: 0, y: 18, scale: 0.86 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.88 }}
            transition={GLASS_SPRING}
            data-glass-tier="veil"
            className="toast-item ya-glass-strong"
          >
            <span
              className={`ya-dot ${
                toast.tone === 'error' ? 'error' : toast.tone === 'ok' ? 'success' : 'primary'
              }`}
            />
            <span className="toast-text">{toast.text}</span>
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  toast.onAction?.();
                  onDismiss(toast.id);
                }}
              >
                <RotateCcw size={13} strokeWidth={2} />
                <span>{toast.actionLabel}</span>
              </button>
            )}
            <button
              type="button"
              className="toast-close"
              onClick={() => onDismiss(toast.id)}
              aria-label="关闭通知"
            >
              <X size={13} strokeWidth={2} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
