// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useState, type ReactNode, type Ref } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import '../styles/v14-apple-sheets.css';

export interface AppleDisclosureProps {
  /** Leading icon or badge rendered before the title. */
  icon?: ReactNode;
  /** Primary row label. */
  title: string;
  /** Optional secondary subtitle below the title. */
  subtitle?: string;
  /** Controlled open state. Omit for uncontrolled mode. */
  open?: boolean;
  /** Initial open state for uncontrolled mode. */
  defaultOpen?: boolean;
  /** Called when the user toggles the disclosure. */
  onToggle?: (nextOpen: boolean) => void;
  /** Optional outer container class name. */
  className?: string;
  /** Optional trigger button class name. */
  triggerClassName?: string;
  /** Optional body wrapper class name. */
  contentClassName?: string;
  /** Optional ref for scrolling the disclosure container into view. */
  containerRef?: Ref<HTMLDivElement>;
  /** Body content revealed when expanded. */
  children: ReactNode;
}

export function AppleDisclosure({
  icon,
  title,
  subtitle,
  open,
  defaultOpen = false,
  onToggle,
  className = '',
  triggerClassName = '',
  contentClassName = '',
  containerRef,
  children,
}: AppleDisclosureProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isControlled = typeof open === 'boolean';
  const expanded = isControlled ? open : internalOpen;
  const reduceMotion = useReducedMotion();
  const triggerId = useId();
  const panelId = useId();

  const handleToggle = () => {
    const next = !expanded;
    glassHaptics.selection();
    if (!isControlled) setInternalOpen(next);
    onToggle?.(next);
  };

  return (
    <div
      ref={containerRef}
      className={`v14-disclosure${expanded ? ' is-open' : ''}${className ? ` ${className}` : ''}`}
      data-open={expanded ? 'true' : 'false'}
    >
      <button
        id={triggerId}
        type="button"
        className={`v14-disclosure-trigger${triggerClassName ? ` ${triggerClassName}` : ''}`}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={handleToggle}
      >
        {icon}
        <span className="settings-ios-main v14-disclosure-main">
          <span className="settings-ios-title v14-disclosure-title">{title}</span>
          {subtitle && <span className="settings-ios-sub v14-disclosure-sub">{subtitle}</span>}
        </span>
        <ChevronRight
          size={15}
          strokeWidth={1.9}
          className={`settings-ios-chev v14-disclosure-chev${expanded ? ' is-open' : ''}`}
          aria-hidden="true"
        />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id={panelId}
            role="region"
            aria-labelledby={triggerId}
            className={`v14-disclosure-panel${contentClassName ? ` ${contentClassName}` : ''}`}
            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={reduceMotion ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={
              reduceMotion
                ? { duration: 0.01 }
                : { height: GLASS_SPRING, opacity: { duration: 0.16 } }
            }
          >
            <div className="v14-disclosure-inner">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
