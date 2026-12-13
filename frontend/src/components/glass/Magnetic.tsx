// SPDX-License-Identifier: AGPL-3.0-only
// Ported from the GLASS design system (MIT), adapted from ibelick/motion-primitives (MIT).
// https://github.com/ibelick/motion-primitives/blob/main/LICENCE.md
// Copyright (c) 2024 ibelick
// Copyright (c) 2026 Yoru
// MIT terms and upstream notices: THIRD_PARTY_NOTICES.md and licenses/MIT.txt.

import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { motion, useMotionValue, useSpring, type SpringOptions } from 'motion/react';
import {
  GLASS_MAGNETIC,
  GLASS_PRESS_SQUASH,
  GLASS_SPRING,
  GLASS_TAP_SPRING,
} from '../../utils/glassOptics';

const MAGNETIC_SPRING: SpringOptions = { stiffness: 320, damping: 22, mass: 0.35 };

export interface MagneticProps {
  children: ReactNode;
  intensity?: number;
  range?: number;
  squashOnTap?: boolean;
  layout?: boolean;
  className?: string;
}

/**
 * GLASS pointer-magnetic pull (desktop fine-pointer only) + tactile press squash (desktop & mobile).
 */
export function Magnetic({
  children,
  intensity = GLASS_MAGNETIC.intensity,
  range = GLASS_MAGNETIC.range,
  squashOnTap = true,
  layout = false,
  className = '',
}: MagneticProps) {
  const [hovered, setHovered] = useState(false);
  const [enableMagnetic, setEnableMagnetic] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const springX = useSpring(x, MAGNETIC_SPRING);
  const springY = useSpring(y, MAGNETIC_SPRING);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const fineQuery = window.matchMedia('(pointer: fine)');
    const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      const enabled = fineQuery.matches && !reduceQuery.matches;
      setEnableMagnetic(enabled);
      if (!enabled) {
        setHovered(false);
        x.set(0);
        y.set(0);
      }
    };
    sync();
    fineQuery.addEventListener?.('change', sync);
    reduceQuery.addEventListener?.('change', sync);
    return () => {
      fineQuery.removeEventListener?.('change', sync);
      reduceQuery.removeEventListener?.('change', sync);
    };
  }, [x, y]);

  useEffect(() => {
    if (!enableMagnetic) return;
    const onMove = (e: MouseEvent) => {
      if (!ref.current) return;
      const rect = ref.current.getBoundingClientRect();
      const dx = e.clientX - (rect.left + rect.width / 2);
      const dy = e.clientY - (rect.top + rect.height / 2);
      const dist = Math.hypot(dx, dy);
      if (hovered && dist <= range) {
        const w = 1 - dist / range;
        x.set(dx * intensity * w);
        y.set(dy * intensity * w);
      } else {
        x.set(0);
        y.set(0);
      }
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [enableMagnetic, hovered, intensity, range, x, y]);

  return (
    <motion.div
      ref={ref}
      layout={layout}
      className={`glass-magnetic ${className}`.trim()}
      onMouseEnter={enableMagnetic ? () => setHovered(true) : undefined}
      onMouseLeave={
        enableMagnetic
          ? () => {
              setHovered(false);
              x.set(0);
              y.set(0);
            }
          : undefined
      }
      whileTap={squashOnTap ? GLASS_PRESS_SQUASH : undefined}
      transition={layout ? { ...GLASS_TAP_SPRING, layout: GLASS_SPRING } : GLASS_TAP_SPRING}
      style={enableMagnetic ? { x: springX, y: springY } : undefined}
    >
      {children}
    </motion.div>
  );
}
