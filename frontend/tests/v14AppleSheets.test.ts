// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FolderOpen } from 'lucide-react';
import type { PlaceImage } from '../src/api/types';
import { AppleDisclosure } from '../src/components/AppleDisclosure';
import { AppleEmptyState } from '../src/components/AppleEmptyState';
import { FeedbackSheet } from '../src/components/FeedbackSheet';
import { ImageLightbox } from '../src/components/ImageLightbox';
import { LibraryPanel } from '../src/components/LibraryPanel';
import { SettingsModal } from '../src/components/SettingsModal';
import { ToastStack } from '../src/components/ToastStack';
import {
  GlassConfirmDialogSurface,
  resolveConfirmPresentation,
} from '../src/components/glass/GlassConfirmDialog';
import { GlassMenu } from '../src/components/glass/GlassMenu';
import {
  computeScrimFadeAlpha,
  computeSheetDragOffset,
  shouldDismissSheet,
} from '../src/components/mobile/useDismissibleSheet';
import { installMemoryLocalStorage } from './testHelpers';

describe('v1.4 Track A · useDismissibleSheet thresholds and sheet adoption', () => {
  it('evaluates pull distance and flick velocity thresholds accurately', () => {
    expect(shouldDismissSheet(0, 0)).toBe(false);
    expect(shouldDismissSheet(-24, 0.8)).toBe(false);
    expect(shouldDismissSheet(95, 0.2)).toBe(false);
    expect(shouldDismissSheet(96, 0)).toBe(true);
    expect(shouldDismissSheet(140, -0.1)).toBe(true);
    expect(shouldDismissSheet(32, 0.46)).toBe(true);
    expect(shouldDismissSheet(32, 0.44)).toBe(false);
    expect(shouldDismissSheet(6, 0.8)).toBe(false);
  });

  it('follows downward drags 1:1, applies rubber-band upward, and respects reduced motion', () => {
    expect(computeSheetDragOffset(48, false)).toBe(48);
    expect(computeSheetDragOffset(48, true)).toBe(48);

    const rubber = computeSheetDragOffset(-80, false);
    expect(rubber).toBeLessThan(0);
    expect(rubber).toBeGreaterThan(-24);

    expect(computeSheetDragOffset(-80, true)).toBe(0);
  });

  it('fades scrim opacity linearly with downward offset', () => {
    expect(computeScrimFadeAlpha(-10)).toBe(1);
    expect(computeScrimFadeAlpha(0)).toBe(1);
    expect(computeScrimFadeAlpha(160)).toBeCloseTo(0.5, 4);
    expect(computeScrimFadeAlpha(400)).toBe(0);
  });

  it('wires useDismissibleSheet into all 11 mobile sheets', () => {
    const sheetPaths = [
      '../src/components/SettingsModal.tsx',
      '../src/components/FilterPopover.tsx',
      '../src/components/LibraryPanel.tsx',
      '../src/components/mobile/MobileAddPlaceSheet.tsx',
      '../src/components/mobile/PinPlacesSheet.tsx',
      '../src/components/PlaceFormSheet.tsx',
      '../src/components/AmapKeyGuideModal.tsx',
      '../src/components/FeedbackSheet.tsx',
      '../src/components/ShareCardSheet.tsx',
      '../src/components/GuideBatchImportSheet.tsx',
      '../src/components/routes/CitywalkPlannerSheet.tsx',
    ];
    for (const rel of sheetPaths) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
      expect(src, `${rel} should use useDismissibleSheet`).toContain('useDismissibleSheet');
      expect(src, `${rel} should wire grabberProps`).toContain('grabberProps');
    }
  });
});

