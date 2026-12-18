// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronRight, Orbit, X } from 'lucide-react';
import type { MapLayerMode } from '../../api/types';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';

interface MapModeSheetProps {
  open: boolean;
  mode: MapLayerMode;
  useLiveAmap: boolean;
  onOpenAirspaceReference: () => void;
  onActivateDroneHud?: () => void;
  onSelect: (mode: MapLayerMode) => void;
  onClose: () => void;
  onOpenKeyGuide?: () => void;
}

const MODES: Array<{ id: MapLayerMode; label: string }> = [
  { id: 'vector', label: '标准' },
  { id: 'traffic', label: '路况' },
  { id: 'satellite', label: '卫星' },
];

function ModeThumbnail({ id }: { id: MapLayerMode }) {
  if (id === 'satellite') {
    return (
      <svg viewBox="0 0 96 96" className="map-mode-thumb-svg" aria-hidden="true">
        <defs>
          <linearGradient id="mm-sat-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#354634" />
            <stop offset="55%" stopColor="#4c5d43" />
            <stop offset="100%" stopColor="#26342a" />
          </linearGradient>
        </defs>
        <rect width="96" height="96" fill="url(#mm-sat-bg)" />
        <ellipse cx="22" cy="24" rx="22" ry="18" fill="#5e724c" opacity="0.7" />
        <ellipse cx="76" cy="72" rx="26" ry="22" fill="#3a4c33" opacity="0.82" />
        <rect x="52" y="14" width="22" height="14" rx="2" fill="#b7b1a1" transform="rotate(14 63 21)" />
        <rect x="64" y="34" width="18" height="12" rx="2" fill="#a8a190" transform="rotate(14 73 40)" />
        <path d="M-8 66 L104 18" stroke="#d9d5c8" strokeWidth="5.5" strokeLinecap="round" opacity="0.88" />
        <path d="M26 -6 L68 104" stroke="#858c7e" strokeWidth="8" strokeLinecap="round" />
        <path d="M26 -6 L68 104" stroke="#c8c5b8" strokeWidth="1.2" strokeDasharray="4 4" opacity="0.85" />
      </svg>
    );
  }

  if (id === 'traffic') {
    return (
      <svg viewBox="0 0 96 96" className="map-mode-thumb-svg" aria-hidden="true">
        <rect width="96" height="96" fill="#eceee9" />
        <path d="M-6 22 Q24 20 38 42 T66 96 L-6 96 Z" fill="#cbe5bc" />
        <path d="M56 -6 L96 -6 L96 44 Q74 36 56 -6 Z" fill="#d7ecd0" />
        <path d="M-8 62 L104 28" stroke="#ffffff" strokeWidth="7" />
        <path d="M24 -8 L78 104" stroke="#f59e0b" strokeWidth="9" strokeLinecap="round" />
        <path d="M36 16 L60 66" stroke="#ef4444" strokeWidth="9" strokeLinecap="round" />
        <path d="M-8 62 L40 48" stroke="#22c55e" strokeWidth="5" strokeLinecap="round" />
        <path d="M54 44 L104 28" stroke="#22c55e" strokeWidth="5" strokeLinecap="round" />
        <circle cx="48" cy="40" r="10.5" fill="#facc15" stroke="#ffffff" strokeWidth="2" />
        <path d="M48 35v5.5M48 44h.01" stroke="#1e293b" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 96 96" className="map-mode-thumb-svg" aria-hidden="true">
      <rect width="96" height="96" fill="#eef1ec" />
      <path d="M-6 18 Q28 24 44 50 T62 96 L-6 96 Z" fill="#c7e6b8" />
      <path d="M62 -6 L96 -6 L96 38 Q74 28 62 -6 Z" fill="#cbe3f9" />
      <rect x="64" y="48" width="22" height="16" rx="3" fill="#e1e5de" />
      <rect x="12" y="64" width="20" height="14" rx="3" fill="#e1e5de" />
      <path d="M-8 56 L104 24" stroke="#ffffff" strokeWidth="7.5" strokeLinecap="round" />
      <path d="M26 -8 L76 104" stroke="#8c939d" strokeWidth="8" strokeLinecap="round" />
      <path d="M26 -8 L76 104" stroke="#ffffff" strokeWidth="1.2" strokeDasharray="4 4" opacity="0.9" />
      <circle cx="24" cy="48" r="3" fill="#ef4444" />
      <circle cx="62" cy="70" r="3" fill="#f59e0b" />
      <circle cx="42" cy="22" r="3" fill="#22c55e" />
    </svg>
  );
}

/**
 * Translucent bottom sheet for selecting map display modes and opening flight airspace reference.
 */
export function MapModeSheet({
  open,
  mode,
  useLiveAmap,
  onOpenAirspaceReference,
  onActivateDroneHud,
  onSelect,
  onClose,
  onOpenKeyGuide,
}: MapModeSheetProps) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement;
    sheetRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="am-modal-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.18 }}
          onClick={onClose}
        >
          <motion.section
            ref={sheetRef}
            tabIndex={-1}
            className="am-map-mode-sheet"
            data-glass-tier="veil"
            role="dialog"
            aria-modal="true"
            aria-label="地图模式"
            initial={reduceMotion ? { opacity: 0 } : { y: 42, opacity: 0, scale: 0.97 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { y: 36, opacity: 0, scale: 0.97 }}
            transition={reduceMotion ? { duration: 0.01 } : GLASS_SPRING}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="am-map-mode-head">
              <h3>地图模式</h3>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={onClose}
                aria-label="关闭地图模式"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div className="am-map-mode-grid">
              {MODES.map((item) => {
                const selected = mode === item.id;
                const needsAmapKey = !useLiveAmap && item.id !== 'vector';
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`am-map-mode-card ${selected ? 'selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => {
                      if (!selected) glassHaptics.selection();
                      onSelect(item.id);
                      onClose();
                    }}
                  >
                    <span className="am-map-mode-thumb">
                      <ModeThumbnail id={item.id} />
                    </span>
                    <span className="am-map-mode-label">
                      {item.label}
                      {needsAmapKey ? ' · 高德' : ''}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="map-airspace-option map-airspace-entry-btn"
              onClick={() => {
                glassHaptics.selection();
                onClose();
                onOpenAirspaceReference();
              }}
            >
              <span className="map-airspace-icon-wrap" aria-hidden="true">
                <svg
                  className="map-airspace-drone-icon"
                  width="21"
                  height="21"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M9 9 6 6M15 9l3-3M9 15l-3 3m9-3 3 3" />
                  <circle cx="5" cy="5" r="3" />
                  <circle cx="19" cy="5" r="3" />
                  <circle cx="5" cy="19" r="3" />
                  <circle cx="19" cy="19" r="3" />
                  <rect x="9" y="8" width="6" height="8" rx="3" />
                </svg>
              </span>
              <span className="map-airspace-copy">
                <span className="map-airspace-title">飞行空域参考</span>
                <span className="map-airspace-sub">官方核验、本地文件与瓦片叠层</span>
              </span>
              <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
            </button>

            {onActivateDroneHud && (
              <button
                type="button"
                className="map-airspace-option map-airspace-entry-btn"
                onClick={() => {
                  glassHaptics.selection();
                  onClose();
                  onActivateDroneHud();
                }}
              >
                <span className="map-airspace-icon-wrap" aria-hidden="true">
                  <Orbit size={21} strokeWidth={1.85} className="map-airspace-drone-icon" />
                </span>
                <span className="map-airspace-copy">
                  <span className="map-airspace-title">3D 俯瞰取景</span>
                  <span className="map-airspace-sub">高空视角预演机位与纵深，随时可退出</span>
                </span>
                <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
              </button>
            )}

            {!useLiveAmap && onOpenKeyGuide && (
              <div className="am-map-mode-foot">
                <button
                  type="button"
                  className="am-map-mode-guide-link"
                  onClick={() => {
                    onClose();
                    onOpenKeyGuide();
                  }}
                >
                  <span>配置高德 Key（支持卫星与路况）</span>
                  <ChevronRight size={13} strokeWidth={2} />
                </button>
              </div>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
