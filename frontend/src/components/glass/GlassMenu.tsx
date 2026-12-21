// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { LiquidGlassLayer } from './LiquidGlassLayer';
import '../../styles/v14-apple-sheets.css';

interface GlassMenuProps {
  open: boolean;
  className: string;
  /** Use CSS frosted glass instead of clear WebGL refraction when floating over dense opaque text. */
  frosted?: boolean;
  children: ReactNode;
}

export function GlassMenu({ open, className, frosted = false, children }: GlassMenuProps) {
  return (
    <AnimatePresence>
      {open && (
        <GlassMenuSurface className={className} frosted={frosted}>
          {children}
        </GlassMenuSurface>
      )}
    </AnimatePresence>
  );
}

function GlassMenuSurface({ className, frosted, children }: Omit<GlassMenuProps, 'open'>) {
  const menuRef = useRef<HTMLDivElement>(null);
  const isPresent = useIsPresent();
  const reduceMotion = Boolean(useReducedMotion());
  const [opensUp, setOpensUp] = useState(false);

  const closed = reduceMotion
    ? { opacity: 0 }
    : { opacity: 0, scale: 0.84, y: opensUp ? 6 : -6 };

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
      const shouldOpenUp = below < menu.offsetHeight + 6 && above > below;
      menu.toggleAttribute('data-opens-up', shouldOpenUp);
      setOpensUp((prev) => (prev === shouldOpenUp ? prev : shouldOpenUp));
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
      className={`glass-menu v14-glass-menu ${className}`}
      data-glass-host={frosted ? undefined : ''}
      data-reduced-motion={reduceMotion ? 'true' : 'false'}
      role="menu"
      inert={!isPresent}
      initial={closed}
      animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
      exit={{
        ...closed,
        transition: reduceMotion
          ? { duration: 0.08 }
          : { ...GLASS_SPRING, opacity: { duration: 0.14 } },
      }}
      transition={
        reduceMotion
          ? { duration: 0.08 }
          : { ...GLASS_SPRING, opacity: { duration: 0.16 } }
      }
    >
      {!frosted && <LiquidGlassLayer tier="dew" />}
      {children}
    </motion.div>
  );
}
