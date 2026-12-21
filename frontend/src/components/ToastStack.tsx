// SPDX-License-Identifier: AGPL-3.0-only
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import { AlertCircle, CheckCircle2, Info, RotateCcw, X } from 'lucide-react';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import '../styles/v14-apple-sheets.css';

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

function ToastSemanticIcon({ tone }: { tone: ToastMessage['tone'] }) {
  if (tone === 'ok') {
    return (
      <CheckCircle2
        size={17}
        strokeWidth={2.2}
        className="v14-toast-icon is-ok"
        aria-hidden="true"
      />
    );
  }
  if (tone === 'error') {
    return (
      <AlertCircle
        size={17}
        strokeWidth={2.2}
        className="v14-toast-icon is-error"
        aria-hidden="true"
      />
    );
  }
  return (
    <Info
      size={17}
      strokeWidth={2.2}
      className="v14-toast-icon is-info"
      aria-hidden="true"
    />
  );
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  const reduceMotion = useReducedMotion();

  const handleDragEnd = (id: string, info: PanInfo) => {
    if (info.offset.y < -28 || info.velocity.y < -280) {
      glassHaptics.selection();
      onDismiss(id);
    }
  };

  return (
    <div className="toast-stack v14-toast-stack" role="status" aria-live="polite">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => {
          const hasAction = Boolean(toast.actionLabel && toast.onAction);
          return (
            <motion.div
              key={toast.id}
              layout={!reduceMotion}
              drag="y"
              dragConstraints={{ top: -96, bottom: 10 }}
              dragElastic={reduceMotion ? 0 : { top: 0.35, bottom: 0.14 }}
              dragSnapToOrigin
              onDragEnd={(_, info) => handleDragEnd(toast.id, info)}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -28, scale: 0.88 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -24, scale: 0.9 }}
              transition={reduceMotion ? { duration: 0.08 } : GLASS_SPRING}
              data-glass-tier="veil"
              data-toast-tone={toast.tone}
              className={`toast-item ya-glass-strong v14-toast-pill${hasAction ? ' has-action' : ''}`}
            >
              <ToastSemanticIcon tone={toast.tone} />
              <span className="toast-text">{toast.text}</span>
              {hasAction && (
                <>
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
                  <button
                    type="button"
                    className="toast-close"
                    onClick={() => onDismiss(toast.id)}
                    aria-label="关闭通知"
                  >
                    <X size={13} strokeWidth={2} />
                  </button>
                </>
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
