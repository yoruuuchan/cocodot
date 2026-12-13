// SPDX-License-Identifier: AGPL-3.0-only
import { Fragment, useMemo } from 'react';
import { ExternalLink } from 'lucide-react';
import { GITHUB_REPO_URL } from '../api/types';
import { sanitizeExternalUrl } from '../local/urlSafety';

export type BuiltInLegalDocumentFile =
  | 'LICENSE.txt'
  | 'ADDITIONAL_PERMISSION.md'
  | 'THIRD_PARTY_NOTICES.md'
  | 'PRIVACY.md';

export type TableAlign = 'left' | 'center' | 'right';

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; children: InlineToken[] }
  | { type: 'em'; children: InlineToken[] }
  | { type: 'link'; label: string; href: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; children: InlineToken[] }
  | { type: 'paragraph'; children: InlineToken[] }
  | { type: 'list'; ordered: boolean; items: InlineToken[][] }
  | { type: 'blockquote'; paragraphs: InlineToken[][] }
  | { type: 'hr' }
  | {
      type: 'table';
      headers: InlineToken[][];
      alignments: TableAlign[];
      rows: InlineToken[][][];
    };

export type ResolvedLegalLink =
  | { kind: 'internal'; file: BuiltInLegalDocumentFile }
  | { kind: 'external'; url: string }
  | { kind: 'unsafe' };

const BUILTIN_LEGAL_FILE_MAP: Record<string, BuiltInLegalDocumentFile> = {
  LICENSE: 'LICENSE.txt',
  'LICENSE.txt': 'LICENSE.txt',
  'ADDITIONAL_PERMISSION.md': 'ADDITIONAL_PERMISSION.md',
  'THIRD_PARTY_NOTICES.md': 'THIRD_PARTY_NOTICES.md',
  'PRIVACY.md': 'PRIVACY.md',
};

const SAFE_REPO_RELATIVE_PATH_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const HR_RE = /^\s*(?:(?:-{3,})|(?:\*{3,})|(?:_{3,}))\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const UNORDERED_ITEM_RE = /^\s*[-*]\s+(.*)$/;
const ORDERED_ITEM_RE = /^\s*\d+\.\s+(.*)$/;
const BLOCKQUOTE_RE = /^\s*>\s?(.*)$/;
const TABLE_SEP_CELL_RE = /^:?-{3,}:?$/;

export function resolveLegalLink(rawHref: string): ResolvedLegalLink {
  const trimmed = rawHref.trim();
  if (!trimmed) return { kind: 'unsafe' };

  // Any URL with a scheme (including javascript:, data:, vbscript:, file:, http:, https:)
  // MUST pass strict HTTP(S) validation and never fall back to a repo-relative path.
  if (trimmed.includes(':')) {
    const safeHttp = sanitizeExternalUrl(trimmed);
    return safeHttp ? { kind: 'external', url: safeHttp } : { kind: 'unsafe' };
  }

  // Reject protocol-relative URLs, rooted paths, query/hash tricks, or traversal.
  if (trimmed.startsWith('/')) return { kind: 'unsafe' };
  const normalized = trimmed.replace(/^(?:\.\/)+/, '');
  if (!normalized || normalized.includes('..') || !SAFE_REPO_RELATIVE_PATH_RE.test(normalized)) {
    return { kind: 'unsafe' };
  }

  const builtIn = BUILTIN_LEGAL_FILE_MAP[normalized];
  if (builtIn) {
    return { kind: 'internal', file: builtIn };
  }

  const repoUrl = sanitizeExternalUrl(`${GITHUB_REPO_URL}/blob/main/${normalized}`);
  return repoUrl ? { kind: 'external', url: repoUrl } : { kind: 'unsafe' };
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = '';
  let inCode = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes('|')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!TABLE_SEP_CELL_RE.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    alignments.push(left && right ? 'center' : right ? 'right' : 'left');
  }
  return alignments;
}