describe('v1.4 Track A · AppleDisclosure & SettingsModal navigation', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it('renders SSR-safe AppleDisclosure without native <details>', () => {
    const closedHtml = renderToStaticMarkup(
      createElement(
        AppleDisclosure,
        { title: 'GNU AGPL-3.0 许可证', open: false },
        createElement('p', null, '许可正文内容'),
      ),
    );
    expect(closedHtml).not.toContain('<details');
    expect(closedHtml).toContain('aria-expanded="false"');
    expect(closedHtml).toContain('data-open="false"');
    expect(closedHtml).not.toContain('许可正文内容');

    const openHtml = renderToStaticMarkup(
      createElement(
        AppleDisclosure,
        { title: '隐私政策', subtitle: '本地离线优先', open: true },
        createElement('p', null, '隐私正文内容'),
      ),
    );
    expect(openHtml).not.toContain('<details');
    expect(openHtml).toContain('aria-expanded="true"');
    expect(openHtml).toContain('data-open="true"');
    expect(openHtml).toContain('v14-disclosure-chev is-open');
    expect(openHtml).toContain('隐私正文内容');
  });

  it('eliminates native <details> in SettingsModal and uses NavigationStack headers', () => {
    const settingsSrc = readFileSync(new URL('../src/components/SettingsModal.tsx', import.meta.url), 'utf8');
    expect(settingsSrc).not.toContain('<details');
    expect(settingsSrc).toContain('AppleDisclosure');
    expect(settingsSrc).toContain('v14-settings-nav-head');

    const rootHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        mapConfig: null,
        onRestored: async () => {},
        onGeoJsonImported: async () => {},
        onReplayOnboarding: () => {},
        onLogout: async () => {},
        onClose: () => {},
      }),
    );
    expect(rootHtml).toContain('v14-settings-large-title');
    expect(rootHtml).toContain('v14-sheet-grabber');
    expect(rootHtml).toContain('data-subpage="false"');

    const aboutHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        mapConfig: null,
        initialPage: 'about',
        onRestored: async () => {},
        onGeoJsonImported: async () => {},
        onReplayOnboarding: () => {},
        onLogout: async () => {},
        onClose: () => {},
      }),
    );
    expect(aboutHtml).toContain('data-subpage="true"');
    expect(aboutHtml).toContain('settings-back-btn');
    expect(aboutHtml).toContain('v14-disclosure');
    expect(aboutHtml).not.toContain('<details');
  });

  it('removes decorative Mail icon in FeedbackSheet and adds POI shimmer skeleton in MobileAddPlaceSheet', () => {
    const feedbackSrc = readFileSync(new URL('../src/components/FeedbackSheet.tsx', import.meta.url), 'utf8');
    expect(feedbackSrc).not.toContain('<Mail');

    const feedbackHtml = renderToStaticMarkup(
      createElement(FeedbackSheet, {
        open: true,
        isMobile: true,
        onClose: () => {},
      }),
    );
    expect(feedbackHtml).toContain('v14-sheet-grabber');
    expect(feedbackHtml).toContain('报告问题');

    const addSrc = readFileSync(
      new URL('../src/components/mobile/MobileAddPlaceSheet.tsx', import.meta.url),
      'utf8',
    );
    expect(addSrc).toContain('v14-poi-skeleton-list');
    expect(addSrc).toContain('v14-add-nav-stage');
  });
});

describe('v1.4 Track A · AppleEmptyState & LibraryPanel Apple checkmark', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it('renders AppleEmptyState with icon, title, description, and optional action button', () => {
    const html = renderToStaticMarkup(
      createElement(AppleEmptyState, {
        icon: createElement(FolderOpen, { size: 40, strokeWidth: 1.45 }),
        title: '暂无地点合集',
        description: '整理收藏地点以便快速筛选',
        actionLabel: '新建合集',
        onAction: () => {},
      }),
    );
    expect(html).toContain('v14-empty-state');
    expect(html).toContain('v14-empty-ico');
    expect(html).toContain('暂无地点合集');
    expect(html).toContain('整理收藏地点以便快速筛选');
    expect(html).toContain('新建合集');
  });

  it('eliminates native checkbox in LibraryPanel and lands AppleEmptyState in LibraryPanel & PinPlacesSheet', () => {
    const libSrc = readFileSync(new URL('../src/components/LibraryPanel.tsx', import.meta.url), 'utf8');
    const pinSrc = readFileSync(new URL('../src/components/mobile/PinPlacesSheet.tsx', import.meta.url), 'utf8');

    expect(libSrc).not.toContain('type="checkbox"');
    expect(libSrc).toContain('v14-apple-check-circle');
    expect(libSrc).toContain('role="checkbox"');
    expect(libSrc).toContain('AppleEmptyState');
    expect(pinSrc).toContain('AppleEmptyState');

    const emptyLibHtml = renderToStaticMarkup(
      createElement(LibraryPanel, {
        section: 'collections',
        isMobile: true,
        pickingOnMap: false,
        places: [],
        collections: [],
        onSectionChange: () => {},
        onCollectionsChange: () => {},
        onBrowseCollection: () => {},
        onPickOnMap: () => {},
        onClose: () => {},
      }),
    );
    expect(emptyLibHtml).toContain('v14-empty-state');
    expect(emptyLibHtml).toContain('暂无地点合集');
    expect(emptyLibHtml).toContain('v14-sheet-grabber');
  });
});

