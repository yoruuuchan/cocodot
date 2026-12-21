// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readText = (relPath: string) => readFileSync(new URL(relPath, import.meta.url), 'utf8');

describe('v1.4 Track D: Apple visual tokens calibration', () => {
  it('calibrates tokens.css font weights to crisp integer steps, enforces 12px floor, and defines dark-mode top rim & tabular-nums', () => {
    const tokensCss = readText('../src/styles/tokens.css');

    // Standard Android WebView integer font weight ramp
    expect(tokensCss).toContain('--weight-caption: 400;');
    expect(tokensCss).toContain('--weight-regular: 400;');
    expect(tokensCss).toContain('--weight-medium: 500;');
    expect(tokensCss).toContain('--weight-semibold: 600;');
    expect(tokensCss).toContain('--weight-bold: 700;');

    // Legacy non-integer weights are completely removed
    expect(tokensCss).not.toMatch(/--weight-[a-z]+:\s*(425|475|550|625|650)\b/);

    // Readable text floor >= 12px
    expect(tokensCss).toContain('--text-xs: 12px;');
    expect(tokensCss).not.toMatch(/--text-xs:\s*11px/);

    // Dark-mode elevation top micro-rim tokens & tabular-nums utility
    expect(tokensCss).toContain('--am-dark-top-rim: inset 0 0.5px 0 rgba(255, 255, 255, 0.11);');
    expect(tokensCss).toContain('--am-dark-top-rim-strong: inset 0 0.5px 0 rgba(255, 255, 255, 0.18);');
    expect(tokensCss).toContain('--am-dark-elevation-border:');
    expect(tokensCss).toContain('--am-dark-modal-border:');
    expect(tokensCss).toMatch(/\.tabular-nums\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/);
  });
});

