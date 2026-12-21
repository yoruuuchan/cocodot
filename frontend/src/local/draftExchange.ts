// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_EXTERNAL_URL_LENGTH } from './urlSafety';

export type DraftItem = {
  name: string;
  cityHint?: string;
  addressHint?: string;
  category?: string;
  tags: string[];
  note?: string;
  sourceUrl?: string;
};

export type DraftBatch = { formatVersion: 1; items: DraftItem[] };

export class DraftValidationError extends Error {
  constructor(readonly path: string, message: string) {
    super(message);
    this.name = 'DraftValidationError';
  }
}

export const MAX_DRAFT_BYTES = 1024 * 1024;

const BATCH_FIELDS = new Set(['formatVersion', 'items']);
const OPTIONAL_TEXT_FIELDS = [
  ['cityHint', '城市', 100],
  ['addressHint', '地址线索', 500],
  ['category', '分类', 64],
  ['note', '备注', 2_000],
  ['sourceUrl', '来源网址', MAX_EXTERNAL_URL_LENGTH],
] as const;
const ITEM_FIELDS = new Set<string>(['name', 'tags', ...OPTIONAL_TEXT_FIELDS.map(([key]) => key)]);
const UNICODE_WHITESPACE = /\p{White_Space}/u;
const UNPAIRED_SURROGATE = /[\ud800-\udfff]/u;
const UNSAFE_URL_CHAR = /[\p{White_Space}\p{Cc}\\]/u;
const HTTP_AUTHORITY = /^https?:\/\/([^/?#]+)/i;

export function parseDraftHttpUrl(text: string): { url: URL; authority: string } | null {
  const authority = HTTP_AUTHORITY.exec(text)?.[1];
  if (!authority || authority.includes('@') || UNSAFE_URL_CHAR.test(text)) return null;

  try {
    const url = new URL(text);
    return url.hostname && !url.username && !url.password ? { url, authority } : null;
  } catch {
    return null;
  }
}

function fieldPath(parent: string, key: string): string {
  return parent === '$' ? key : parent + '.' + key;
}

function readObject(value: unknown, path: string, label: string, allowed: Set<string>): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DraftValidationError(path, label + '应为一个 JSON 对象。');
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new DraftValidationError(fieldPath(path, key), label + '含有未知字段。');
    }
  }
  return record;
}

function trimText(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && UNICODE_WHITESPACE.test(value[start])) start++;
  while (start < end && UNICODE_WHITESPACE.test(value[end - 1])) end--;
  return value.slice(start, end);
}

function readText(value: unknown, path: string, label: string, limit: number): string {
  if (typeof value !== 'string') {
    throw new DraftValidationError(path, label + '应为文字。');
  }
  if (UNPAIRED_SURROGATE.test(value)) {
    throw new DraftValidationError(path, label + '含有无效的 Unicode 字符。');
  }

  const text = trimText(value);
  if (text.length > limit && (text.length > 2 * limit || Array.from(text).length > limit)) {
    throw new DraftValidationError(path, label + '最多填写 ' + limit + ' 个字符。');
  }
  return text;
}

function readRequiredText(value: unknown, path: string, label: string, limit: number): string {
  const text = value == null ? '' : readText(value, path, label, limit);
  if (!text) {
    throw new DraftValidationError(path, label + '不能为空。');
  }
  return text;
}

function readTags(value: unknown, path: string, label: string): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 20) {
    throw new DraftValidationError(path, label + '应为标签列表，最多填写 20 个。');
  }
  const tags = Array.from(value, (tag: unknown, index) =>
    readRequiredText(tag, path + '.' + index, label + '中的第 ' + (index + 1) + ' 个标签', 64),
  );
  return [...new Set(tags)];
}

function validateItem(value: unknown, path: string, label: string): DraftItem {
  const record = readObject(value, path, label, ITEM_FIELDS);
  const item: DraftItem = {
    name: readRequiredText(ownValue(record, 'name'), fieldPath(path, 'name'), label + '的名称', 160),
    tags: readTags(ownValue(record, 'tags'), fieldPath(path, 'tags'), label + '的标签'),
  };

  for (const [key, title, limit] of OPTIONAL_TEXT_FIELDS) {
    const field = ownValue(record, key);
    if (field == null) continue;
    const text = readText(field, fieldPath(path, key), label + '的' + title, limit);
    if (!text) continue;
    if (key === 'sourceUrl' && !parseDraftHttpUrl(text)) {
      throw new DraftValidationError(fieldPath(path, key), label + '的来源网址应为不带账号密码的完整 HTTP 或 HTTPS 网址。');
    }
    item[key] = text;
  }
  return item;
}

function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export function validateDraftItem(value: unknown): DraftItem {
  return validateItem(value, '$', '地点');
}

export function validateDraftBatch(value: unknown): DraftBatch {
  const record = readObject(value, '$', '地点清单', BATCH_FIELDS);
  if (ownValue(record, 'formatVersion') !== 1) {
    throw new DraftValidationError('formatVersion', '地点清单版本应为 1。');
  }
  const items = ownValue(record, 'items');
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new DraftValidationError('items', '一份地点清单应包含 1 到 100 个地点。');
  }
  return {
    formatVersion: 1,
    items: Array.from(items, (item: unknown, index) => validateItem(
      item,
      'items.' + index,
      '第 ' + (index + 1) + ' 项',
    )),
  };
}

export function parseDraftBatch(raw: string): DraftBatch {
  if (raw.length > MAX_DRAFT_BYTES || new TextEncoder().encode(raw).byteLength > MAX_DRAFT_BYTES) {
    throw new DraftValidationError('$', '地点清单超过 1 MiB，请分成几份再导入。');
  }
  let value: unknown;
  try {
    value = JSON.parse(raw.startsWith('\ufeff') ? raw.slice(1) : raw);
  } catch {
    throw new DraftValidationError('$', '地点清单的 JSON 格式有误。');
  }
  return validateDraftBatch(value);
}
