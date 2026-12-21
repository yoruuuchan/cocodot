// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Inbox, MapPin, Search } from 'lucide-react';
import { getFriendlyErrorMessage } from '../api/client';
import type { PlaceDetail, PlaceSummary } from '../api/types';
import type { McpPoiCandidate } from '../local/amapMcp';
import { resolveGuideCandidates, type ResolvedGuideCandidate } from '../local/citywalkAssistant';
import { validateDraftItem, type DraftItem } from '../local/draftExchange';
import { draftInbox, type InboxDraft } from '../local/draftInbox';
import {
  findDuplicateExistingPlace, manualLocation, mergeReviewedDraft, saveReviewedDraft, toGuideCandidate,
  type DraftLocation,
} from '../local/draftReview';
import type { DraftActions, GuideBatchImportSheetProps } from './GuideBatchImportSheet';

interface Props extends DraftActions, Pick<GuideBatchImportSheetProps,
  'mapConfig' | 'existingPlaces' | 'onPickOnMap' | 'onImported'> {
  active: boolean;
  drafts: InboxDraft[];
  onImport: () => void;
  editingId: string | null;
  onEditingChange: (id: string | null) => void;
  onEditingDirtyChange: (dirty: boolean) => void;
}

interface Review {
  skip?: boolean;
  result?: ResolvedGuideCandidate;
  poi?: McpPoiCandidate;
  approval?: string;
}

function describeLocation(location: DraftLocation) {
  const { coordinate, city, district, address } = location;
  const where = [city, district, address].filter(Boolean).join(' ');
  return [location.name, where || `${coordinate.lng.toFixed(5)}, ${coordinate.lat.toFixed(5)}`].join(' · ');
}

