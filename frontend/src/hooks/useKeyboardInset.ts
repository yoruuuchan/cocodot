// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';

export interface KeyboardViewportState {
  /** Pixels occluded by the soft keyboard at the bottom of the layout viewport. */
  insetBottom: number;
  /** Visible viewport height in px (null when inactive). */
  visibleHeight: number | null;
}

function readKeyboardViewport(): KeyboardViewportState {
  if (typeof window === 'undefined') {
    return { insetBottom: 0, visibleHeight: null };
  }
  const vv = window.visualViewport;
  if (!vv) {
    return { insetBottom: 0, visibleHeight: window.innerHeight };
  }
  const rawInset = Math.round(window.innerHeight - vv.height - vv.offsetTop);
  // Ignore tiny browser chrome / address-bar fluctuations (< 40px)
  const insetBottom = rawInset > 40 ? rawInset : 0;
  return {
    insetBottom,
    visibleHeight: Math.round(vv.height),
  };
}

function isTextInputElement(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  const nonTextTypes = new Set([
    'button',
    'checkbox',
    'color',
    'file',
    'hidden',
    'image',
    'radio',
    'range',
    'reset',
    'submit',
  ]);
  return !nonTextTypes.has(el.type);
}

/**
 * Tracks mobile soft-keyboard occlusion via `window.visualViewport`.
 * - On iOS Safari / WKWebView and Chrome `resizes-visual`, `window.innerHeight` stays
 *   fixed while `visualViewport.height` shrinks, yielding the exact bottom inset needed
 *   to lift bottom sheets cleanly above the keyboard.
 * - On Android `adjustResize` WebViews, `window.innerHeight` shrinks along with the
 *   keyboard so `insetBottom` naturally stays 0 (preventing double lifting).
 */
export function useKeyboardInset(active: boolean): KeyboardViewportState {
  const [state, setState] = useState<KeyboardViewportState>({
    insetBottom: 0,
    visibleHeight: null,
  });

  useEffect(() => {
    if (!active || typeof window === 'undefined') {
      setState({ insetBottom: 0, visibleHeight: null });
      return;
    }

    const vv = window.visualViewport;
    const sync = () => {
      const next = readKeyboardViewport();
      setState((prev) =>
        prev.insetBottom === next.insetBottom && prev.visibleHeight === next.visibleHeight
          ? prev
          : next,
      );
    };

    sync();
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    return () => {
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, [active]);

  return state;
}

/**
 * Syncs global CSS variables (`--kb-inset`, `--vv-height`) and `data-keyboard-open`
 * on `<html>` so every mobile bottom sheet, modal, and scrollable drawer shifts cleanly
 * above the soft keyboard and scrolls focused text fields into view automatically.
 */
export function useKeyboardViewportSync(active: boolean): void {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const root = document.documentElement;

    if (!active) {
      root.style.setProperty('--kb-inset', '0px');
      root.style.removeProperty('--vv-height');
      root.removeAttribute('data-keyboard-open');
      return;
    }

    const vv = window.visualViewport;
    let focusTimer: number | null = null;

    const sync = () => {
      const { insetBottom, visibleHeight } = readKeyboardViewport();
      root.style.setProperty('--kb-inset', `${insetBottom}px`);
      if (visibleHeight !== null && insetBottom > 0) {
        root.style.setProperty('--vv-height', `${visibleHeight}px`);
        root.setAttribute('data-keyboard-open', 'true');
      } else {
        root.style.removeProperty('--vv-height');
        root.removeAttribute('data-keyboard-open');
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      if (!isTextInputElement(event.target)) return;
      const target = event.target;
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(() => {
        focusTimer = null;
        if (document.activeElement === target) {
          target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }, 260);
    };

    sync();
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    document.addEventListener('focusin', onFocusIn);

    return () => {
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      document.removeEventListener('focusin', onFocusIn);
      root.style.setProperty('--kb-inset', '0px');
      root.style.removeProperty('--vv-height');
      root.removeAttribute('data-keyboard-open');
    };
  }, [active]);
}
