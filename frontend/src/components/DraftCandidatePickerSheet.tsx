// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useLayoutEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, MapPin } from 'lucide-react';
import type { McpPoiCandidate } from '../local/amapMcp';
import type { DraftLocation } from '../local/draftReview';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import { useIsMobileViewport } from './mobile/useDismissibleSheet';
import '../styles/v14-apple-sheets.css';
import '../styles/draft-inbox.css';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

function isolatePickerFromBackground(scrimEl: HTMLElement | null): () => void {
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

/**
 * Formats a candidate's administrative area and street address into a concise,
 * deduplicated subtitle (falling back to coordinates when no address exists).
 */
export function formatCandidateAddress(location: DraftLocation): string {
  const city = location.city?.trim() ?? '';
  const district = location.district?.trim() ?? '';
  const address = location.address?.trim() ?? '';

  const parts: string[] = [];
  if (city && (!address || !address.startsWith(city))) {
    parts.push(city);
  }
  if (
    district &&
    district !== city &&
    (!address || (!address.startsWith(district) && !address.startsWith(`${city}${district}`)))
  ) {
    parts.push(district);
  }
  if (address) {
    parts.push(address);
  }
  if (parts.length > 0) {
    return parts.join(' · ');
  }
  return `${location.coordinate.lng.toFixed(5)}, ${location.coordinate.lat.toFixed(5)}`;
}

export interface DraftCandidatePickerSurfaceProps {
  draftName: string;
  clue?: string;
  options: readonly McpPoiCandidate[];
  selectedPoi?: McpPoiCandidate;
  isMobile: boolean;
  reduceMotion: boolean;
  titleId: string;
  descId: string;
  dialogRef?: RefObject<HTMLDivElement | null>;
  cancelBtnRef?: RefObject<HTMLButtonElement | null>;
  onSelect: (poi: McpPoiCandidate) => void;
  onClear?: () => void;
  onClose: () => void;
}

export function DraftCandidatePickerSurface({
  draftName,
  clue,
  options,
  selectedPoi,
  isMobile,
  reduceMotion,
  titleId,
  descId,
  dialogRef,
  cancelBtnRef,
  onSelect,
  onClear,
  onClose,
}: DraftCandidatePickerSurfaceProps) {
  return (
    <motion.div
      ref={dialogRef}
      className={`am-glass-action-sheet draft-picker-dialog${isMobile ? ' is-mobile' : ' is-desktop'}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      tabIndex={-1}
      initial={reduceMotion ? { opacity: 0 } : isMobile ? { opacity: 0, y: 72 } : { opacity: 0, scale: 0.94, y: 8 }}
      animate={isMobile ? { opacity: 1, y: 0 } : { opacity: 1, scale: 1, y: 0 }}
      exit={
        reduceMotion
          ? { opacity: 0 }
          : isMobile
            ? { opacity: 0, y: 56, transition: { duration: 0.16 } }
            : { opacity: 0, scale: 0.94, y: 6, transition: { duration: 0.14 } }
      }
      transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="v14-action-sheet-group draft-picker-sheet" data-glass-tier="veil">
        <div className="draft-picker-sheet-head">
          <h3 id={titleId} className="draft-picker-sheet-title">
            选择高德位置
          </h3>
          <p id={descId} className="draft-picker-sheet-sub">
            「{draftName}」 · 共 {options.length} 个候选
          </p>
          {clue && <p className="draft-picker-sheet-clue">参考线索：{clue}</p>}
        </div>

        <div className="v14-action-sheet-divider" />

        <div
          className="draft-picker-sheet-list"
          role="listbox"
          aria-label={`为 ${draftName} 选择高德位置`}
        >
          {options.map((poi, index) => {
            const isSelected = poi === selectedPoi;
            const addr = formatCandidateAddress(poi);
            return (
              <button
                key={`${poi.providerId || poi.name}-${index}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`draft-picker-option${isSelected ? ' is-selected' : ''}`}
                onClick={() => {
                  glassHaptics.selection();
                  onSelect(poi);
                }}
              >
                <span className={`draft-picker-opt-pin${isSelected ? ' is-selected' : ''}`} aria-hidden="true">
                  <MapPin size={16} strokeWidth={2} />
                </span>
                <span className="draft-picker-opt-copy">
                  <span className="draft-picker-opt-name">{poi.name}</span>
                  <span className="draft-picker-opt-addr">{addr}</span>
                </span>
                <span
                  className={`v14-apple-check-circle draft-picker-opt-check${isSelected ? ' is-checked' : ''}`}
                  aria-hidden="true"
                >
                  {isSelected && <Check size={13} strokeWidth={2.8} />}
                </span>
              </button>
            );
          })}
        </div>

        {selectedPoi && onClear && (
          <>
            <div className="v14-action-sheet-divider" />
            <button
              type="button"
              className="draft-picker-clear-btn"
              onClick={() => {
                glassHaptics.selection();
                onClear();
              }}
            >
              暂不选用高德结果
            </button>
          </>
        )}
      </div>

      <div className="v14-action-sheet-cancel-card" data-glass-tier="veil">
        <button
          ref={cancelBtnRef}
          type="button"
          className="v14-action-sheet-btn cancel"
          onClick={onClose}
        >
          取消
        </button>
      </div>
    </motion.div>
  );
}

export interface DraftCandidatePickerSheetProps {
  open: boolean;
  draftName: string;
  clue?: string;
  options: readonly McpPoiCandidate[];
  selectedPoi?: McpPoiCandidate;
  onSelect: (poi: McpPoiCandidate) => void;
  onClear?: () => void;
  onClose: () => void;
}

export function DraftCandidatePickerSheet({
  open,
  draftName,
  clue,
  options,
  selectedPoi,
  onSelect,
  onClear,
  onClose,
}: DraftCandidatePickerSheetProps) {
  const reduceMotion = Boolean(useReducedMotion());
  const isMobile = useIsMobileViewport(859);
  const titleId = useId();
  const descId = useId();
  const scrimRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!open || typeof document === 'undefined') return;

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const activeScrim = scrimRef.current;
    const activeDialog = dialogRef.current;
    activeScrim?.removeAttribute('aria-hidden');
    activeDialog?.setAttribute('aria-modal', 'true');
    const restoreBackground = isolatePickerFromBackground(activeScrim);

    const focusInitial = () => {
      const selected = dialogRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
      const target =
        selected ??
        getFocusableElements(dialogRef.current)[0] ??
        cancelBtnRef.current ??
        dialogRef.current;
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
      if (activeDialog?.isConnected) activeDialog.removeAttribute('aria-modal');
      if (activeScrim?.isConnected) activeScrim.setAttribute('aria-hidden', 'true');
      restoreBackground();
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open, isMobile]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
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
          className={`am-glass-dialog-scrim${isMobile ? ' is-action-sheet' : ' is-picker-desktop'}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={onClose}
        >
          <DraftCandidatePickerSurface
            draftName={draftName}
            clue={clue}
            options={options}
            selectedPoi={selectedPoi}
            isMobile={isMobile}
            reduceMotion={reduceMotion}
            titleId={titleId}
            descId={descId}
            dialogRef={dialogRef}
            cancelBtnRef={cancelBtnRef}
            onSelect={onSelect}
            onClear={onClear}
            onClose={onClose}
          />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
