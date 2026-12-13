// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, PLACE_STATUS_ORDER, type PlaceStatus } from '../src/api/types';
import { resolveCategoryBadgeStyle } from '../src/components/CategoryBadge';
import {
  buildMarkerSvgHtml,
  getMarkerIconKey,
  getMarkerVisual,
  resolvePlaceCategoryVisual,
  resolvePlaceStatusDecoration,
} from '../src/components/MapCanvas/markerStyle';

describe('unified marker palette and exploration status decorations (OPT-06)', () => {
  it('keeps CategoryBadge and map markerStyle 100% color-identical across all categories and statuses', () => {
    const sampleCategories: Array<string | null | undefined> = [
      ...DEFAULT_CATEGORIES,
      '废墟',
      '老厂房',
      '咖啡店',
      '山水峡谷',
      '城市景观',
      '摄影机位',
      '美术展览',
      '工业博物馆',
      null,
      undefined,
      '',
    ];

    for (const status of PLACE_STATUS_ORDER) {
      for (const category of sampleCategories) {
        const marker = getMarkerVisual(category, status);
        const badge = resolveCategoryBadgeStyle(category, status);
        const unified = resolvePlaceCategoryVisual(category, status);

        expect(marker.color).toBe(badge.color);
        expect(marker.softBg).toBe(badge.softBg);
        expect(marker.color).toBe(unified.color);
        expect(marker.iconKey).toBe(unified.iconKey);
        expect(marker.svgPath).toBe(unified.svgPath);
        expect(getMarkerIconKey(category)).toBe(unified.iconKey);
      }
    }
  });

  it('gives distinct colors and icons to ruins, industrial factories, nature, parks, photography, museums, exhibitions, and cafes', () => {
    const ruin = resolvePlaceCategoryVisual('废墟');
    const factory = resolvePlaceCategoryVisual('工业遗址');
    const building = resolvePlaceCategoryVisual('建筑');
    const park = resolvePlaceCategoryVisual('公园');
    const mountain = resolvePlaceCategoryVisual('自然景观');
    const camera = resolvePlaceCategoryVisual('摄影点');
    const museum = resolvePlaceCategoryVisual('博物馆');
    const exhibition = resolvePlaceCategoryVisual('展览');
    const cafe = resolvePlaceCategoryVisual('咖啡店');
    const fallback = resolvePlaceCategoryVisual('其他');

    expect(ruin.kind).toBe('ruin');
    expect(ruin.iconKey).toBe('ruin');
    expect(factory.kind).toBe('factory');
    expect(factory.iconKey).toBe('factory');
    expect(ruin.color).not.toBe(factory.color);

    expect(building.kind).toBe('building');
    expect(park.kind).toBe('trees');
    expect(mountain.kind).toBe('mountain');
    expect(camera.kind).toBe('camera');
    expect(museum.kind).toBe('landmark');
    expect(exhibition.kind).toBe('frame');
    expect(cafe.kind).toBe('store');
    expect(fallback.kind).toBe('pin');
    expect(fallback.iconKey).toBe('map-pin');

    // Backward-compatible buildMarkerSvgHtml renders valid SVG for every icon key including ruin
    for (const item of [ruin, factory, building, park, mountain, camera, museum, exhibition, cafe, fallback]) {
      const html = buildMarkerSvgHtml(item.iconKey, 16);
      expect(html).toContain('<svg ');
      expect(html).toContain('width="16"');
      expect(html).toContain(item.svgPath);
    }
  });

  it('produces accurate visual decoration metadata for visited, closed/blocked, on_hold, and pinned states', () => {
    const neutral = resolvePlaceStatusDecoration('want_to_go', 'allowed', false);
    expect(neutral.opacity).toBe(1);
    expect(neutral.isGhost).toBe(false);
    expect(neutral.visitedBadge.visible).toBe(false);
    expect(neutral.blockedIndicator.visible).toBe(false);
    expect(neutral.pinnedRing.visible).toBe(false);
    expect(neutral.ringColor).toBeNull();
    expect(neutral.classNames).toEqual([]);

    // 1. visited -> restrained checkmark micro-badge
    const visited = resolvePlaceStatusDecoration('visited', 'allowed', false);
    expect(visited.visitedBadge.visible).toBe(true);
    expect(visited.visitedBadge.svgPath).toContain('M20 6');
    expect(visited.opacity).toBe(1);
    expect(visited.classNames).toContain('is-visited');

    // 2. accessStatus === 'closed' / 'blocked' / '禁行' -> red slash/ban micro-dot
    for (const blockedAccess of ['closed', 'blocked', '禁行'] as const) {
      const blocked = resolvePlaceStatusDecoration('want_to_go', blockedAccess, false);
      expect(blocked.blockedIndicator.visible).toBe(true);
      expect(blocked.blockedIndicator.bgColor).toMatch(/^#/);
      expect(blocked.blockedIndicator.svgPath).toContain('circle');
      expect(blocked.classNames).toContain('is-blocked');
    }

    // 3. on_hold -> semi-transparent ghost state
    const onHold = resolvePlaceStatusDecoration('on_hold', 'unknown', false);
    expect(onHold.isGhost).toBe(true);
    expect(onHold.opacity).toBeLessThan(0.75);
    expect(onHold.opacity).toBeGreaterThan(0.3);
    expect(onHold.classNames).toContain('is-on-hold');

    // 4. pinned -> warm gold micro-ring
    const pinned = resolvePlaceStatusDecoration('want_to_go', 'allowed', true);
    expect(pinned.pinnedRing.visible).toBe(true);
    expect(pinned.ringColor).toBe(pinned.pinnedRing.ringColor);
    expect(pinned.ringColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(pinned.classNames).toContain('is-pinned');

    // Combined states compose cleanly without overriding each other
    const combined = resolvePlaceStatusDecoration('visited' as PlaceStatus, 'closed', true);
    expect(combined.visitedBadge.visible).toBe(true);
    expect(combined.blockedIndicator.visible).toBe(true);
    expect(combined.pinnedRing.visible).toBe(true);
    expect(combined.classNames).toEqual(['is-visited', 'is-blocked', 'is-pinned']);
  });
});
