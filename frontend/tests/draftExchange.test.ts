// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DraftValidationError,
  MAX_DRAFT_BYTES,
  parseDraftBatch,
  validateDraftBatch,
  validateDraftItem,
  type DraftBatch,
} from '../src/local/draftExchange';

const fixtures = JSON.parse(readFileSync(
  new URL('../../contracts/draft-exchange-v1.examples.json', import.meta.url),
  'utf8',
)) as {
  valid: Array<{ label: string; input: unknown; expected: DraftBatch }>;
  invalid: Array<{ label: string; input: unknown; path: string }>;
};

describe('Draft Exchange v1', () => {
  it.each(fixtures.valid)('normalizes $label', ({ input, expected }) => {
    expect(validateDraftBatch(input)).toEqual(expected);
    expect(parseDraftBatch(JSON.stringify(input))).toEqual(expected);
  });

  it.each(fixtures.invalid)('rejects $label', ({ input, path }) => {
    const error = expect.objectContaining({ name: DraftValidationError.name, path, message: expect.stringMatching(/\p{Script=Han}/u) });
    expect(() => validateDraftBatch(input)).toThrow(error);
    expect(() => parseDraftBatch(JSON.stringify(input))).toThrow(error);
  });

  it('enforces the raw UTF-8 byte limit including the optional BOM', () => {
    const text = '\ufeff' + JSON.stringify({ formatVersion: 1, items: [{ name: '摄影📷' }] });
    const paddingBytes = MAX_DRAFT_BYTES - new TextEncoder().encode(text).byteLength;
    const raw = text + ' '.repeat(paddingBytes);
    expect(parseDraftBatch(raw).items[0].name).toBe('摄影📷');
    expect(() => parseDraftBatch(raw + ' ')).toThrow(expect.objectContaining({ path: '$' }));
  });

  it('rejects invalid JSON as a validation error at the root', () => {
    expect(() => parseDraftBatch('{"formatVersion":1,')).toThrow(expect.objectContaining({
      name: DraftValidationError.name,
      path: '$',
      message: expect.stringContaining('JSON'),
    }));
  });

  it('allows exactly 100 items and identifies an invalid 17th item', () => {
    const items = Array.from({ length: 100 }, () => ({ name: '河岸旧仓库' }));
    expect(validateDraftBatch({ formatVersion: 1, items }).items).toHaveLength(100);
    expect(() => validateDraftBatch({ formatVersion: 1, items: [...items, items[0]] })).toThrow(expect.objectContaining({ path: 'items' }));
    items[16] = { name: '' };
    expect(() => validateDraftBatch({ formatVersion: 1, items })).toThrow(expect.objectContaining({ path: 'items.16.name' }));
  });

  it('repairs editable fields without mutating the original item', () => {
    const original = { name: ' 地点 ', cityHint: null, tags: [' 取景 ', '取景'] };
    expect(validateDraftItem(original)).toEqual({ name: '地点', tags: ['取景'] });
    expect(original.tags).toEqual([' 取景 ', '取景']);
    expect(() => validateDraftItem({ ...original, tags: [''] })).toThrow(expect.objectContaining({ path: 'tags.0' }));
  });

  it('counts internal whitespace as part of the name length', () => {
    const name = 'A' + ' '.repeat(MAX_DRAFT_BYTES / 2) + 'B';
    expect(() => parseDraftBatch(JSON.stringify({ formatVersion: 1, items: [{ name }] }))).toThrow(expect.objectContaining({ path: 'items.0.name' }));
  });
});