function findMatchingBracket(source: string, start: number): number {
  let depth = 0;
  let inCode = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingParen(source: string, start: number): number {
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function parseInlineTokens(source: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let textBuf = '';

  const flushText = () => {
    if (textBuf) {
      tokens.push({ type: 'text', value: textBuf });
      textBuf = '';
    }
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i];

    // Escaped markdown punctuation
    if (ch === '\\' && i + 1 < source.length && /[\\`*_{}[\]()#+\-.!|]/.test(source[i + 1])) {
      textBuf += source[i + 1];
      i += 2;
      continue;
    }

    // Inline code: `code`
    if (ch === '`') {
      const end = source.indexOf('`', i + 1);
      if (end > i + 1) {
        flushText();
        tokens.push({ type: 'code', value: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Strong: **bold**
    if (ch === '*' && source[i + 1] === '*') {
      const end = source.indexOf('**', i + 2);
      if (end > i + 2) {
        flushText();
        tokens.push({
          type: 'strong',
          children: parseInlineTokens(source.slice(i + 2, end)),
        });
        i = end + 2;
        continue;
      }
    }

    // Emphasis: *italic* (avoid matching standalone bullet or spaced asterisk)
    if (ch === '*' && source[i + 1] !== '*' && source[i + 1] && !/\s/.test(source[i + 1])) {
      const end = source.indexOf('*', i + 1);
      if (end > i + 1 && !/\s/.test(source[end - 1])) {
        flushText();
        tokens.push({
          type: 'em',
          children: parseInlineTokens(source.slice(i + 1, end)),
        });
        i = end + 1;
        continue;
      }
    }

    // Link: [label](href)
    if (ch === '[') {
      const closeBracket = findMatchingBracket(source, i);
      if (closeBracket > i + 1 && source[closeBracket + 1] === '(') {
        const closeParen = findMatchingParen(source, closeBracket + 1);
        if (closeParen > closeBracket + 2) {
          const label = source.slice(i + 1, closeBracket);
          const href = source.slice(closeBracket + 2, closeParen).trim();
          flushText();
          tokens.push({ type: 'link', label, href });
          i = closeParen + 1;
          continue;
        }
      }
    }

    textBuf += ch;
    i += 1;
  }

  flushText();
  return tokens;
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  if (!line.trim()) return true;
  if (HR_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (UNORDERED_ITEM_RE.test(line)) return true;
  if (ORDERED_ITEM_RE.test(line)) return true;
  if (line.includes('|') && index + 1 < lines.length && parseTableSeparator(lines[index + 1]) !== null) {
    return true;
  }
  return false;
}

export function parseLegalMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const rawLevel = headingMatch[1].length;
      const level: 1 | 2 | 3 = rawLevel <= 1 ? 1 : rawLevel === 2 ? 2 : 3;
      blocks.push({
        type: 'heading',
        level,
        children: parseInlineTokens(headingMatch[2]),
      });
      i += 1;
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length) {
      const alignments = parseTableSeparator(lines[i + 1]);
      if (alignments) {
        const rawHeaders = splitTableRow(line);
        const colCount = Math.max(rawHeaders.length, alignments.length);
        const normalizedAligns: TableAlign[] = Array.from(
          { length: colCount },
          (_, idx) => alignments[idx] ?? 'left',
        );
        const headers = Array.from({ length: colCount }, (_, idx) =>
          parseInlineTokens(rawHeaders[idx] ?? ''),
        );
        const rows: InlineToken[][][] = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const rawCells = splitTableRow(lines[i]);
          rows.push(
            Array.from({ length: colCount }, (_, idx) => parseInlineTokens(rawCells[idx] ?? '')),
          );
          i += 1;
        }
        blocks.push({ type: 'table', headers, alignments: normalizedAligns, rows });
        continue;
      }
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const m = BLOCKQUOTE_RE.exec(lines[i]);
        if (!m) break;
        quoteLines.push(m[1]);
        i += 1;
      }
      const paragraphs: InlineToken[][] = [];
      let buf: string[] = [];
      for (const ql of quoteLines) {
        if (!ql.trim()) {
          if (buf.length > 0) {
            paragraphs.push(parseInlineTokens(buf.join(' ')));
            buf = [];
          }
        } else {
          buf.push(ql.trim());
        }
      }
      if (buf.length > 0) paragraphs.push(parseInlineTokens(buf.join(' ')));
      if (paragraphs.length > 0) {
        blocks.push({ type: 'blockquote', paragraphs });
      }
      continue;
    }

    // Unordered or ordered list
    const unorderedMatch = UNORDERED_ITEM_RE.exec(line);
    const orderedMatch = !unorderedMatch ? ORDERED_ITEM_RE.exec(line) : null;
    if (unorderedMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const itemRe = ordered ? ORDERED_ITEM_RE : UNORDERED_ITEM_RE;
      const items: InlineToken[][] = [];
      while (i < lines.length) {
        const match = itemRe.exec(lines[i]);
        if (!match) break;
        const parts = [match[1].trim()];
        i += 1;
        while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
          parts.push(lines[i].trim());
          i += 1;
        }
        items.push(parseInlineTokens(parts.join(' ')));
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph (join soft-wrapped lines cleanly)
    const paraLines: string[] = [line.trim()];
    i += 1;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', children: parseInlineTokens(paraLines.join(' ')) });
  }

  return blocks;
}

interface LegalMarkdownProps {
  markdown: string;
  onOpenExternalUrl: (url: string) => void;
  onOpenBuiltInDocument?: (file: BuiltInLegalDocumentFile) => void;
}

export function LegalMarkdown({
  markdown,
  onOpenExternalUrl,
  onOpenBuiltInDocument,
}: LegalMarkdownProps) {
  const blocks = useMemo(() => parseLegalMarkdown(markdown), [markdown]);

  const renderInline = (tokens: InlineToken[], keyPrefix: string) =>
    tokens.map((token, idx) => {
      const key = `${keyPrefix}-${idx}`;
      switch (token.type) {
        case 'text':
          return <Fragment key={key}>{token.value}</Fragment>;
        case 'code':
          return (
            <code key={key} className="v12-md-code ya-mono">
              {token.value}
            </code>
          );
        case 'strong':
          return <strong key={key}>{renderInline(token.children, key)}</strong>;
        case 'em':
          return <em key={key}>{renderInline(token.children, key)}</em>;
        case 'link': {
          const resolved = resolveLegalLink(token.href);
          if (resolved.kind === 'unsafe') {
            return <Fragment key={key}>{token.label}</Fragment>;
          }
          if (resolved.kind === 'internal') {
            if (onOpenBuiltInDocument) {
              return (
                <button
                  key={key}
                  type="button"
                  className="v12-md-link v12-md-link-internal"
                  onClick={() => onOpenBuiltInDocument(resolved.file)}
                >
                  {token.label}
                </button>
              );
            }
            return (
              <span key={key} className="v12-md-doc-tag">
                {token.label}
              </span>
            );
          }
          return (
            <button
              key={key}
              type="button"
              className="v12-md-link"
              onClick={() => onOpenExternalUrl(resolved.url)}
            >
              <span>{token.label}</span>
              {'\u2060'}
              <ExternalLink size={11} strokeWidth={2} className="v12-md-link-ico" aria-hidden="true" />
            </button>
          );
        }
      }
    });

  return (
    <div className="v12-md">
      {blocks.map((block, index) => {
        const key = `b-${index}`;
        switch (block.type) {
          case 'heading': {
            if (block.level === 1) {
              return (
                <h4 key={key} className="v12-md-h1">
                  {renderInline(block.children, key)}
                </h4>
              );
            }
            if (block.level === 2) {
              return (
                <h5 key={key} className="v12-md-h2">
                  {renderInline(block.children, key)}
                </h5>
              );
            }
            return (
              <h6 key={key} className="v12-md-h3">
                {renderInline(block.children, key)}
              </h6>
            );
          }
          case 'paragraph':
            return (
              <p key={key} className="v12-md-p">
                {renderInline(block.children, key)}
              </p>
            );
          case 'hr':
            return <hr key={key} className="v12-md-hr" />;
          case 'blockquote':
            return (
              <blockquote key={key} className="v12-md-quote">
                {block.paragraphs.map((para, pIdx) => (
                  <p key={`${key}-p-${pIdx}`} className="v12-md-p">
                    {renderInline(para, `${key}-p-${pIdx}`)}
                  </p>
                ))}
              </blockquote>
            );
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul';
            return (
              <ListTag
                key={key}
                className={block.ordered ? 'v12-md-list v12-md-ol' : 'v12-md-list v12-md-ul'}
              >
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-li-${itemIdx}`}>
                    {renderInline(item, `${key}-li-${itemIdx}`)}
                  </li>
                ))}
              </ListTag>
            );
          }
          case 'table':
            return (
              <div key={key} className="v12-md-table-wrap">
                <table className="v12-md-table" data-cols={block.headers.length}>
                  <thead>
                    <tr>
                      {block.headers.map((header, colIdx) => (
                        <th
                          key={`${key}-h-${colIdx}`}
                          style={
                            block.alignments[colIdx] !== 'left'
                              ? { textAlign: block.alignments[colIdx] }
                              : undefined
                          }
                        >
                          {renderInline(header, `${key}-h-${colIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIdx) => (
                      <tr key={`${key}-r-${rowIdx}`}>
                        {row.map((cell, colIdx) => (
                          <td
                            key={`${key}-r-${rowIdx}-c-${colIdx}`}
                            style={
                              block.alignments[colIdx] !== 'left'
                                ? { textAlign: block.alignments[colIdx] }
                                : undefined
                            }
                          >
                            {renderInline(cell, `${key}-r-${rowIdx}-c-${colIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </div>
  );
}
