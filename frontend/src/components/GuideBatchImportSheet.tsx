// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertTriangle, Check, Copy, Info, Sparkles, X } from 'lucide-react';
import { getFriendlyErrorMessage } from '../api/client';
import type { CoordinateInput, MapConfig, PlaceDetail, PlaceSummary } from '../api/types';
import { hasLocalAiConfig } from '../local/aiConfig';
import { buildExternalAiPrompt, parseMultiPlaceGuide, type CitywalkPlaceInput, type GuidePlaceCandidate } from '../local/citywalkAssistant';
import { onDraftDelivery } from '../local/draftDelivery';
import { parseDraftBatch, validateDraftBatch, type DraftBatch } from '../local/draftExchange';
import { draftInbox, type InboxDraft } from '../local/draftInbox';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import { copyTextToClipboard } from '../utils/sharing';
import { DraftImportPanel } from './DraftImportPanel';
import { DraftReviewList } from './DraftReviewList';
import { GlassConfirmDialog } from './glass/GlassConfirmDialog';
import { LiquidGlassSegmented } from './glass/LiquidGlassSegmented';
import { LiquidGlassSwitch } from './glass/LiquidGlassSwitch';
import { useDismissibleSheet } from './mobile/useDismissibleSheet';
import '../styles/v13-citywalk.css';
import '../styles/draft-inbox.css';
import '../styles/v14-apple-sheets.css';

export { findDuplicateExistingPlace } from '../local/draftReview';

type Tab = 'guide' | 'import' | 'review';
type Task = (signal: AbortSignal) => Promise<string | void>;
interface Confirmation {
  title: string;
  description: string;
  label: string;
  tone?: 'danger' | 'primary';
  action: Task;
}

export interface DraftActions {
  busy: boolean;
  run: (label: string, task: Task) => Promise<void>;
  confirm: (dialog: Confirmation) => void;
}

export interface GuideBatchImportSheetProps {
  open: boolean;
  pickingOnMap?: boolean;
  onPickOnMap?: (accept: (point: CoordinateInput) => void) => void;
  onCancelPick?: () => void;
  isMobile: boolean;
  mapConfig: MapConfig | null;
  existingPlaces: PlaceSummary[];
  onImported: (created: PlaceDetail[]) => Promise<void> | void;
  onNotify?: (text: string, tone?: 'ok' | 'info' | 'error') => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
  onClose: () => void;
}

export function formatBatchImportSummary(stats: {
  created: number;
  skippedDuplicate: number;
  failed: number;
}): string {
  const parts: string[] = [];
  if (stats.created > 0) parts.push(`已批量存入 ${stats.created} 个地点`);
  if (stats.skippedDuplicate > 0) parts.push(`自动跳过 ${stats.skippedDuplicate} 个重复地点`);
  if (stats.failed > 0) parts.push(`${stats.failed} 个保存失败`);
  return parts.length > 0 ? parts.join('，') : '没有可存入的新地点';
}

function extractCityFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const match = address.match(/([\u4e00-\u9fa5]{2,4})市/);
  return match ? match[1] : null;
}

function extractDistrictFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const match = address.match(/([\u4e00-\u9fa5]{2,4}(?:区|县))/);
  return match ? match[1] : null;
}