describe('v1.4 Track D: satellite quadratic curve, dark elevation rim, touch press & concentric radii', () => {
  const mobileCss = readText('../src/styles/mobile-cocodot.css');
  const settingsCss = readText('../src/styles/v12-settings-share.css');

  it('unifies satellite imagery opacity curve to quadratic across all 4 companion sheets including .map-sun-sheet[data-snap]', () => {
    // No legacy cubic coverage^3 formulas remain
    expect(mobileCss).not.toMatch(
      /var\(--am-(?:home|detail|route)-coverage\)\s*\*\s*var\(--am-(?:home|detail|route)-coverage\)\s*\*\s*var\(--am-(?:home|detail|route)-coverage\)/,
    );

    // Quadratic 0.26 + 0.74 * coverage^2 across Home, Detail, Route, and Sun Compass
    expect(mobileCss).toContain(
      '--am-sheet-alpha: calc(0.26 + 0.74 * var(--am-home-coverage) * var(--am-home-coverage));',
    );
    expect(mobileCss).toContain(
      '--am-sheet-alpha: calc(0.26 + 0.74 * var(--am-detail-coverage) * var(--am-detail-coverage));',
    );
    expect(mobileCss).toContain(
      '--am-sheet-alpha: calc(0.26 + 0.74 * var(--am-route-coverage) * var(--am-route-coverage));',
    );
    expect(mobileCss).toContain(
      ".app-shell:has(> .map-stage[data-map-layer='satellite']) .map-sun-sheet[data-snap]",
    );
    expect(mobileCss).toContain(
      "[data-theme='yoru'] .app-shell:has(> .map-stage[data-map-layer='satellite']) .map-sun-sheet[data-snap]",
    );
    expect(mobileCss).toContain(
      '--sun-alpha: calc(0.26 + 0.74 * var(--sun-coverage) * var(--sun-coverage));',
    );
  });

  it('applies dark-mode top 0.5px micro-rim and elevation border to L1 cards, dialogs, mode sheet, and glass menus', () => {
    expect(mobileCss).toMatch(/\[data-theme='yoru'\]\s+\.am-card\s*\{[\s\S]{0,220}--am-dark-top-rim/);
    expect(mobileCss).toMatch(/\[data-theme='yoru'\]\s+\.am-glass-dialog\s*\{[\s\S]{0,280}--am-dark-top-rim-strong/);
    expect(mobileCss).toMatch(/\[data-theme='yoru'\]\s+\.am-map-mode-sheet\s*\{[\s\S]{0,260}--am-dark-top-rim-strong/);
    expect(mobileCss).toMatch(/\[data-theme='yoru'\]\s+\.glass-menu\s*\{[\s\S]{0,260}--am-dark-top-rim-strong/);

    expect(settingsCss).toMatch(/\[data-theme='yoru'\]\s+\.am-card\.settings-group-card\s*\{[\s\S]{0,220}--am-dark-top-rim/);
    expect(settingsCss).toMatch(/\[data-theme='yoru'\]\s+\.am-glass-dialog\.am-update-dialog\s*\{[\s\S]{0,260}--am-dark-top-rim-strong/);
  });

  it('standardizes restrained scale(0.975) tactile press feedback and isolates grouped-row hover to fine pointers', () => {
    // Unified scale(0.975) press feedback on primary pills, quick circles, guide cards, and circle close
    expect(mobileCss).toMatch(/\.am-home-pill-btn:active\s*\{[^}]*transform:\s*scale\(0\.975\);/);
    expect(mobileCss).toMatch(/\.am-detail-primary-cta:active:not\(:disabled\)\s*\{[^}]*transform:\s*scale\(0\.975\);/);
    expect(mobileCss).toMatch(/\.am-place-secondary-cta:active\s*\{[^}]*transform:\s*scale\(0\.975\);/);
    expect(mobileCss).toMatch(/\.am-quick-circle-item:active\s*\{[^}]*transform:\s*scale\(0\.975\);/);
    expect(mobileCss).toMatch(/\.am-guide-card:active:not\(:has\(\.am-guide-card-more:active\)\)\s*\{[^}]*transform:\s*scale\(0\.975\);/);
    expect(mobileCss).toMatch(/\.am-circle-close:active,\s*\.am-circle-confirm:active\s*\{[^}]*transform:\s*scale\(0\.975\);/);

    // Grouped list row smooth press highlight & fine-pointer-only hover
    expect(mobileCss).toContain('.am-list-row-wrap:has(> .am-list-row:not(.static):active)');
    expect(mobileCss).toMatch(
      /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)\s*\{[\s\S]{0,160}\.am-list-row-wrap:has\(>\s*\.am-list-row:not\(\.static\):hover\)/,
    );
    expect(mobileCss).toMatch(
      /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)\s*\{[\s\S]{0,120}\.am-dir-row:hover/,
    );
    expect(settingsCss).toMatch(
      /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)\s*\{[\s\S]{0,120}\.settings-ios-row\.settings-ios-action:hover:not\(:disabled\)/,
    );
  });

  it('calibrates concentric corner radii and enforces 12px floor & tabular-nums on numeric displays', () => {
    // L1 cards aligned to 20px
    expect(mobileCss).toMatch(/\.am-home-sheet\s+\.am-card\s*\{[^}]*border-radius:\s*20px;/);
    expect(mobileCss).toMatch(/\.am-add-sheet\s+\.am-card\s*\{[^}]*border-radius:\s*20px;/);
    expect(mobileCss).toMatch(/\.am-pin-sheet\s+\.am-card\s*\{[^}]*border-radius:\s*20px;/);

    // AppUpdateDialog concentric geometry: 28px outer - 16px padding = 12px inner blocks + pill buttons
    expect(settingsCss).toMatch(/\.am-glass-dialog\.am-update-dialog\s*\{[^}]*padding:\s*16px;/);
    expect(settingsCss).toMatch(/\.am-update-badge-ico\s*\{[^}]*border-radius:\s*12px;/);
    expect(settingsCss).toMatch(/\.am-update-notes\s*\{[^}]*border-radius:\s*12px;/);
    expect(settingsCss).toMatch(/\.am-update-progress-box\s*\{[^}]*border-radius:\s*12px;/);
    expect(settingsCss).toMatch(/\.am-update-callout\s*\{[^}]*border-radius:\s*12px;/);
    expect(settingsCss).toMatch(/\.am-update-primary-btn\s*\{[^}]*border-radius:\s*var\(--radius-pill,\s*999px\);/);

    // No sub-12px font sizes in settings/share stylesheet
    expect(settingsCss).not.toMatch(/font-size:\s*11(\.\d+)?px;/);

    // Tabular numerals on key numeric classes
    expect(mobileCss).toMatch(/\.am-detail-cta-dist\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/);
    expect(mobileCss).toMatch(/\.am-dir-count\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/);
    expect(settingsCss).toMatch(/\.settings-ios-val\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/);
  });
});

describe('v1.4 Track D: App.tsx AnimatePresence modal exit wrappers & design system sync', () => {
  it('wraps PlaceFormSheet, LazyLibraryPanel, LazySettingsModal, and LazyImageLightbox in AnimatePresence while preserving critical hooks', () => {
    const appSrc = readText('../src/App.tsx');

    // Direct AnimatePresence around PlaceFormSheet
    expect(appSrc).toMatch(
      /<AnimatePresence>\s*\{\(surface\.kind === 'create' \|\| surface\.kind === 'edit'\) && \(\s*<PlaceFormSheet\b/,
    );

    // Suspense > AnimatePresence around lazy modals with explicit keys
    expect(appSrc).toMatch(
      /<Suspense fallback=\{null\}>\s*<AnimatePresence>\s*\{surface\.kind === 'library' && \(\s*<LazyLibraryPanel\s+key=/,
    );
    expect(appSrc).toMatch(
      /<Suspense fallback=\{null\}>\s*<AnimatePresence>\s*\{settingsOpen && \(\s*<LazySettingsModal\s+key="settings-modal"/,
    );
    expect(appSrc).toMatch(
      /<Suspense fallback=\{null\}>\s*<AnimatePresence>\s*\{lightboxIndex !== null && placeDetail && placeDetail\.images\.length > 0 && \(\s*<LazyImageLightbox\s+key=/,
    );

    // Red-line preservation: draft exchange, autoLocatePhase, autoUpdateCheckedRef, registerBackHandler
    expect(appSrc).toContain('syncDrafts');
    expect(appSrc).toContain('autoLocatePhase');
    expect(appSrc).toContain('autoUpdateCheckedRef');
    expect(appSrc).toContain('registerBackHandler');
  });

  it('documents the v1.4 Apple interaction and visual upgrades in docs/cocodot-design-system.md', () => {
    const docSrc = readText('../../docs/cocodot-design-system.md');

    expect(docSrc).toContain('400 / 400 / 500 / 600 / 700');
    expect(docSrc).toContain('--am-dark-top-rim');
    expect(docSrc).toContain('0.26 + 0.74 × coverage²');
    expect(docSrc).toContain('LiquidGlassSlider');
    expect(docSrc).toContain('ToastStack');
    expect(docSrc).toContain('左滑');
    expect(docSrc).toContain('骨架屏');
    expect(docSrc).toContain('水平推入');
  });
});
