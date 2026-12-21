// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react';
import '../styles/v14-apple-sheets.css';

export interface AppleEmptyStateProps {
  /** 40px outline icon (e.g., Lucide icon with size={40} strokeWidth={1.45}). */
  icon: ReactNode;
  /** Primary title (16-17px Semibold). */
  title: string;
  /** Optional secondary explanation (13-14px muted). */
  description?: string;
  /** Optional primary/secondary action button label. */
  actionLabel?: string;
  /** Optional leading icon inside the action button. */
  actionIcon?: ReactNode;
  /** Action button style variant. */
  actionVariant?: 'primary' | 'secondary' | 'pill';
  /** Action button click handler. */
  onAction?: () => void;
  /** Optional custom action node (overrides actionLabel/onAction when provided). */
  action?: ReactNode;
  /** Compact spacing for inline cards. */
  compact?: boolean;
  /** Optional additional class name. */
  className?: string;
}

/**
 * Apple iOS `ContentUnavailableView`-inspired empty state primitive.
 */
export function AppleEmptyState({
  icon,
  title,
  description,
  actionLabel,
  actionIcon,
  actionVariant = 'pill',
  onAction,
  action,
  compact = false,
  className = '',
}: AppleEmptyStateProps) {
  return (
    <div
      className={`v14-empty-state${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      role="status"
    >
      <span className="v14-empty-ico" aria-hidden="true">
        {icon}
      </span>
      <h4 className="v14-empty-title">{title}</h4>
      {description && <p className="v14-empty-desc">{description}</p>}
      {action ? (
        <div className="v14-empty-action">{action}</div>
      ) : actionLabel && onAction ? (
        <div className="v14-empty-action">
          <button
            type="button"
            className={`v14-empty-btn is-${actionVariant}`}
            onClick={onAction}
          >
            {actionIcon}
            <span>{actionLabel}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
