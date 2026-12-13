// SPDX-License-Identifier: AGPL-3.0-only
import type { AccessStatus, PlaceStatus, PlaceSummary } from '../../api/types';

export type MarkerIconKey =
  | 'ruin'
  | 'factory'
  | 'building'
  | 'trees'
  | 'mountain'
  | 'camera'
  | 'landmark'
  | 'frame'
  | 'store'
  | 'map-pin';

export type PlaceCategoryKind =
  | 'ruin'
  | 'factory'
  | 'building'
  | 'trees'
  | 'mountain'
  | 'camera'
  | 'landmark'
  | 'frame'
  | 'store'
  | 'pin';

export interface MarkerVisual {
  iconKey: MarkerIconKey;
  color: string;
  softBg: string;
  svgPath: string;
}

export interface PlaceCategoryVisual extends MarkerVisual {
  kind: PlaceCategoryKind;
}

export type PlaceAccessDecorationInput =
  | AccessStatus
  | 'closed'
  | '禁行'
  | string
  | null
  | undefined;

export interface PlaceStatusBadgeMeta {
  visible: boolean;
  color: string;
  bgColor: string;
  svgPath: string;
  label: string;
}

export interface PlacePinnedRingMeta {
  visible: boolean;
  ringColor: string;
  glowColor: string;
}

export interface PlaceStatusDecoration {
  /** Marker opacity (`1` normally; lowered for `on_hold` ghost state). */
  opacity: number;
  /** True when `status === 'on_hold'` (semi-transparent ghost marker). */
  isGhost: boolean;
  /** Restrained checkmark micro-badge when `status === 'visited'`. */
  visitedBadge: PlaceStatusBadgeMeta;
  /** Red slash / no-entry micro-dot when access is blocked/closed. */
  blockedIndicator: PlaceStatusBadgeMeta;
  /** Warm gold micro-ring descriptor when `pinned` is true. */
  pinnedRing: PlacePinnedRingMeta;
  /** Convenience ring color (`#E5A93C` when pinned, `null` otherwise). */
  ringColor: string | null;
  /** Standardized CSS class modifiers for map marker renderers. */
  classNames: string[];
}

const SVG_PATHS: Record<MarkerIconKey, string> = {
  ruin:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 9v6"/><path d="M16 15v6"/><path d="M16 3v6"/><path d="M3 15h18"/><path d="M3 9h18"/><path d="M8 15v6"/><path d="M8 3v6"/>',
  factory:
    '<path d="M2 20a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8l-7 5V8l-7 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M17 18h1"/><path d="M12 18h1"/><path d="M7 18h1"/>',
  building:
    '<rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/>',
  trees:
    '<path d="m10 10-3 5h6l-3-5Z"/><path d="m10 15-4 5h8l-4-5Z"/><path d="M10 20v2"/><path d="m17 12-2.5 4h5L17 12Z"/><path d="M17 16v6"/>',
  mountain: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
  camera:
    '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  landmark:
    '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
  frame:
    '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  store:
    '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/>',
  'map-pin':
    '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
};

const STATUS_BADGE_SVGS = {
  visitedCheck: '<path d="M20 6 9 17l-5-5"/>',
  blockedSlash: '<circle cx="12" cy="12" r="9"/><path d="m4.9 4.9 14.2 14.2"/>',
} as const;

interface PaletteEntry {
  kind: PlaceCategoryKind;
  iconKey: MarkerIconKey;
  color: string;
  softBg: string;
}

/**
 * Single source of truth for CocoDot place category palette & icon semantics
 * (shared across map markers, list badges, and detail cards).
 * Calibrated against yoru-and-akari Console tokens for clarity on both vector and satellite layers.
 */