function inferDefaultCity(places: readonly PlaceSummary[]): string {
  const counts = new Map<string, number>();
  for (const p of places) {
    const c = extractCityFromAddress(p.address);
    if (!c) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best = '';
  let max = 0;
  for (const [city, count] of counts.entries()) {
    if (count > max) {
      best = city;
      max = count;
    }
  }
  return best;
}

function buildPlaceNoteFromCandidate(candidate: GuidePlaceCandidate): string | null {
  const pieces: string[] = [];
  if (candidate.suggestedTimeSlot) {
    pieces.push(`建议时段：${candidate.suggestedTimeSlot}`);
  }
  if (candidate.highlight) {
    pieces.push(candidate.highlight);
  }
  return pieces.length > 0 ? pieces.join(' · ') : null;
}

export function GuideBatchImportSheet({
  open,
  pickingOnMap, onPickOnMap, onCancelPick,
  isMobile,
  mapConfig,
  existingPlaces,
  onImported,
  onNotify,
  registerBackHandler,
  onClose,
}: GuideBatchImportSheetProps) {
  const [rawText, setRawText] = useState('');
  const [cityHint, setCityHint] = useState('');
  const [useAiParse, setUseAiParse] = useState(false);
  const [aiAvailable] = useState(() => hasLocalAiConfig());

  const [tab, setTab] = useState<Tab>('guide');
  const [drafts, setDrafts] = useState<InboxDraft[]>([]);
  const [jsonText, setJsonText] = useState('');
  const [operation, setOperation] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pickerId, setPickerId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Confirmation | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const titleId = useId();
  const cityId = useId();
  const textId = useId();
  const aiSwitchLabelId = useId();
  const reduceMotion = useReducedMotion();
  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const busy = !!operation;
  const touched = useRef(false);
  const editingDirtyRef = useRef(false);
  const sheetRef = useRef<HTMLElement>(null);
  const latestRead = useRef(0);
  const setEditingDirty = useCallback((dirty: boolean) => {
    editingDirtyRef.current = dirty;
  }, []);
  const handleEditingChange = useCallback((next: string | null) => {
    if (!next) editingDirtyRef.current = false;
    setEditingId(next);
  }, []);
  const refresh = useCallback(async () => {
    const serial = ++latestRead.current;
    const rows = await draftInbox.list();
    if (serial !== latestRead.current) return;
    setDrafts(rows);
    if (!touched.current && rows.length) setTab('review');
  }, []);

  useEffect(() => {
    if (!open) return;
    const load = () => { void refresh().catch(() => setError('无法读取本机待确认列表，请检查可用存储空间')); };
    load();
    const unsubscribe = onDraftDelivery(load);
    const before = document.activeElement;
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      unsubscribe();
      abortRef.current?.abort();
      editingDirtyRef.current = false;
      setEditingId(null);
      setPickerId(null);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [open, refresh]);

  useEffect(() => {
    if (!touched.current) setCityHint((prev) => prev || inferDefaultCity(existingPlaces));
  }, [existingPlaces]);

  const run = async (label: string, task: Task) => {
    if (abortRef.current) return;
    touched.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setOperation(label);
    setError(null);
    setNotice(null);
    try {
      const message = await task(controller.signal);
      if (message && !controller.signal.aborted) setNotice(message);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(getFriendlyErrorMessage(err));
        glassHaptics.reject();
      }
    } finally {
      try { await refresh(); }
      catch { setError('无法刷新待确认列表，请重新打开核对'); }
      abortRef.current = null;
      setOperation('');
    }
  };

  const handleClose = () => {
    if (pickingOnMap) return onCancelPick?.();
    if (dialog) return setDialog(null);
    if (pickerId) return setPickerId(null);
    if (busy) return;
    if (editingId) {
      if (editingDirtyRef.current) {
        setDialog({
          title: '放弃这条地点的修改？', label: '放弃', description: '原待确认内容会保留在这台设备上。',
          action: async () => {
            editingDirtyRef.current = false;
            setEditingId(null);
          },
        });
      } else {
        setEditingId(null);
      }
      return;
    }
    if (rawText.trim() || jsonText.trim()) {
      setDialog({
        title: '放弃未导入的内容？', label: '放弃', description: '已加入待确认的地点会保留在这台设备上。',
        action: async () => { onClose(); },
      });
    } else onClose();
  };

  useEffect(() => {
    if (!open) return;
    registerBackHandler?.(() => { handleClose(); return true; });
    const handleKey = (event: KeyboardEvent) => {
      if (dialog || pickerId || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        handleClose();
      }
      if (event.key !== 'Tab' || pickingOnMap || !sheetRef.current) return;
      const targets = Array.from(sheetRef.current.querySelectorAll<HTMLElement>(
        'button:enabled, input:enabled, textarea:enabled, a[href], summary, select:enabled',
      )).filter((el) => el.getClientRects().length > 0);
      const first = targets[0];
      const last = targets.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === sheetRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      registerBackHandler?.(null);
      window.removeEventListener('keydown', handleKey);
    };
  });

  const promptPlaceInputs = useMemo<CitywalkPlaceInput[]>(
    () =>
      existingPlaces.slice(0, 20).map((place) => ({
        id: place.id,
        name: place.name,
        coordinate: place.coordinate,
        amapCoordinate: place.amapCoordinate,
        category: place.category,
        tags: place.tags,
        district: extractDistrictFromAddress(place.address),
        city: extractCityFromAddress(place.address),
        address: place.address,
        status: place.status,
      })),
    [existingPlaces],
  );

  const handleCopyExternalPrompt = async () => {
    const city = cityHint.trim() || inferDefaultCity(existingPlaces) || '当前城市';
    const result = buildExternalAiPrompt({
      city,
      places: promptPlaceInputs,
      mode: 'walking',
    });
    const ok = await copyTextToClipboard(result.prompt);
    if (ok) {
      glassHaptics.confirm();
      setCopiedPrompt(true);
      onNotify?.('已复制提示词，贴给豆包 / ChatGPT / 千问后把攻略粘回这里即可', 'ok');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedPrompt(false);
      }, 2000);
    } else {
      glassHaptics.reject();
      onNotify?.('复制失败，请检查剪贴板权限', 'error');
    }
  };

  const changeTab = (value: Tab) => {
    touched.current = true;
    setPickerId(null);
    setTab(value);
    setError(null);
    setNotice(null);
  };

  const importBatch = async (batch: DraftBatch, kind: 'file' | 'paste', clearPaste = true) => {
    const count = await draftInbox.receive(batch, { kind });
    if (kind === 'paste' && clearPaste) setJsonText('');
    changeTab('review');
    glassHaptics.confirm();
    return `已加入 ${count} 个地点，选好位置后再存入`;
  };

  const handleParseGuide = () => run('正在拆解', async (signal) => {
    const text = rawText.trim();
    if (/^(?:\{|\[\s*\{|```(?:json)?\s*\{)/i.test(text)) {
      const message = await importBatch(parseDraftBatch(rawText), 'paste', false);
      setRawText('');
      return message;
    }
    const result = await parseMultiPlaceGuide({
      text, cityHint: cityHint.trim() || undefined, useAi: aiAvailable && useAiParse, signal,
    });
    signal.throwIfAborted();
    if (!result.items.length) throw new Error('没有拆出明确的店铺名，试试每行写一个地点');
    const batch = validateDraftBatch({
      formatVersion: 1,
      items: result.items.map((item) => ({
        name: item.name, addressHint: item.addressHint, cityHint: result.cityHint || cityHint || null,
        category: item.category ?? '店铺', tags: item.tags, note: buildPlaceNoteFromCandidate(item),
      })),
    });
    const count = await draftInbox.receive(batch, { kind: 'paste' });
    setRawText('');
    changeTab('review');
    return [`已拆出 ${count} 个地点`, result.warning].filter(Boolean).join('。');
  });

  const actions = { busy, run, confirm: setDialog };
  const dismiss = useDismissibleSheet({
    enabled: open && isMobile && !pickingOnMap && !busy && !dialog && !pickerId,
    onClose: handleClose,
    scrollRef: sheetRef,
  });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="draft-sheet"
          style={
            pickingOnMap
              ? { display: 'none' }
              : dismiss.scrimStyle
          }
          className={`modal-scrim ${isMobile ? 'bottom v14-dismissible-scrim' : 'center'}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={handleClose}
        >
          <motion.section
            ref={sheetRef}
            tabIndex={-1}
            className={`draft-sheet v13-cw-sheet ${isMobile ? 'mobile' : 'desktop'}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            style={dismiss.sheetStyle}
            transformTemplate={isMobile ? dismiss.sheetTransformTemplate : undefined}
            initial={reduceMotion ? { opacity: 0 } : isMobile ? { y: 64, opacity: 0 } : { scale: 0.96, opacity: 0 }}
            animate={isMobile ? { y: 0, opacity: 1 } : { scale: 1, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : isMobile ? { y: 56, opacity: 0 } : { scale: 0.96, opacity: 0 }}
            transition={GLASS_SPRING}
            onClick={(e) => e.stopPropagation()}
          >
            {isMobile && (
              <button
                className="v13-cw-grabber v14-sheet-grabber"
                aria-label="收起批量添加地点"
                {...dismiss.grabberProps}
              >
                <span className="am-grabber-bar" aria-hidden="true" />
              </button>
            )}

            <div className="v13-cw-head v14-sheet-drag-header" {...dismiss.headerProps}>
              <h2 id={titleId} className="v13-cw-title">批量添加地点</h2>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={handleClose}
                disabled={busy}
                aria-label="关闭窗口"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div className="draft-tabs">
              <LiquidGlassSegmented<Tab> ariaLabel="添加方式" value={tab} onChange={changeTab}
                disabled={busy || !!editingId || !!pickerId} svgRefraction={false}
                options={[
                  { value: 'guide', label: '攻略拆店' },
                  { value: 'import', label: '导入清单' },
                  { value: 'review', label: drafts.length ? `待确认 ${drafts.length}` : '待确认' },
                ]} />
            </div>
            {error && <div className="form-error-banner draft-message" role="alert">
              <AlertTriangle size={15} /><span>{error}</span>
            </div>}
            {(notice || operation) && <div className="v13-cw-notice draft-message" role="status">
              <Info size={15} /><span>{operation || notice}</span>
              {operation === '高德校对中' && <button type="button" className="draft-link"
                onClick={() => abortRef.current?.abort()}>停止</button>}
            </div>}
            {tab === 'guide' && (
            <div className="v13-cw-scroll">
              {/* 1. External AI prompt bridge + Paste guide input */}
              <div className="am-card v13-cw-card">
                <div className="v13-cw-section">
                  <div className="v13-cw-row-between">
                    <span className="v13-cw-label">整篇攻略批量拆店</span>
                    <button
                      type="button"
                      className="ya-btn ya-btn-secondary ya-btn-sm"
                      onClick={() => void handleCopyExternalPrompt()}
                    >
                      {copiedPrompt ? <Check size={14} strokeWidth={2.2} /> : <Copy size={14} strokeWidth={2} />}
                      <span>{copiedPrompt ? '已复制提示词' : '复制外部 AI 提示词'}</span>
                    </button>
                  </div>
                  <p className="v13-cw-sub">
                    生成游玩攻略后粘贴到下方，每次最多拆出 12 个地点。已有 JSON 文件可直接导入清单。
                  </p>
                </div>

                <div className="v13-cw-section">
                  <label className="v13-cw-label" htmlFor={cityId}>
                    目标城市（可选）
                  </label>
                  <input
                    id={cityId}
                    type="text"
                    className="v13-cw-input-inline"
                    placeholder="如 重庆、上海（留空自动识别）"
                    value={cityHint}
                    disabled={busy}
                    onChange={(e) => setCityHint(e.target.value)}
                  />

                  <label className="v13-cw-label" htmlFor={textId}>
                    整篇探店攻略
                  </label>
                  <textarea
                    id={textId}
                    className="v13-cw-textarea"
                    placeholder="粘贴小红书、豆包、ChatGPT 或公众号的探店笔记，支持 1. 2. 编号、箭头路线或每行一店…"
                    value={rawText}
                    disabled={busy}
                    onChange={(e) => setRawText(e.target.value)}
                  />

                  {aiAvailable && (
                    <div className="v13-cw-row-between">
                      <div>
                        <div id={aiSwitchLabelId} className="v13-cw-label">
                          用 AI 精细拆解
                        </div>
                        <p className="v13-cw-sub">
                          开启后将把上方文字发往你配置的模型接口
                        </p>
                      </div>
                      <LiquidGlassSwitch
                        checked={useAiParse}
                        onChange={setUseAiParse}
                        size="mobile"
                        svgRefraction={false}
                        ariaLabelledBy={aiSwitchLabelId}
                      />
                    </div>
                  )}

                  <button
                    type="button"
                    className="ya-btn v13-settings-primary"
                    disabled={!rawText.trim() || busy}
                    onClick={() => void handleParseGuide()}
                  >
                    {busy ? <span className="ya-breathe" /> : <Sparkles size={16} strokeWidth={2} />}
                    <span>{busy ? '正在拆解店铺…' : '拆解店铺'}</span>
                  </button>
                </div>
              </div>

            </div>
            )}
            {tab === 'import' && <DraftImportPanel {...actions} raw={jsonText} onRaw={setJsonText}
              onImport={importBatch} onReceived={() => changeTab('review')} />}
            <DraftReviewList {...actions} active={tab === 'review'} drafts={drafts}
              existingPlaces={existingPlaces} mapConfig={mapConfig} onImported={onImported}
              onPickOnMap={onPickOnMap} onImport={() => changeTab('import')}
              editingId={editingId} onEditingChange={handleEditingChange}
              onEditingDirtyChange={setEditingDirty}
              pickerId={pickerId} onPickerChange={setPickerId} />
          </motion.section>
        </motion.div>
      )}
      {open && dialog && <GlassConfirmDialog key="draft-confirm" open title={dialog.title} description={dialog.description}
            confirmLabel={dialog.label} tone={dialog.tone} busy={busy}
            onCancel={() => setDialog(null)}
            onConfirm={() => {
              setDialog(null);
              void run(dialog.label, dialog.action);
            }} />}
    </AnimatePresence>
  );
}