function DraftEditor({ item, save, cancel, busy, onDirtyChange }: {
  item: DraftItem; save: (item: DraftItem) => void; cancel: () => void; busy: boolean;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [value, setValue] = useState(item);
  const initialTags = item.tags.join('\n');
  const [tags, setTags] = useState(initialTags);
  const dirty = value.name !== item.name
    || (value.cityHint ?? '') !== (item.cityHint ?? '')
    || (value.addressHint ?? '') !== (item.addressHint ?? '')
    || (value.category ?? '') !== (item.category ?? '')
    || (value.note ?? '') !== (item.note ?? '')
    || (value.sourceUrl ?? '') !== (item.sourceUrl ?? '')
    || tags !== initialTags;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const id = (key: keyof DraftItem, label: string) => (
    <label className="draft-field">
      {label}
      <input className="v13-cw-input-inline" value={value[key] ?? ''} disabled={busy}
        onChange={(e) => setValue({ ...value, [key]: e.target.value })} />
    </label>
  );
  return (
    <div className="draft-fields">
      {id('name', '地点名')}
      {id('cityHint', '城市')}
      {id('addressHint', '地址线索')}
      {id('category', '分类')}
      <label className="draft-field">标签，每行一个
        <textarea className="v13-cw-textarea" value={tags} disabled={busy} onChange={(e) => setTags(e.target.value)} />
      </label>
      <label className="draft-field">备注
        <textarea className="v13-cw-textarea" value={value.note ?? ''} disabled={busy}
          onChange={(e) => setValue({ ...value, note: e.target.value })} />
      </label>
      {id('sourceUrl', '来源链接')}
      <p className="v13-cw-sub">修改后需要重新选位置。</p>
      <div className="v13-cw-row-wrap">
        <button type="button" className="ya-btn ya-btn-secondary ya-btn-sm" disabled={busy}
          onClick={() => save({ ...value, tags: tags.split('\n').filter((tag) => tag.trim()) })}>保存修改</button>
        <button type="button" className="draft-link" onClick={cancel} disabled={busy}>取消</button>
      </div>
    </div>
  );
}

export function DraftReviewList({
  active, drafts, existingPlaces, mapConfig, onPickOnMap, onImported, onImport,
  editingId, onEditingChange, onEditingDirtyChange, busy, run, confirm,
}: Props) {
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const [progress, setProgress] = useState('');
  const editing = editingId && drafts.some((draft) => draft.id === editingId) ? editingId : null;
  useEffect(() => {
    if (editingId && !editing) onEditingChange(null);
  }, [editingId, editing, onEditingChange]);
  const change = (id: string, patch: Review) => setReviews((prev) => ({
    ...prev, [id]: { ...prev[id], ...patch },
  }));

  const rows = useMemo(() => drafts.map((draft) => {
    const state = reviews[draft.id] ?? {};
    const location = state.poi ?? (draft.selectedCoordinate && manualLocation(draft.selectedCoordinate));
    const duplicate = findDuplicateExistingPlace(location ?? null, draft.item.name, existingPlaces);
    const checked = !state.skip && !draft.remotePending;
    const ready = checked && !!location && (!duplicate || state.approval === duplicate.id);
    return { draft, state, location, duplicate, checked, ready };
  }), [drafts, reviews, existingPlaces]);

  if (!active) return null;
  if (drafts.length === 0) return (
    <div className="v13-cw-scroll">
      <div className="am-card v13-cw-card">
        <div className="v13-cw-section draft-empty">
          <Inbox size={28} strokeWidth={1.7} />
          <strong className="v13-cw-label">没有待确认的地点</strong>
          <p className="v13-cw-sub">可以从文件导入，或连接私人中转收取清单。</p>
          <button type="button" className="ya-btn ya-btn-secondary" onClick={onImport}>导入清单</button>
        </div>
      </div>
    </div>
  );

  const enabled = rows.filter((row) => !row.draft.remotePending);
  const selected = rows.filter((row) => row.checked);
  const ready = rows.filter((row) => row.ready);
  const unresolved = selected.filter((row) => !row.location);
  const locked = busy || !!editing;

  const resolve = (list: InboxDraft[]) => run('高德校对中', async (signal) => {
    let matched = 0;
    try {
      for (const [index, draft] of list.entries()) {
        signal.throwIfAborted();
        setProgress(`${index + 1} / ${list.length}`);
        const response = await resolveGuideCandidates([toGuideCandidate(draft)], {
          fallbackSdk: mapConfig?.sdk ?? null, signal,
        });
        signal.throwIfAborted();
        const result = response.items[0];
        const poi = result.status === 'matched' ? result.primaryMatch ?? undefined : undefined;
        if (poi) matched++;
        change(draft.id, { result, poi, approval: undefined });
      }
      return `匹配到 ${matched} 个位置` + (matched < list.length ? '，请核对其余地点或手动选点' : '，请核对后存入');
    } finally { setProgress(''); }
  });

  const discard = (draft: InboxDraft) => confirm({
    title: `移除「${draft.item.name}」？`,
    description: '只会移除这条待确认记录，已存的地点不受影响。',
    label: '移除', action: async () => { await draftInbox.discard(draft.id); },
  });

  const merge = (draft: InboxDraft, duplicate: PlaceSummary) => confirm({
    title: `补充到「${duplicate.name}」？`,
    description: [duplicate.address, '仅追加标签、备注和来源链接。原位置、名字和分类保留，完成后移除这条草稿。'].filter(Boolean).join('。'),
    label: '合并资料', tone: 'primary',
    action: async () => {
      const updated = await mergeReviewedDraft(draft, duplicate.id);
      await onImported([updated]);
      return `已核对「${updated.name}」的资料`;
    },
  });

  const save = () => run('存入地点', async () => {
    const existing = [...existingPlaces];
    const saved: PlaceDetail[] = [];
    let issues = 0;
    let message = '';
    for (const { draft, location, state } of ready) {
      if (!location) continue;
      // Earlier rows in the very same submission are now potential duplicates.
      const duplicate = findDuplicateExistingPlace(location, draft.item.name, existing);
      if (duplicate && duplicate.id !== state.approval) {
        issues++;
        message ||= '有相似地点，请选择合并或另存';
        continue;
      }
      try {
        const place = await saveReviewedDraft(draft, location);
        saved.push(place);
        existing.push(place);
      } catch (err) {
        issues++;
        message ||= getFriendlyErrorMessage(err);
      }
    }
    if (saved.length) {
      try { await onImported(saved); }
      catch { throw new Error(`已存入 ${saved.length} 个地点，地图刷新失败，请重新打开核对`); }
    }
    if (issues) throw new Error(`已存 ${saved.length} 个，${issues} 个需核对。${message}`);
    return `已存入 ${saved.length} 个地点`;
  });

  return (
    <>
      <div className="draft-toolbar v13-cw-row-between">
        <button type="button" className="draft-link" disabled={locked || !enabled.length}
          onClick={() => setReviews((prev) => {
            const next = { ...prev };
            for (const { draft } of enabled) next[draft.id] = { ...prev[draft.id], skip: selected.length === enabled.length };
            return next;
          })}>{selected.length === enabled.length ? '取消全选' : '全选'} · {selected.length}</button>
        <button type="button" className="ya-btn ya-btn-secondary ya-btn-sm"
          disabled={locked || !unresolved.length} onClick={() => void resolve(unresolved.map(({ draft }) => draft))}>
          <Search size={15} />{progress || `高德校对位置${unresolved.length ? ' · ' + unresolved.length : ''}`}
        </button>
      </div>
      <div className="v13-cw-scroll">
        <div className="am-card v13-cw-card">
          {rows.map(({ draft, state, location, duplicate, checked }) => {
            const { id, item, origin } = draft;
            const { result } = state;
            const options = result?.primaryMatch ? [result.primaryMatch, ...result.alternatives] : [];
            const source = origin.kind === 'relay'
              ? origin.senderName || `中转 · ${origin.senderId.slice(0, 6)}`
              : origin.kind === 'file' ? '文件' : '粘贴';
            return (
              <section key={id} className="v13-cw-section draft-row" aria-label={item.name}>
                <div className="v13-cw-row-between">
                  <label className="draft-check">
                    <input type="checkbox" className="v13-cw-checkbox" checked={checked}
                      disabled={locked || draft.remotePending} onChange={() => change(id, { skip: checked })} />
                    <strong className="v13-cw-candidate-title">{item.name}</strong>
                  </label>
                  <span className="v13-cw-sub draft-by" title={origin.kind === 'relay' ? origin.senderId : undefined}>{source}</span>
                </div>
                {editing === id ? (
                  <DraftEditor item={item} busy={busy} cancel={() => onEditingChange(null)}
                    onDirtyChange={onEditingDirtyChange}
                    save={(next) => void run('保存修改', async () => {
                      await draftInbox.edit(id, validateDraftItem(next));
                      change(id, { result: undefined, poi: undefined, approval: undefined });
                      onEditingChange(null);
                    })} />
                ) : (
                  <div className="draft-body">
                    {(item.cityHint || item.addressHint) && <p className="v13-cw-sub">
                      {[item.cityHint, item.addressHint].filter(Boolean).join(' · ')}
                    </p>}
                    {(item.category || item.tags.length > 0) && <p className="v13-cw-sub">
                      {[item.category, ...item.tags].filter(Boolean).join(' · ')}
                    </p>}
                    {item.note && <p className="v13-cw-sub draft-note">{item.note}</p>}
                    {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer"
                      referrerPolicy="no-referrer" className="draft-link">查看原文 · {new URL(item.sourceUrl).hostname}</a>}
                    {draft.remotePending ? (
                      <>
                        <p className="v13-cw-sub">上次操作结果未知，请先核对私有地点库，避免重复。</p>
                        <div className="v13-cw-row-wrap draft-row-tools">
                          <button type="button" className="draft-link" disabled={locked} onClick={() => discard(draft)}>已存，移除草稿</button>
                          <button type="button" className="draft-link" disabled={locked}
                            onClick={() => void run('解除锁定', () => draftInbox.markRemotePending(id, false))}>核实未存，重新处理</button>
                        </div>
                      </>
                    ) : (
                      <>
                        {location && <p className="v13-cw-sub draft-location"><MapPin size={15} />{describeLocation(location)}</p>}
                        {result && !location && <p className="v13-cw-sub">
                          {result.status === 'error' ? '高德不可用，请检查配置或在地图选点' :
                            options.length ? '请核对城市、分店或拍摄位置' : '没找到匹配位置，试试编辑或手动选点'}
                        </p>}
                        {!!options.length && (
                          <label className="draft-picker">
                            <select className="v13-cw-input-inline" disabled={locked} aria-label={`核对 ${item.name} 的位置`}
                              value={options.findIndex((opt) => opt === state.poi)}
                              onChange={(e) => change(id, { poi: options[Number(e.target.value)], approval: undefined })}>
                              <option value={-1}>选择高德结果</option>
                              {options.map((poi, i) => <option key={i} value={i}>{describeLocation(poi)}</option>)}
                            </select>
                            <ChevronDown size={15} />
                          </label>
                        )}
                        {duplicate && (
                          <div className="draft-duplicate">
                            <span className="v13-cw-sub">可能已收藏「{duplicate.name}」{duplicate.address && ` · ${duplicate.address}`}</span>
                            <div className="v13-cw-row-wrap">
                              {(item.note || item.sourceUrl || item.tags.length > 0) &&
                                <button type="button" className="draft-link" disabled={locked}
                                  onClick={() => merge(draft, duplicate)}>合并资料</button>}
                              {location && <button type="button" className="draft-link" disabled={locked}
                                aria-pressed={state.approval === duplicate.id}
                                onClick={() => change(id, { approval: state.approval === duplicate.id ? undefined : duplicate.id })}>
                                {state.approval === duplicate.id ? '已选另存，取消' : '仍然另存'}</button>}
                            </div>
                          </div>
                        )}
                        <div className="v13-cw-row-wrap draft-row-tools">
                          {onPickOnMap && <button type="button" className="draft-link" disabled={locked}
                            onClick={() => onPickOnMap((coordinate) => void run('保存选点', async () => {
                              await draftInbox.selectCoordinate(id, coordinate);
                              change(id, { result: undefined, poi: undefined, approval: undefined, skip: false });
                            }))}>{location ? '重新选点' : '地图选点'}</button>}
                          <button type="button" className="draft-link" disabled={locked} onClick={() => onEditingChange(id)}>编辑</button>
                          <button type="button" className="draft-link draft-remove" disabled={locked} onClick={() => discard(draft)}>移除</button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
      <div className="v13-cw-footer">
        <span className="v13-cw-footer-meta">{ready.length ? `另 ${rows.length - ready.length} 个暂留` : '先校对或手动选点'}</span>
        <button type="button" className="ya-btn v13-settings-primary v13-cw-footer-cta"
          disabled={locked || !ready.length} onClick={() => void save()}>确认存入{ready.length ? ` ${ready.length} 个` : ''}</button>
      </div>
    </>
  );
}