const CATEGORY_PALETTE: Record<PlaceCategoryKind, PaletteEntry> = {
  ruin: {
    kind: 'ruin',
    iconKey: 'ruin',
    color: '#D64F6C',
    softBg: 'rgba(214, 79, 108, 0.16)',
  },
  factory: {
    kind: 'factory',
    iconKey: 'factory',
    color: '#E06824',
    softBg: 'rgba(224, 104, 36, 0.16)',
  },
  building: {
    kind: 'building',
    iconKey: 'building',
    color: '#4F6CE8',
    softBg: 'rgba(79, 108, 232, 0.16)',
  },
  trees: {
    kind: 'trees',
    iconKey: 'trees',
    color: '#2B9365',
    softBg: 'rgba(43, 147, 101, 0.16)',
  },
  mountain: {
    kind: 'mountain',
    iconKey: 'mountain',
    color: '#1EA8A0',
    softBg: 'rgba(30, 168, 160, 0.16)',
  },
  camera: {
    kind: 'camera',
    iconKey: 'camera',
    color: '#2B84D6',
    softBg: 'rgba(43, 132, 214, 0.16)',
  },
  landmark: {
    kind: 'landmark',
    iconKey: 'landmark',
    color: '#8D684F',
    softBg: 'rgba(141, 104, 79, 0.16)',
  },
  frame: {
    kind: 'frame',
    iconKey: 'frame',
    color: '#6D5CE0',
    softBg: 'rgba(109, 92, 224, 0.16)',
  },
  store: {
    kind: 'store',
    iconKey: 'store',
    color: '#D9822B',
    softBg: 'rgba(217, 130, 43, 0.16)',
  },
  pin: {
    kind: 'pin',
    iconKey: 'map-pin',
    color: '#4F6CE8',
    softBg: 'rgba(79, 108, 232, 0.16)',
  },
};

const ON_HOLD_DEFAULT_ENTRY: PaletteEntry = {
  kind: 'pin',
  iconKey: 'map-pin',
  color: '#6B7793',
  softBg: 'rgba(107, 119, 147, 0.16)',
};

function resolveCategoryKind(category: string | null | undefined): PlaceCategoryKind {
  const cat = (category ?? '').trim();
  if (!cat) return 'pin';
  if (cat.includes('废墟') || cat.includes('废弃')) return 'ruin';
  if (cat.includes('博物') || cat.includes('纪念')) return 'landmark';
  if (cat.includes('工业') || cat.includes('厂')) return 'factory';
  if (cat.includes('公园')) return 'trees';
  if (
    cat.includes('自然') ||
    cat.includes('山') ||
    cat.includes('海') ||
    cat.includes('水') ||
    cat.includes('湖') ||
    cat.includes('峡')
  ) {
    return 'mountain';
  }
  if (cat.includes('摄影') || cat.includes('拍') || cat.includes('机位')) return 'camera';
  if (cat.includes('展') || cat.includes('美术') || cat.includes('画廊')) return 'frame';
  if (cat.includes('店') || cat.includes('咖啡') || cat.includes('茶')) return 'store';
  if (cat.includes('建筑') || cat.includes('城市')) return 'building';
  return 'pin';
}

/**
 * Unified category palette & icon resolver shared across map pins and list badges.
 */
export function resolvePlaceCategoryVisual(
  category: string | null | undefined,
  status?: PlaceStatus,
): PlaceCategoryVisual {
  const kind = resolveCategoryKind(category);
  const entry = kind === 'pin' && status === 'on_hold' ? ON_HOLD_DEFAULT_ENTRY : CATEGORY_PALETTE[kind];
  return {
    kind: entry.kind,
    iconKey: entry.iconKey,
    color: entry.color,
    softBg: entry.softBg,
    svgPath: SVG_PATHS[entry.iconKey],
  };
}

/**
 * Standardized exploration-status visual decoration metadata for map renderers (MapLibre & AMap).
 * Composes all four modifiers independently:
 * - `visited`: restrained emerald checkmark micro-badge
 * - `blocked` / `closed` / `禁行`: crimson slash / no-entry micro-dot
 * - `on_hold`: lowered opacity ghost state (`0.52`)
 * - `pinned`: warm gold micro-ring (`#E5A93C`)
 */
