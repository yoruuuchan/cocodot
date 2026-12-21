// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Moon, Sun, X } from 'lucide-react';
import { GLASS_SPRING } from '../utils/glassOptics';
import type { RouteCardFormat, RouteCardTheme } from '../utils/routeCardCanvas';
import { LiquidGlassSegmented } from './glass/LiquidGlassSegmented';
import { useDismissibleSheet } from './mobile/useDismissibleSheet';
import '../styles/v14-apple-sheets.css';

interface ShareCardSheetProps {
  open: boolean;
  isMobile: boolean;
  title: string;
  closeLabel: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

export function ShareCardSheet({
  open,
  isMobile,
  title,
  closeLabel,
  className = '',
  onClose,
  children,
}: ShareCardSheetProps) {
  const reduceMotion = useReducedMotion();
  const sheetRef = useRef<HTMLElement | null>(null);
  const dismiss = useDismissibleSheet({
    enabled: open && isMobile,
    onClose,
    scrollRef: sheetRef,
  });
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className={`modal-scrim am-share-card-scrim ${isMobile ? 'bottom v14-dismissible-scrim' : 'center'}`}
          style={dismiss.scrimStyle}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={onClose}
        >
          <motion.section
            ref={sheetRef}
            className={`am-share-card-sheet ${isMobile ? 'mobile' : 'desktop'} ${className}`}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            style={dismiss.sheetStyle}
            transformTemplate={isMobile ? dismiss.sheetTransformTemplate : undefined}
            initial={reduceMotion ? { opacity: 0 } : isMobile ? { y: 64, opacity: 0 } : { scale: 0.96, opacity: 0 }}
            animate={isMobile ? { y: 0, opacity: 1 } : { scale: 1, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : isMobile ? { y: 56, opacity: 0 } : { scale: 0.96, opacity: 0 }}
            transition={GLASS_SPRING}
            onClick={(event) => event.stopPropagation()}
          >
            {isMobile && (
              <button
                className="v14-sheet-grabber"
                aria-label={closeLabel}
                {...dismiss.grabberProps}
              >
                <span className="am-grabber-bar" aria-hidden="true" />
              </button>
            )}
            <div className="am-sheet-modal-head v14-sheet-drag-header" {...dismiss.headerProps}>
              <div className="am-sheet-modal-title"><h3>{title}</h3></div>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                aria-label={closeLabel}
                onClick={onClose}
              >
                <X size={17} strokeWidth={2.2} />
              </button>
            </div>
            {children}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface ShareCardImageOptionsProps {
  theme: RouteCardTheme;
  format: RouteCardFormat;
  onThemeChange: (theme: RouteCardTheme) => void;
  onFormatChange: (format: RouteCardFormat) => void;
}

export function ShareCardImageOptions({
  theme,
  format,
  onThemeChange,
  onFormatChange,
}: ShareCardImageOptionsProps) {
  return (
    <div className="am-share-card-options">
      <LiquidGlassSegmented<RouteCardTheme>
        ariaLabel="卡片主题"
        value={theme}
        onChange={onThemeChange}
        options={[
          {
            value: 'akari',
            label: <><Sun size={13} strokeWidth={2.1} /><span>浅色</span></>,
          },
          {
            value: 'yoru',
            label: <><Moon size={13} strokeWidth={2.1} /><span>深色</span></>,
          },
        ]}
      />
      <LiquidGlassSegmented<RouteCardFormat>
        ariaLabel="图片格式"
        value={format}
        onChange={onFormatChange}
        options={[
          { value: 'png', label: 'PNG' },
          { value: 'jpg', label: 'JPG' },
        ]}
      />
    </div>
  );
}
