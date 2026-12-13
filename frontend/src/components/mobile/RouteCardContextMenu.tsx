// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Share, Trash2 } from 'lucide-react';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { LiquidGlassLayer } from '../glass/LiquidGlassLayer';

export interface RouteCardMenuTarget {
  cardId: string;
  title: string;
  anchorRect: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
}

interface RouteCardContextMenuProps {
  target: RouteCardMenuTarget | null;
  onClose: () => void;
  onDelete: (target: RouteCardMenuTarget) => void;
  onShare: (target: RouteCardMenuTarget) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function RouteCardContextMenu({
  target,
  onClose,
  onDelete,
  onShare,
}: RouteCardContextMenuProps) {
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    const onScrollOrResize = () => {
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    window.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [target, onClose]);

  const placement = useMemo(() => {
    if (!target || typeof window === 'undefined') return null;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const edgePad = 24;
    const verticalPad = 14;
    const menuWidth = 176;
    const approxHeight = 96;
    const { anchorRect } = target;

    // Match standard .am-popover-menu: right-aligned directly below the trigger button,
    // staying inside the sheet's 24px horizontal content grid and flipping upward near bottom.
    const left = clamp(anchorRect.right - menuWidth, edgePad, viewportW - menuWidth - edgePad);
    const belowTop = anchorRect.bottom + 6;
    const opensUp =
      belowTop + approxHeight > viewportH - verticalPad &&
      anchorRect.top - 6 - approxHeight >= verticalPad;
    const top = opensUp
      ? anchorRect.top - 6 - approxHeight
      : clamp(belowTop, verticalPad, viewportH - approxHeight - verticalPad);

    const triggerCenterX = anchorRect.left + anchorRect.width / 2;
    const originX = clamp(triggerCenterX - left, 18, menuWidth - 18);

    return {
      left,
      top,
      minWidth: menuWidth,
      transformOrigin: `${originX}px ${opensUp ? 'bottom' : 'top'}`,
    };
  }, [target]);

  if (typeof document === 'undefined') return null;

  const closed = { opacity: 0, scale: reduceMotion ? 1 : 0.82 };

  return createPortal(
    <>
      {target && placement && (
        <div
          className="am-guide-menu-backdrop"
          data-glass-skip=""
          aria-hidden="true"
          onPointerDown={(e) => {
            e.stopPropagation();
            onClose();
          }}
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
        />
      )}
      <AnimatePresence>
        {target && placement && (
          <motion.div
            key={target.cardId}
            className="glass-menu am-guide-context-menu"
            data-glass-host=""
            role="menu"
            aria-label={`${target.title}操作菜单`}
            style={{
              left: placement.left,
              top: placement.top,
              minWidth: placement.minWidth,
              transformOrigin: placement.transformOrigin,
            }}
            initial={closed}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ ...closed, transition: { ...GLASS_SPRING, opacity: { duration: 0.14 } } }}
            transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <LiquidGlassLayer tier="dew" />
            <button
              type="button"
              role="menuitem"
              className="am-popover-item"
              onClick={() => {
                onClose();
                onShare(target);
              }}
            >
              <Share size={15} strokeWidth={2} />
              <span>分享</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="am-popover-item danger"
              onClick={() => {
                onClose();
                onDelete(target);
              }}
            >
              <Trash2 size={15} strokeWidth={2} />
              <span>删除</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}
