// SPDX-License-Identifier: AGPL-3.0-only
export const ONBOARDING_STORAGE_KEY = 'cocodot-onboarding-v1';
export const ONBOARDING_DELAY_MS = 450;

export type OnboardingStatus = 'completed' | 'skipped';
export type OnboardingMobileSnap = 'collapsed' | 'half';

type OnboardingAnchor = 'map-controls' | 'add-place' | 'search-home' | 'settings';

interface OnboardingStep {
  anchor: OnboardingAnchor;
  mobileSnap: OnboardingMobileSnap;
  title: string;
  description: string;
  mobileDescription?: string;
}

export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    anchor: 'map-controls',
    mobileSnap: 'collapsed',
    title: '底图、定位与空域参考',
    description: '默认加载开源矢量底图，在这里切换图层、定位或查飞行空域。配置高德 Key 后可用国内高清路网和地点搜索。',
  },
  {
    anchor: 'add-place',
    mobileSnap: 'half',
    title: '一键收藏地点',
    description: '点「+」可用高德搜索地点，或在地图上手动选点。手机端也能粘贴小红书或地图链接，点「联网识别」快速建卡。',
    mobileDescription: '点「+」可用高德搜索地点，或在地图上手动选点。也能粘贴小红书或地图链接，点「联网识别」快速建卡。',
  },
  {
    anchor: 'search-home',
    mobileSnap: 'collapsed',
    title: '搜索、收藏与行程规划',
    description: '从顶栏搜索、按分类筛选，或把常用地点置顶。把顺路的地点加入「待规划」，就能一起算路线。',
    mobileDescription: '上滑抽屉，可按分类筛选和置顶常用地点。把顺路的地点加入「待规划」，就能一起算路线。',
  },
  {
    anchor: 'settings',
    mobileSnap: 'half',
    title: '设置、高德 Key 与备份',
    description: '在这里配置高德 JS Key、切换主题或液态玻璃，以及导出完整 ZIP 备份。可从「设置 → 支持」随时重看这份指引。',
  },
];

export function readOnboardingStatus(): OnboardingStatus | null {
  try {
    const status = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
    return status === 'completed' || status === 'skipped' ? status : null;
  } catch {
    return null;
  }
}

export function writeOnboardingStatus(status: OnboardingStatus): void {
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, status);
  } catch {
    // App state still suppresses the tour for this session.
  }
}

export function canAutoStartOnboarding({
  authState,
  earthDiveActive,
  overlayOpen,
  alreadyShown,
}: {
  authState: 'checking' | 'unauthenticated' | 'authenticated';
  earthDiveActive: boolean;
  overlayOpen: boolean;
  alreadyShown: boolean;
}): boolean {
  return authState === 'authenticated' && !earthDiveActive && !overlayOpen && !alreadyShown;
}

export interface TourRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TourSpotlight extends TourRect {
  radius: number;
}

interface TourInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

type PlacementSide = 'top' | 'bottom' | 'left' | 'right';

export type TourPlacement = Pick<TourRect, 'x' | 'y'> & (
  | { side: 'center' }
  | { side: PlacementSide; arrowOffset: number }
);

const VIEWPORT_GUTTER = 12;
const SPOTLIGHT_PADDING = 7;
const CARD_GAP = 14;
const ARROW_INSET = 24;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function getTourBounds(viewport: TourRect, safeArea: TourInsets): TourRect {
  return {
    x: viewport.x + safeArea.left + VIEWPORT_GUTTER,
    y: viewport.y + safeArea.top + VIEWPORT_GUTTER,
    width: Math.max(0, viewport.width - safeArea.left - safeArea.right - 2 * VIEWPORT_GUTTER),
    height: Math.max(0, viewport.height - safeArea.top - safeArea.bottom - 2 * VIEWPORT_GUTTER),
  };
}

