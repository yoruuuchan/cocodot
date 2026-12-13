// SPDX-License-Identifier: AGPL-3.0-only
import {
  BrickWall,
  Building2,
  Camera,
  Factory,
  Frame,
  Landmark,
  MapPin,
  Mountain,
  Store,
  Trees,
} from 'lucide-react';
import type { PlaceStatus } from '../api/types';
import {
  resolvePlaceCategoryVisual,
  type PlaceCategoryKind,
} from './MapCanvas/markerStyle';

export interface CategoryBadgeStyle {
  color: string;
  softBg: string;
  kind: PlaceCategoryKind;
}

export function resolveCategoryBadgeStyle(
  category: string | null | undefined,
  status?: PlaceStatus,
): CategoryBadgeStyle {
  const visual = resolvePlaceCategoryVisual(category, status);
  return {
    kind: visual.kind,
    color: visual.color,
    softBg: visual.softBg,
  };
}

interface CategoryBadgeProps {
  category: string | null | undefined;
  status?: PlaceStatus;
  size?: number;
  className?: string;
}

/**
 * Colored circular open-source SVG badge for place categories, powered by the unified
 * markerStyle palette so list items and map markers always stay visually identical.
 */
export function CategoryBadge({
  category,
  status,
  size = 38,
  className = '',
}: CategoryBadgeProps) {
  const style = resolveCategoryBadgeStyle(category, status);
  const iconSize = Math.round(size * 0.48);

  const renderIcon = () => {
    switch (style.kind) {
      case 'ruin':
        return <BrickWall size={iconSize} strokeWidth={2} />;
      case 'factory':
        return <Factory size={iconSize} strokeWidth={2} />;
      case 'building':
        return <Building2 size={iconSize} strokeWidth={2} />;
      case 'trees':
        return <Trees size={iconSize} strokeWidth={2} />;
      case 'mountain':
        return <Mountain size={iconSize} strokeWidth={2} />;
      case 'camera':
        return <Camera size={iconSize} strokeWidth={2} />;
      case 'landmark':
        return <Landmark size={iconSize} strokeWidth={2} />;
      case 'frame':
        return <Frame size={iconSize} strokeWidth={2} />;
      case 'store':
        return <Store size={iconSize} strokeWidth={2} />;
      default:
        return <MapPin size={iconSize} strokeWidth={2} />;
    }
  };

  return (
    <span
      className={`cat-circle-badge ${className}`.trim()}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        background: style.color,
      }}
      aria-hidden="true"
    >
      {renderIcon()}
    </span>
  );
}
