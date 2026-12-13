// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useLayoutEffect, useRef } from 'react';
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

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

/**
 * E0 Probe E (CD-23) fix:
 * Chrome/Android WebView prunes a second simultaneous `aria-modal="true"` root (such as a
 * body-portaled confirmation alertdialog opened over a modal sheet like LibraryPanel) from
 * both the AX tree and `uiautomator dump`. Ensure at most one active `aria-modal="true"` root
 * exists at a time, mark background body siblings `inert` + `aria-hidden="true"`, and restore
 * all attributes and focus cleanly when the dialog closes.
 */
function isolateDialogFromBackground(scrimEl: HTMLElement | null): () => void {
  if (typeof document === 'undefined') return () => {};

  const suppressedModals: Array<{ el: Element; prevValue: string }> = [];
  document.querySelectorAll('[aria-modal="true"]').forEach((el) => {
    if (scrimEl && scrimEl.contains(el)) return;
    const prevValue = el.getAttribute('aria-modal');
    if (prevValue !== null) {
      suppressedModals.push({ el, prevValue });
      el.removeAttribute('aria-modal');
    }
  });

  const suppressedSiblings: Array<{
    el: HTMLElement;
    prevAriaHidden: string | null;
    prevInert: boolean;
  }> = [];
  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child === scrimEl) continue;
    if (scrimEl && child.contains(scrimEl)) continue;
    const tag = child.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'NOSCRIPT') continue;
    const prevAriaHidden = child.getAttribute('aria-hidden');
    const prevInert = Boolean(child.inert);
    suppressedSiblings.push({ el: child, prevAriaHidden, prevInert });
    child.setAttribute('aria-hidden', 'true');
    child.inert = true;
  }

  return () => {
    for (const { el, prevAriaHidden, prevInert } of suppressedSiblings) {
      if (!el.isConnected) continue;
      if (prevAriaHidden === null) el.removeAttribute('aria-hidden');
      else el.setAttribute('aria-hidden', prevAriaHidden);
      el.inert = prevInert;
    }
    for (const { el, prevValue } of suppressedModals) {
      if (!el.isConnected) continue;
      el.setAttribute('aria-modal', prevValue);
    }
  };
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
  const titleId = useId();
  const descId = useId();
  const scrimRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  // Enforce single aria-modal root, inert background, initial focus, and focus restoration.
  useLayoutEffect(() => {
    if (!open || typeof document === 'undefined') return;

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const activeScrim = scrimRef.current;
    const activeDialog = dialogRef.current;
    const restoreBackground = isolateDialogFromBackground(activeScrim);

    const focusInitial = () => {
      const preferred =
        tone === 'danger' ? cancelBtnRef.current : confirmBtnRef.current ?? cancelBtnRef.current;
      const target =
        preferred && !preferred.disabled
          ? preferred
          : getFocusableElements(dialogRef.current)[0] ?? dialogRef.current;
      target?.focus({ preventScroll: true });
    };
    focusInitial();
    const rafId = window.requestAnimationFrame(() => {
      if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
        focusInitial();
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      // Remove modal status from the exiting portal copy before restoring background modals.
      if (activeDialog?.isConnected) activeDialog.removeAttribute('aria-modal');
      if (activeScrim?.isConnected) activeScrim.setAttribute('aria-hidden', 'true');
      // Restore background inert/aria-hidden/aria-modal BEFORE returning focus.
      restoreBackground();
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open, tone]);

  // Keyboard handling: Escape to dismiss + strict Tab / Shift+Tab focus trap.
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!busyRef.current) {
          event.preventDefault();
          onCancelRef.current();
        }
        return;
      }
      if (event.key !== 'Tab') return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = getFocusableElements(dialog);
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (event.shiftKey) {
        if (!active || active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!active || active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (event.target instanceof Node && dialog.contains(event.target)) return;
      const next = getFocusableElements(dialog)[0] ?? dialog;
      next.focus({ preventScroll: true });
    };

    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
    };
  }, [open]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={scrimRef}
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
            ref={dialogRef}
            className="am-glass-dialog"
            data-glass-host=""
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descId : undefined}
            tabIndex={-1}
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
              <h3 id={titleId} className="am-glass-dialog-title">
                {title}
              </h3>
              {description && (
                <p id={descId} className="am-glass-dialog-desc">
                  {description}
                </p>
              )}
            </div>
            <div className="am-glass-dialog-actions">
              <button
                ref={cancelBtnRef}
                type="button"
                className="am-glass-dialog-btn cancel"
                disabled={busy}
                onClick={onCancel}
              >
                {cancelLabel}
              </button>
              <button
                ref={confirmBtnRef}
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
