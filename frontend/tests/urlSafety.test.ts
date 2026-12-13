// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  isSafeExternalUrl,
  MAX_EXTERNAL_URL_LENGTH,
  sanitizeExternalUrl,
  sanitizeLinkItems,
} from '../src/local/urlSafety';

describe('urlSafety (NEW-04)', () => {
  it('accepts valid http and https URLs and normalizes scheme casing', () => {
    expect(sanitizeExternalUrl('https://example.com/place/123?tab=info#top')).toBe(
      'https://example.com/place/123?tab=info#top',
    );
    expect(sanitizeExternalUrl('http://example.com')).toBe('http://example.com');
    expect(sanitizeExternalUrl('  HTTPS://Example.COM/Path  ')).toBe('https://Example.COM/Path');
    expect(isSafeExternalUrl('https://www.xiaohongshu.com/explore/abc')).toBe(true);
  });

  it('blocks dangerous protocols (javascript, intent, file, data, vbscript, blob, ftp)', () => {
    const malicious = [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(document.cookie)',
      '  javascript:void(0)',
      'intent://scan/#Intent;scheme=zxing;package=com.example;end',
      'INTENT://evil/#Intent;end',
      'file:///etc/passwd',
      'file:///sdcard/Download/secret.zip',
      'data:text/html,<script>alert(1)</script>',
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'vbscript:msgbox(1)',
      'blob:https://example.com/1234',
      'ftp://example.com/archive.zip',
      'tel:+8613800138000',
    ];

    for (const url of malicious) {
      expect(sanitizeExternalUrl(url), `should reject ${url}`).toBeNull();
      expect(isSafeExternalUrl(url), `type guard should reject ${url}`).toBe(false);
    }
  });

  it('rejects embedded credentials, control chars, whitespace, backslashes, relative paths, and oversized URLs', () => {
    expect(sanitizeExternalUrl('https://user:pass@example.com/')).toBeNull();
    expect(sanitizeExternalUrl('https://user@example.com/')).toBeNull();
    expect(sanitizeExternalUrl('https://example.com/a\nb')).toBeNull();
    expect(sanitizeExternalUrl('https://example.com/a\x00b')).toBeNull();
    expect(sanitizeExternalUrl('https://example.com/a b')).toBeNull();
    expect(sanitizeExternalUrl('https://example.com\\evil')).toBeNull();
    expect(sanitizeExternalUrl('/relative/path')).toBeNull();
    expect(sanitizeExternalUrl('//example.com/protocol-relative')).toBeNull();
    expect(sanitizeExternalUrl('')).toBeNull();
    expect(sanitizeExternalUrl(null)).toBeNull();
    expect(sanitizeExternalUrl(42)).toBeNull();

    const oversized = `https://example.com/${'a'.repeat(MAX_EXTERNAL_URL_LENGTH)}`;
    expect(sanitizeExternalUrl(oversized)).toBeNull();
  });

  it('filters mixed link arrays and reports exact rejectedCount', () => {
    const result = sanitizeLinkItems([
      { url: 'https://example.com/ok', title: 'Valid Note' },
      { url: 'javascript:alert(1)', title: 'XSS' },
      { url: 'intent://evil/#Intent;end', title: 'Intent' },
      { url: 'file:///etc/passwd', title: 'File' },
      { url: 'data:text/html,<h1>x</h1>', title: 'Data' },
      { url: 'vbscript:msgbox(1)', title: 'VBS' },
      { url: 'http://valid.org/spot', title: '   ' },
      'not-an-object',
    ]);

    expect(result.links).toEqual([
      { url: 'https://example.com/ok', title: 'Valid Note' },
      { url: 'http://valid.org/spot', title: null },
    ]);
    expect(result.rejectedCount).toBe(6);
  });
});
