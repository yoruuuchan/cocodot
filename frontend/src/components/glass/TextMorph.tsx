// SPDX-License-Identifier: AGPL-3.0-only
// Ported from the GLASS design system (MIT), adapted from ibelick/motion-primitives (MIT).
// https://github.com/ibelick/motion-primitives/blob/main/LICENCE.md
// Copyright (c) 2024 ibelick
// Copyright (c) 2026 Yoru
// MIT terms and upstream notices: THIRD_PARTY_NOTICES.md and licenses/MIT.txt.

import type { ElementType } from 'react';
import { useId, useMemo } from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { GLASS_SPRING } from '../../utils/glassOptics';

export interface TextMorphProps {
  children: string;
  as?: ElementType;
  className?: string;
  transition?: Transition;
}

/**
 * Character-level layoutId spring morphing for short status/label transitions.
 */
export function TextMorph({
  children,
  as: Component = 'span',
  className = '',
  transition = GLASS_SPRING,
}: TextMorphProps) {
  const uid = useId();
  const chars = useMemo(() => {
    const seen: Record<string, number> = {};
    return Array.from(children).map((ch) => {
      const key = ch.toLowerCase();
      seen[key] = (seen[key] || 0) + 1;
      return { id: `${uid}-${key}-${seen[key]}`, label: ch === ' ' ? '\u00A0' : ch };
    });
  }, [children, uid]);

  return (
    <Component className={`glass-text-morph ${className}`.trim()} aria-label={children}>
      <AnimatePresence mode="popLayout" initial={false}>
        {chars.map((c) => (
          <motion.span
            key={c.id}
            layoutId={c.id}
            className="glass-text-morph-char"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={transition}
          >
            {c.label}
          </motion.span>
        ))}
      </AnimatePresence>
    </Component>
  );
}
