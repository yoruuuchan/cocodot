// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import {
  LegalMarkdown,
  parseInlineTokens,
  parseLegalMarkdown,
  resolveLegalLink,
} from '../src/components/LegalMarkdown';

describe('LegalMarkdown parser and renderer', () => {
  it('parses headings, paragraphs, lists, blockquotes, horizontal rules, and inline formatting', () => {
    const md = [
      '# Third-Party Notices',
      '',
      'CocoDot selects **MIT** for `JSZip` and uses *clean* typography.',
      '',
      '## Highlights',
      '',
      '- First item with `code`',
      '- Second item with **bold**',
      '',
      '1. Step one',
      '2. Step two',
      '',
      '> Quoted legal reminder.',
      '',
      '---',
      '',
      '### Subsection',
    ].join('\n');

    const blocks = parseLegalMarkdown(md);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'list',
      'list',
      'blockquote',
      'hr',
      'heading',
    ]);
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 1 });
    expect(blocks[2]).toMatchObject({ type: 'heading', level: 2 });
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: false });
    expect(blocks[4]).toMatchObject({ type: 'list', ordered: true });
    expect(blocks[7]).toMatchObject({ type: 'heading', level: 3 });

    const html = renderToStaticMarkup(
      createElement(LegalMarkdown, {
        markdown: md,
        onOpenExternalUrl: () => {},
      }),
    );
    expect(html).toContain('<h4 class="v12-md-h1">Third-Party Notices</h4>');
    expect(html).toContain('<strong>MIT</strong>');
    expect(html).toContain('<code class="v12-md-code ya-mono">JSZip</code>');
    expect(html).toContain('<em>clean</em>');
    expect(html).toContain('<blockquote class="v12-md-quote">');
    expect(html).toContain('<hr class="v12-md-hr"/>');
  });

  it('parses GFM tables with alignments, inline code, and links', () => {
    const md = [
      '| Package | Version | License |',
      '| --- | :---: | ---: |',
      '| `maplibre-gl` | 6.22.0 | [BSD-3-Clause](licenses/BSD-3-Clause.txt) |',
      '| [Resend](https://resend.com/legal/privacy-policy) | 1.0 | **MIT** |',
    ].join('\n');

    const blocks = parseLegalMarkdown(md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe('table');
    if (blocks[0].type !== 'table') throw new Error('expected table');
    expect(blocks[0].alignments).toEqual(['left', 'center', 'right']);
    expect(blocks[0].headers).toHaveLength(3);
    expect(blocks[0].rows).toHaveLength(2);

    const html = renderToStaticMarkup(
      createElement(LegalMarkdown, {
        markdown: md,
        onOpenExternalUrl: () => {},
      }),
    );
    expect(html).toContain('<div class="v12-md-table-wrap">');
    expect(html).toContain('<table class="v12-md-table" data-cols="3">');
    expect(html).toContain('<code class="v12-md-code ya-mono">maplibre-gl</code>');
    expect(html).toContain('text-align:center');
    expect(html).toContain('text-align:right');
    expect(html).toContain('BSD-3-Clause');
  });

  it('classifies built-in legal docs, safe external links, and repo-relative links properly', () => {
    expect(resolveLegalLink('LICENSE')).toEqual({ kind: 'internal', file: 'LICENSE.txt' });
    expect(resolveLegalLink('ADDITIONAL_PERMISSION.md')).toEqual({
      kind: 'internal',
      file: 'ADDITIONAL_PERMISSION.md',
    });
    expect(resolveLegalLink('THIRD_PARTY_NOTICES.md')).toEqual({
      kind: 'internal',
      file: 'THIRD_PARTY_NOTICES.md',
    });
    expect(resolveLegalLink('PRIVACY.md')).toEqual({ kind: 'internal', file: 'PRIVACY.md' });
    expect(resolveLegalLink('licenses/MIT.txt')).toEqual({
      kind: 'external',
      url: 'https://github.com/yoruuuchan/urbex-route/blob/main/licenses/MIT.txt',
    });
    expect(resolveLegalLink('https://resend.com/legal/privacy-policy')).toEqual({
      kind: 'external',
      url: 'https://resend.com/legal/privacy-policy',
    });
  });

  it('rejects javascript:, data:, vbscript:, file:, protocol-relative, and traversal links safely', () => {
    const unsafeLinks = [
      'javascript:alert(1)',
      'JAVASCRIPT:void(0)',
      '  javascript:alert(document.cookie)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      '//evil.example/phish',
      '../secret.txt',
      'licenses/../../etc/passwd',
      'javascript%3Aalert(1)',
    ];

    for (const href of unsafeLinks) {
      expect(resolveLegalLink(href)).toEqual({ kind: 'unsafe' });
    }

    const md = [
      'Safe [Resend](https://resend.com/legal/privacy-policy) and',
      'bad [ClickMe](javascript:alert(1)) and',
      'bad2 [DataLink](data:text/html,boom).',
    ].join(' ');

    const tokens = parseInlineTokens(md);
    expect(tokens.some((t) => t.type === 'link' && t.label === 'ClickMe')).toBe(true);

    const html = renderToStaticMarkup(
      createElement(LegalMarkdown, {
        markdown: md,
        onOpenExternalUrl: () => {},
      }),
    );
    // Safe external link renders as an interactive button
    expect(html).toContain('<button type="button" class="v12-md-link"><span>Resend</span>');
    // Malicious links degrade to plain text with no clickable button or href
    expect(html).toContain('ClickMe');
    expect(html).toContain('DataLink');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).not.toContain('<a ');
    expect(html.match(/<button /g)?.length).toBe(1);
  });

  it('renders the real bundled legal markdown documents with GFM tables and valid links', () => {
    const legalDir = resolve(__dirname, '../public/legal');
    const docs = ['ADDITIONAL_PERMISSION.md', 'THIRD_PARTY_NOTICES.md', 'PRIVACY.md'] as const;

    for (const file of docs) {
      const content = readFileSync(resolve(legalDir, file), 'utf8');
      const blocks = parseLegalMarkdown(content);
      expect(blocks.length).toBeGreaterThan(0);
      expect(blocks[0]).toMatchObject({ type: 'heading', level: 1 });

      const html = renderToStaticMarkup(
        createElement(LegalMarkdown, {
          markdown: content,
          onOpenExternalUrl: () => {},
          onOpenBuiltInDocument: () => {},
        }),
      );
      expect(html).toContain('class="v12-md"');
      if (file === 'THIRD_PARTY_NOTICES.md') {
        const tableBlocks = blocks.filter((b) => b.type === 'table');
        expect(tableBlocks.length).toBeGreaterThanOrEqual(6);
        expect(html).toContain('class="v12-md-table-wrap"');
        expect(html).toContain('bilalgursen/liquid-glass');
      }
      if (file === 'PRIVACY.md') {
        expect(blocks.some((b) => b.type === 'list')).toBe(true);
        expect(html).toContain('Resend 隐私政策');
      }
    }
  });
});
