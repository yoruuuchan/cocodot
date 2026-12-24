// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DraftCandidatePickerSurface,
  formatCandidateAddress,
} from '../src/components/DraftCandidatePickerSheet';
import type { McpPoiCandidate } from '../src/local/amapMcp';

const SAMPLE_OPTIONS: McpPoiCandidate[] = [
  {
    providerId: 'poi-1',
    name: '上海M50创意园',
    address: '莫干山路50号',
    province: '上海市',
    city: '上海市',
    district: '普陀区',
    adcode: '310107',
    type: '科教文化服务',
    distanceMeters: null,
    coordinate: { lng: 121.4485, lat: 31.2481, coordinateSystem: 'WGS84' },
    amapCoordinate: { lng: 121.453, lat: 31.2462, coordinateSystem: 'GCJ02' },
  },
  {
    providerId: 'poi-2',
    name: 'M50创意园(莫干山路店)0号楼',
    address: '上海市普陀区莫干山路50号',
    province: '上海市',
    city: '上海市',
    district: '普陀区',
    adcode: '310107',
    type: '商务住宅',
    distanceMeters: null,
    coordinate: { lng: 121.4487, lat: 31.2483, coordinateSystem: 'WGS84' },
    amapCoordinate: { lng: 121.4532, lat: 31.2464, coordinateSystem: 'GCJ02' },
  },
];

describe('DraftCandidatePickerSheet · Apple liquid-glass AMap candidate picker', () => {
  it('formats candidate address cleanly without repeating city/district prefixes', () => {
    expect(formatCandidateAddress(SAMPLE_OPTIONS[0])).toBe('上海市 · 普陀区 · 莫干山路50号');
    expect(formatCandidateAddress(SAMPLE_OPTIONS[1])).toBe('上海市普陀区莫干山路50号');
    expect(
      formatCandidateAddress({
        name: '手动选点',
        coordinate: { lng: 121.448512, lat: 31.248123, coordinateSystem: 'WGS84' },
      }),
    ).toBe('121.44851, 31.24812');
  });

  it('renders structured two-line options, reference clue, selected checkmark, and clear action without native <select>', () => {
    const html = renderToStaticMarkup(
      createElement(DraftCandidatePickerSurface, {
        draftName: 'M50创意园',
        clue: '上海 · 普陀区莫干山路50号',
        options: SAMPLE_OPTIONS,
        selectedPoi: SAMPLE_OPTIONS[0],
        isMobile: true,
        reduceMotion: true,
        titleId: 'picker-title',
        descId: 'picker-desc',
        onSelect: () => {},
        onClear: () => {},
        onClose: () => {},
      }),
    );

    expect(html).not.toContain('<select');
    expect(html).toContain('选择高德位置');
    expect(html).toContain('「M50创意园」 · 共 2 个候选');
    expect(html).toContain('参考线索：上海 · 普陀区莫干山路50号');
    expect(html).toContain('role="listbox"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('上海M50创意园');
    expect(html).toContain('上海市 · 普陀区 · 莫干山路50号');
    expect(html).toContain('暂不选用高德结果');
    expect(html).toContain('取消');
  });

  it('removes native <select> from DraftReviewList and keeps akari/yoru/matte/reduced-motion CSS parity', () => {
    const reviewSrc = readFileSync(
      new URL('../src/components/DraftReviewList.tsx', import.meta.url),
      'utf8',
    );
    const cssSrc = readFileSync(
      new URL('../src/styles/draft-inbox.css', import.meta.url),
      'utf8',
    );

    expect(reviewSrc).not.toContain('<select');
    expect(reviewSrc).toContain('DraftCandidatePickerSheet');
    expect(reviewSrc).toContain('v14-apple-check-circle');
    expect(cssSrc).toContain("[data-theme='yoru']");
    expect(cssSrc).toContain("[data-glass-enabled='false']");
    expect(cssSrc).toContain('@media (hover: hover) and (pointer: fine)');
    expect(cssSrc).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