export function getTourSpotlight(
  targets: readonly TourSpotlight[],
  viewport: TourRect,
): TourSpotlight | null {
  const viewportRight = viewport.x + viewport.width;
  const viewportBottom = viewport.y + viewport.height;
  const visible = targets.filter(({ x, y, width, height }) =>
    width > 0 && height > 0 &&
    x < viewportRight && x + width > viewport.x &&
    y < viewportBottom && y + height > viewport.y,
  );
  if (visible.length === 0) return null;

  const x = Math.max(viewport.x, Math.min(...visible.map((rect) => rect.x)) - SPOTLIGHT_PADDING);
  const y = Math.max(viewport.y, Math.min(...visible.map((rect) => rect.y)) - SPOTLIGHT_PADDING);
  const right = Math.min(
    viewportRight,
    Math.max(...visible.map((rect) => rect.x + rect.width)) + SPOTLIGHT_PADDING,
  );
  const bottom = Math.min(
    viewportBottom,
    Math.max(...visible.map((rect) => rect.y + rect.height)) + SPOTLIGHT_PADDING,
  );
  const width = right - x;
  const height = bottom - y;
  const radius = Math.min(
    width / 2,
    height / 2,
    Math.max(...visible.map((rect) => rect.radius)) + SPOTLIGHT_PADDING,
  );

  return { x, y, width, height, radius };
}

export function measureTourAnchor(anchor: OnboardingAnchor, viewport: TourRect): TourSpotlight | null {
  const elements = document.querySelectorAll<HTMLElement>('[data-tour="' + anchor + '"]');
  const targets: TourSpotlight[] = [];
  for (const element of elements) {
    const style = getComputedStyle(element);
    if (
      style.visibility !== 'visible' ||
      Number(style.opacity) === 0 ||
      element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false
    ) {
      continue;
    }
    const { x, y, width, height } = element.getBoundingClientRect();
    const corner = style.borderTopLeftRadius;
    const value = Number.parseFloat(corner);
    const limit = Math.min(width, height) / 2;
    const radius = corner.endsWith('%') ? Math.min(width, height) * value / 100 : value;
    targets.push({ x, y, width, height, radius: Math.min(radius, limit) });
  }
  return getTourSpotlight(targets, viewport);
}

export function placeTourCard(
  bounds: TourRect,
  size: Pick<TourRect, 'width' | 'height'>,
  spotlight: TourSpotlight | null,
): TourPlacement {
  const width = Math.min(size.width, bounds.width);
  const height = Math.min(size.height, bounds.height);
  const maxX = bounds.x + bounds.width - width;
  const maxY = bounds.y + bounds.height - height;
  const centered: TourPlacement = {
    x: (bounds.x + maxX) / 2,
    y: (bounds.y + maxY) / 2,
    side: 'center',
  };
  if (!spotlight) return centered;

  const targetX = spotlight.x + spotlight.width / 2;
  const targetY = spotlight.y + spotlight.height / 2;
  const alignX = clamp(targetX - width / 2, bounds.x, maxX);
  const alignY = clamp(targetY - height / 2, bounds.y, maxY);
  const top = spotlight.y - CARD_GAP - height;
  const bottom = spotlight.y + spotlight.height + CARD_GAP;
  const left = spotlight.x - CARD_GAP - width;
  const right = spotlight.x + spotlight.width + CARD_GAP;
  const above = { x: alignX, y: top, side: 'top', space: top - bounds.y } as const;
  const below = { x: alignX, y: bottom, side: 'bottom', space: maxY - bottom } as const;
  const before = { x: left, y: alignY, side: 'left', space: left - bounds.x } as const;
  const after = { x: right, y: alignY, side: 'right', space: maxX - right } as const;
  const verticalFit = above.space >= below.space ? above : below;
  const horizontalFit = before.space >= after.space ? before : after;
  const { x, y, side, space } = verticalFit.space >= 0 ? verticalFit : horizontalFit;
  if (space < 0) return centered;
  const vertical = side === 'top' || side === 'bottom';
  const length = vertical ? width : height;
  const arrowInset = Math.min(ARROW_INSET, length / 2);
  const arrowOffset = clamp(vertical ? targetX - x : targetY - y, arrowInset, length - arrowInset);
  return { x, y, side, arrowOffset };
}