export function resolvePlaceStatusDecoration(
  status: PlaceStatus | null | undefined,
  accessStatus?: PlaceAccessDecorationInput,
  pinned?: boolean,
): PlaceStatusDecoration {
  const isVisited = status === 'visited';
  const isOnHold = status === 'on_hold';
  const normalizedAccess = typeof accessStatus === 'string' ? accessStatus.trim().toLowerCase() : '';
  const isBlocked =
    normalizedAccess === 'blocked' ||
    normalizedAccess === 'closed' ||
    normalizedAccess === 'forbidden' ||
    normalizedAccess === '禁行';
  const isPinned = Boolean(pinned);

  const ringColor = isPinned ? '#E5A93C' : null;
  const classNames: string[] = [];
  if (isVisited) classNames.push('is-visited');
  if (isBlocked) classNames.push('is-blocked');
  if (isOnHold) classNames.push('is-on-hold');
  if (isPinned) classNames.push('is-pinned');

  return {
    opacity: isOnHold ? 0.52 : 1,
    isGhost: isOnHold,
    visitedBadge: {
      visible: isVisited,
      color: '#FFFFFF',
      bgColor: '#2BA672',
      svgPath: STATUS_BADGE_SVGS.visitedCheck,
      label: '去过',
    },
    blockedIndicator: {
      visible: isBlocked,
      color: '#FFFFFF',
      bgColor: '#D45D5D',
      svgPath: STATUS_BADGE_SVGS.blockedSlash,
      label: '不可进入',
    },
    pinnedRing: {
      visible: isPinned,
      ringColor: '#E5A93C',
      glowColor: 'rgba(229, 169, 60, 0.34)',
    },
    ringColor,
    classNames,
  };
}

export function getMarkerIconKey(category: string | null | undefined): MarkerIconKey {
  return resolvePlaceCategoryVisual(category).iconKey;
}

export function getMarkerVisual(
  category: string | null | undefined,
  status: PlaceStatus,
): MarkerVisual {
  const visual = resolvePlaceCategoryVisual(category, status);
  return {
    iconKey: visual.iconKey,
    color: visual.color,
    softBg: visual.softBg,
    svgPath: visual.svgPath,
  };
}

export function buildMarkerSvgHtml(iconKey: MarkerIconKey, size = 15): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SVG_PATHS[iconKey]}</svg>`;
}

export function buildPlacePinElement(
  place: PlaceSummary,
  selected: boolean,
  inBasket: boolean,
  pinned = false,
): HTMLDivElement {
  const visual = getMarkerVisual(place.category, place.status);
  const decoration = resolvePlaceStatusDecoration(place.status, place.accessStatus, pinned);
  const background = selected ? 'var(--ember-500)' : visual.color;
  const wrap = document.createElement('div');
  wrap.classList.add('amap-pin-wrap', ...decoration.classNames);
  wrap.classList.toggle('selected', selected);
  wrap.classList.toggle('in-basket', inBasket);
  if (decoration.isGhost) wrap.style.setProperty('--map-pin-ghost-opacity', String(decoration.opacity));

  if (selected) {
    const pulse = document.createElement('span');
    pulse.className = 'map-pin-pulse';
    pulse.style.backgroundColor = visual.color;
    wrap.append(pulse);
  }

  const head = document.createElement('span');
  head.className = 'map-pin-head';
  head.style.backgroundColor = background;
  head.innerHTML = buildMarkerSvgHtml(visual.iconKey, selected ? 16 : 14);
  if (decoration.pinnedRing.visible) {
    head.style.setProperty('--map-pin-ring', decoration.pinnedRing.ringColor);
    head.style.setProperty('--map-pin-glow', decoration.pinnedRing.glowColor);
  }
  if (inBasket) {
    const pip = document.createElement('span');
    pip.className = 'map-pin-basket-pip';
    head.append(pip);
  }
  const badges = [
    ['visited', decoration.visitedBadge],
    ['blocked', decoration.blockedIndicator],
  ] as const;
  for (const [kind, badge] of badges) {
    if (!badge.visible) continue;
    const element = document.createElement('span');
    element.className = 'map-pin-status ' + kind;
    element.style.color = badge.color;
    element.style.backgroundColor = badge.bgColor;
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', badge.label);
    element.innerHTML = `<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${badge.svgPath}</svg>`;
    head.append(element);
  }

  const tip = document.createElement('span');
  tip.className = 'map-pin-tip';
  tip.style.borderTopColor = background;
  const label = document.createElement('span');
  label.className = 'map-pin-label ' + (selected ? 'selected' : 'amap-hover-label');
  label.textContent = place.name;
  wrap.append(head, tip, label);
  return wrap;
}
