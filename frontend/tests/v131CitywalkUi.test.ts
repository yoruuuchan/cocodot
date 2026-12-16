// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceSummary } from '../src/api/types';
import {
  AMAP_PRIVACY_POLICY_URL,
  AmapKeyGuideModal,
} from '../src/components/AmapKeyGuideModal';
import {
  findDuplicateExistingPlace,
  formatBatchImportSummary,
  GuideBatchImportSheet,
} from '../src/components/GuideBatchImportSheet';
import { resolveAmapMapStyle } from '../src/components/MapCanvas/AmapView';
import {
  CitywalkPlannerSheet,
  formatMcpTraceBadge,
} from '../src/components/routes/CitywalkPlannerSheet';
import { SettingsAiSection } from '../src/components/SettingsModal';
import {
  clearLocalAiConfig,
  fetchAvailableAiModels,
  parseAiModelsPayload,
  sanitizeAiBaseUrl,
  saveLocalAiConfig,
} from '../src/local/aiConfig';
import { installMemoryLocalStorage } from './testHelpers';

function stubBrowserEnv() {
  const storage = installMemoryLocalStorage();
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
  return storage;
}

const SAMPLE_PLACE: PlaceSummary = {
  id: 'place-1',
  name: '山城巷',
  coordinate: { lng: 106.567, lat: 29.553, coordinateSystem: 'WGS84' },
  amapCoordinate: { lng: 106.571, lat: 29.55, coordinateSystem: 'GCJ02' },
  address: '重庆市渝中区中兴路',
  category: '城市景观',
  tags: ['老街', '日落'],
  status: 'want_to_go',
  accessStatus: 'open',
  accessInfoDate: null,
  imageCount: 0,
  coverImageUrl: null,
  updatedAt: '2026-12-14T00:00:00Z',
};

describe('v1.3.1 AMap approval number & native style regression', () => {
  it('uses native amap://styles/normal in akari light mode while keeping yoru and FPV 3D dark styles', () => {
    expect(resolveAmapMapStyle('akari', false)).toBe('amap://styles/normal');
    expect(resolveAmapMapStyle('yoru', false)).toBe('amap://styles/darkblue');
    expect(resolveAmapMapStyle('akari', true)).toBe('amap://styles/dark');
    expect(resolveAmapMapStyle('yoru', true)).toBe('amap://styles/dark');
  });

  it('keeps AMap logo and copyright nowrap and lifted above mobile gesture bar', () => {
    const css = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
    expect(css).toContain('white-space: nowrap;');
    expect(css).toContain('bottom: max(12px, calc(env(safe-area-inset-bottom, 0px) * 0.6)) !important;');
  });
});

describe('v1.3.1 AMap key guide & AI settings UI', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    clearLocalAiConfig();
    vi.unstubAllGlobals();
  });

  it('shows in-app privacy link and clickable AMap privacy policy URL in AmapKeyGuideModal', () => {
    const html = renderToStaticMarkup(
      createElement(AmapKeyGuideModal, {
        open: true,
        isMobile: true,
        mapConfig: null,
        onOpenPrivacy: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain('《隐私说明》');
    expect(html).toContain(AMAP_PRIVACY_POLICY_URL);
    expect(html).toContain('《高德地图开放平台隐私权政策》');

    const source = readFileSync(
      new URL('../src/components/AmapKeyGuideModal.tsx', import.meta.url),
      'utf8',
    );
    expect(source).toContain('可选 · 解锁高德 MCP 天气与周边');
    expect(source).not.toContain('仅安卓端');
  });

  it('renders SettingsAiSection with masked API key by default, model fetch button, and padded intro', () => {
    const html = renderToStaticMarkup(createElement(SettingsAiSection, {}));
    expect(html).toContain('不填也能用攻略拆店和高德 MCP 排程');
    expect(html).toContain('type="password"');
    expect(html).toContain('显示 API Key');
    expect(html).toContain('拉取模型');
    expect(html).toContain('保存');
    expect(html).toContain('清空');

    const css = readFileSync(new URL('../src/styles/v13-citywalk.css', import.meta.url), 'utf8');
    expect(css).toContain('padding: 12px 16px 14px;');
    expect(css).toContain('line-height: 1.65;');
  });

  it('parses and fetches OpenAI-compatible /models lists cleanly without leaking API keys', async () => {
    expect(sanitizeAiBaseUrl('https://api.deepseek.com/v1/models')).toBe('https://api.deepseek.com/v1');
    expect(
      parseAiModelsPayload({
        data: [{ id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }, { id: 'deepseek-chat' }],
      }),
    ).toEqual(['deepseek-chat', 'deepseek-reasoner']);
    expect(
      parseAiModelsPayload({
        models: [{ name: 'models/gemini-2.5-flash' }, { id: 'gpt-4o-mini' }],
      }),
    ).toEqual(['gemini-2.5-flash', 'gpt-4o-mini']);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const models = await fetchAvailableAiModels({
      baseUrl: 'https://api.deepseek.com/v1/',
      apiKey: 'sk-test-secret-key',
    });
    expect(models).toEqual(['deepseek-chat', 'deepseek-reasoner']);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.deepseek.com/v1/models',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-test-secret-key',
        }),
      }),
    );
  });

  it('displays masked preview when local AI config is saved without leaking full secret in status badge', () => {
    saveLocalAiConfig({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-demo-secret-key-9876',
      model: 'gpt-4o-mini',
    });
    const html = renderToStaticMarkup(createElement(SettingsAiSection, {}));
    expect(html).toContain('已配置个人模型接口');
    expect(html).toContain('sk-d••••9876');
    expect(html).toContain('type="password"');
  });
});

