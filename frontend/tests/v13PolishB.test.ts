// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Capacitor } from '@capacitor/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AmapKeyGuideModal } from '../src/components/AmapKeyGuideModal';
import {
  formatLastBackup,
  formatStorageUsage,
  resolveDownloadPageUrl,
} from '../src/components/SettingsModal';

describe('Amap credentials', () => {
  it('masks both inputs and gives each one a separate visibility control', () => {
    const html = renderToStaticMarkup(createElement(AmapKeyGuideModal, {
      open: true,
      isMobile: true,
      mapConfig: null,
      onClose: () => {},
    }));

    expect(html.match(/type="password"/g)).toHaveLength(2);
    expect(html.match(/autocomplete="off"/gi)).toHaveLength(2);
    expect(html.match(/spellcheck="false"/gi)).toHaveLength(2);
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-label="显示 Key"');
    expect(html).toContain('aria-label="显示 安全密钥"');
  });
});

describe('local storage status', () => {
  it('formats used space without showing raw byte counts or a storage quota', () => {
    expect(formatStorageUsage(274 * 1024)).toBe('不足 1 MB');
    expect(formatStorageUsage(3.4 * 1024 ** 2)).toBe('已用 3 MB');
    expect(formatStorageUsage(1.5 * 1024 ** 3)).toBe('已用 1.5 GB');
  });

  it('describes the last backup as a relative time', () => {
    expect(formatLastBackup(null)).toBe('还未备份过');
    expect(formatLastBackup(0)).toBe('刚刚');
    expect(formatLastBackup(15)).toBe('15 天前');
  });
});

describe('download page URL resolution', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('always resolves to the official download page in native Android builds', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    expect(resolveDownloadPageUrl()).toBe('https://urbex.yoru-and-akari.dev/download/');
  });
});
