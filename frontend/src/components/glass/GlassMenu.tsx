// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { LiquidGlassLayer } from './LiquidGlassLayer';

interface GlassMenuProps {
  open: boolean;
  className: string;
  children: ReactNode;
}

export function GlassMenu({ open, className, children }: GlassMenuProps) {
  return (
    <AnimatePresence>
      {open && <GlassMenuSurface className={className}>{children}</GlassMenuSurface>}
    </AnimatePresence>
  );
}

function GlassMenuSurface({ className, children }: Omit<GlassMenuProps, 'open'>) {
  const menuRef = useRef<HTMLDivElement>(null);
  const isPresent = useIsPresent();
  const reduceMotion = useReducedMotion();
  const closed = { opacity: 0, scale: reduceMotion ? 1 : 0.82 };

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const scroll = menu?.closest('.am-sheet-scroll');
    const anchor = menu?.parentElement;
    if (!menu || !scroll || !anchor) return;

    const positionMenu = () => {
      const viewport = scroll.getBoundingClientRect();
      const trigger = anchor.getBoundingClientRect();
      const above = trigger.top - viewport.top;
      const below = viewport.bottom - trigger.bottom;
      menu.toggleAttribute('data-opens-up', below < menu.offsetHeight + 6 && above > below);
    };

    positionMenu();
    const observer = new ResizeObserver(positionMenu);
    observer.observe(scroll);
    observer.observe(menu);
    scroll.addEventListener('scroll', positionMenu, { passive: true });
    return () => {
      observer.disconnect();
      scroll.removeEventListener('scroll', positionMenu);
    };
  }, []);

  return (
    <motion.div
      ref={menuRef}
      className={`glass-menu ${className}`}
      data-glass-host=""
      role="menu"
      inert={!isPresent}
      initial={closed}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ ...closed, transition: { ...GLASS_SPRING, opacity: { duration: 0.14 } } }}
      transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
    >
      <LiquidGlassLayer tier="dew" />
      {children}
    </motion.div>
  );
}