describe('v1.4 Track A · ToastStack, ImageLightbox, GlassConfirmDialog, GlassMenu', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders ToastStack with semantic icons and omits close button when no action is present', () => {
    const html = renderToStaticMarkup(
      createElement(ToastStack, {
        toasts: [
          { id: 't-ok', text: '已保存地点', tone: 'ok' },
          { id: 't-info', text: '已复制坐标', tone: 'info' },
          {
            id: 't-err',
            text: '已删除地点',
            tone: 'error',
            actionLabel: '撤销',
            onAction: () => {},
          },
        ],
        onDismiss: () => {},
      }),
    );
    expect(html).not.toContain('ya-dot');
    expect(html).toContain('v14-toast-pill');
    expect(html).toContain('v14-toast-icon is-ok');
    expect(html).toContain('v14-toast-icon is-info');
    expect(html).toContain('v14-toast-icon is-error');
    // Only the actionable toast carries the action pill and close button
    expect(html.match(/class="toast-action"/g)).toHaveLength(1);
    expect(html.match(/class="toast-close"/g)).toHaveLength(1);
  });

  it('renders ImageLightbox with dark glass circular buttons and dot indicators for multi-image sets', () => {
    const imgs: PlaceImage[] = [
      { id: 'img-1', url: 'https://example.com/1.jpg', width: 1200, height: 900, byteSize: 204800, sortOrder: 0, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'img-2', url: 'https://example.com/2.jpg', width: 1200, height: 900, byteSize: 184320, sortOrder: 1, createdAt: '2026-12-01T00:00:00Z' },
    ];
    const multiHtml = renderToStaticMarkup(
      createElement(ImageLightbox, {
        placeName: '白象居',
        images: imgs,
        index: 0,
        onIndexChange: () => {},
        onClose: () => {},
        onDelete: () => {},
      }),
    );
    expect(multiHtml).toContain('v14-lb-glass-btn');
    expect(multiHtml).toContain('v14-lb-dots');
    expect(multiHtml.match(/class="v14-lb-dot\b/g)).toHaveLength(2);

    const singleHtml = renderToStaticMarkup(
      createElement(ImageLightbox, {
        placeName: '白象居',
        images: [imgs[0]],
        index: 0,
        onIndexChange: () => {},
        onClose: () => {},
        onDelete: () => {},
      }),
    );
    expect(singleHtml).not.toContain('v14-lb-dots');
  });

  it('resolves GlassConfirmDialog presentation and renders iOS bottom Action Sheet vs centered Alert', () => {
    expect(resolveConfirmPresentation('auto', 'danger', true)).toBe('sheet');
    expect(resolveConfirmPresentation('auto', 'danger', false)).toBe('alert');
    expect(resolveConfirmPresentation('auto', 'primary', true)).toBe('alert');
    expect(resolveConfirmPresentation('alert', 'danger', true)).toBe('alert');
    expect(resolveConfirmPresentation('sheet', 'primary', false)).toBe('sheet');

    const sheetHtml = renderToStaticMarkup(
      createElement(GlassConfirmDialogSurface, {
        resolvedPresentation: 'sheet',
        title: '删除合集？',
        description: '仅删除合集本身，地点将保留。',
        confirmLabel: '确认删除',
        cancelLabel: '取消',
        tone: 'danger',
        busy: false,
        reduceMotion: false,
        titleId: 't-1',
        descId: 'd-1',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(sheetHtml).toContain('am-glass-action-sheet');
    expect(sheetHtml).toContain('data-presentation="sheet"');
    expect(sheetHtml).toContain('v14-action-sheet-group');
    expect(sheetHtml).toContain('v14-action-sheet-cancel-card');
    expect(sheetHtml).toContain('role="alertdialog"');
    expect(sheetHtml).toContain('aria-modal="true"');

    const alertHtml = renderToStaticMarkup(
      createElement(GlassConfirmDialogSurface, {
        resolvedPresentation: 'alert',
        title: '应用更改？',
        confirmLabel: '确定',
        cancelLabel: '取消',
        tone: 'primary',
        busy: false,
        reduceMotion: false,
        titleId: 't-2',
        descId: 'd-2',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(alertHtml).toContain('am-glass-dialog');
    expect(alertHtml).toContain('data-presentation="alert"');
  });

  it('renders GlassMenu with anchored animation class and reduced-motion attribute', () => {
    const html = renderToStaticMarkup(
      createElement(
        GlassMenu,
        { open: true, className: 'inline-menu' },
        createElement('button', { type: 'button', role: 'menuitem' }, '编辑'),
      ),
    );
    expect(html).toContain('v14-glass-menu');
    expect(html).toContain('role="menu"');
    expect(html).toContain('data-reduced-motion');
  });
});