describe('v1.3.1 GuideBatchImportSheet & CitywalkPlannerSheet UI', () => {
  beforeEach(() => {
    stubBrowserEnv();
  });

  afterEach(() => {
    clearLocalAiConfig();
    vi.unstubAllGlobals();
  });

  it('renders GuideBatchImportSheet without AI switch when no local AI config exists', () => {
    const html = renderToStaticMarkup(
      createElement(GuideBatchImportSheet, {
        open: true,
        isMobile: true,
        mapConfig: null,
        existingPlaces: [SAMPLE_PLACE],
        onImported: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain('整篇攻略批量拆店');
    expect(html).toContain('复制外部 AI 提示词');
    expect(html).toContain('拆解店铺');
    expect(html).not.toContain('用 AI 精细拆解');
  });

  it('reveals explicit AI parse toggle in GuideBatchImportSheet only when local AI config is present', () => {
    saveLocalAiConfig({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test-token-1234',
      model: 'gpt-4o-mini',
    });
    const html = renderToStaticMarkup(
      createElement(GuideBatchImportSheet, {
        open: true,
        isMobile: false,
        mapConfig: null,
        existingPlaces: [SAMPLE_PLACE],
        onImported: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain('用 AI 精细拆解');
    expect(html).toContain('aria-checked="false"');
  });

  it('detects duplicate places by name or <80m distance and formats batch import summary', () => {
    expect(findDuplicateExistingPlace(null, '山城巷', [SAMPLE_PLACE])?.id).toBe('place-1');
    expect(
      findDuplicateExistingPlace(
        {
          providerId: 'poi-1',
          name: '不同名字但同位置',
          address: null,
          province: null,
          city: null,
          district: null,
          adcode: null,
          type: null,
          distanceMeters: null,
          coordinate: { lng: 106.5671, lat: 29.5531, coordinateSystem: 'WGS84' },
          amapCoordinate: { lng: 106.5711, lat: 29.5501, coordinateSystem: 'GCJ02' },
        },
        '新咖啡店',
        [SAMPLE_PLACE],
      )?.id,
    ).toBe('place-1');

    expect(
      formatBatchImportSummary({ created: 3, skippedDuplicate: 1, failed: 0 }),
    ).toBe('已批量存入 3 个地点，自动跳过 1 个重复地点');
  });

  it('renders CitywalkPlannerSheet controls and honestly labels MCP trace badges', () => {
    const html = renderToStaticMarkup(
      createElement(CitywalkPlannerSheet, {
        open: true,
        isMobile: true,
        places: [SAMPLE_PLACE],
        initialMode: 'walking',
        origin: null,
        onApplyPlan: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain('Citywalk 灵感排程');
    expect(html).toContain('步行');
    expect(html).toContain('公交地铁');
    expect(html).toContain('驾车');
    expect(html).toContain('顺手找周边好店（高德 MCP）');
    expect(html).toContain('生成顺路行程');

    expect(
      formatMcpTraceBadge({
        tool: 'maps_weather',
        summary: 'ok',
        ok: true,
        elapsedMs: 120,
        source: 'amap-mcp',
      }),
    ).toEqual({ label: '高德 MCP · 实时天气', tone: 'mcp' });

    expect(
      formatMcpTraceBadge({
        tool: 'maps_around_search',
        summary: 'failed',
        ok: false,
        elapsedMs: 50,
        source: 'amap-mcp',
      }),
    ).toEqual({ label: '高德 MCP · 周边发现（未命中）', tone: 'error' });

    expect(
      formatMcpTraceBadge({
        tool: 'maps_text_search',
        summary: 'fallback',
        ok: true,
        elapsedMs: 80,
        source: 'amap-fallback',
      }),
    ).toEqual({ label: '高德回退 · 地点检索', tone: 'fallback' });
  });
});
