import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Link2,
  MapPin,
  PenLine,
  X,
} from 'lucide-react';
import type { LinkParseResult } from '../../api/types';
import { isNativeApp, resolveGatewayBaseUrl } from '../../local/amapKeys';
import { localStore } from '../../local/localStore';
import { sanitizeExternalUrl } from '../../local/urlSafety';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { readClipboardText } from '../../utils/nativeBridge';
import '../../styles/v12-settings-share.css';

export interface MobileAddDraftPrefill {
  name?: string;
  address?: string;
  category?: string;
  note?: string;
  linkUrl?: string;
  linkTitle?: string;
}

interface MobileAddPlaceSheetProps {
  open: boolean;
  onClose: () => void;
  onProceedToForm: (prefill?: MobileAddDraftPrefill) => void;
  onPickOnMap: () => void;
  onMarkMyLocation: () => Promise<void>;
}

const LINK_OR_SHARE_RE = /https?:\/\/|xhslink|xiaohongshu|douyin|dianping|【|】/i;
const MANUAL_PASTE_HINT = '可长按输入框粘贴';

async function extractLocalDraft(text: string): Promise<MobileAddDraftPrefill> {
  const { link, fallbackNote } = await localStore.extractLink(text);
  const name = link?.title || text.match(/[「【《]([^」】》]{2,40})[」】》]/)?.[1]?.trim();
  const context = text.replace(/https?:\/\/[^\s"'<>）)】]+/gi, '').trim();
  return {
    name,
    linkUrl: link?.url,
    linkTitle: link?.title || undefined,
    note: (fallbackNote || (context !== name ? context : '')).slice(0, 300) || undefined,
  };
}

export function MobileAddPlaceSheet({
  open,
  onClose,
  onProceedToForm,
  onPickOnMap,
  onMarkMyLocation,
}: MobileAddPlaceSheetProps) {
  const [inputText, setInputText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [localDraft, setLocalDraft] = useState<{ text: string; draft: MobileAddDraftPrefill } | null>(null);
  const [onlineDraft, setOnlineDraft] = useState<MobileAddDraftPrefill | null>(null);
  const [parseError, setParseError] = useState('');
  const [inlineHint, setInlineHint] = useState('');
  const [markingLocation, setMarkingLocation] = useState(false);
  const reduceMotion = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const onlineRequest = useRef<AbortController | null>(null);
  const inputRevision = useRef(0);
  const onlineHintId = useId();

  const trimmed = inputText.trim();
  const looksLikeLinkOrShare = LINK_OR_SHARE_RE.test(trimmed);
  const localPreview = localDraft?.text === trimmed ? localDraft.draft : null;
  const parsed = onlineDraft ?? (localPreview?.linkUrl || localPreview?.name ? localPreview : null);
  const canPaste = isNativeApp() ||
    (typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function');

  const cancelOnlineParse = useCallback(() => {
    onlineRequest.current?.abort();
    onlineRequest.current = null;
    setParsing(false);
  }, []);

  const updateInput = useCallback((text: string) => {
    inputRevision.current += 1;
    cancelOnlineParse();
    setInputText(text);
    setOnlineDraft(null);
    setParseError('');
    setInlineHint('');
  }, [cancelOnlineParse]);

  useEffect(() => {
    if (!open) updateInput('');
    return () => {
      onlineRequest.current?.abort();
      inputRevision.current += 1;
    };
  }, [open, updateInput]);

  useEffect(() => {
    if (!open || !looksLikeLinkOrShare) return;
    let cancelled = false;
    void extractLocalDraft(trimmed).then((draft) => {
      if (!cancelled) setLocalDraft({ text: trimmed, draft });
    });
    return () => { cancelled = true; };
  }, [open, trimmed, looksLikeLinkOrShare]);

  const runOnlineParse = async () => {
    if (!trimmed || onlineRequest.current) return;
    const controller = new AbortController();
    onlineRequest.current = controller;
    setParsing(true);
    setParseError('');
    setInlineHint('');
    try {
      const response = await fetch(`${resolveGatewayBaseUrl()}/api/v1/links/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ text: trimmed }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result: LinkParseResult = await response.json();
      if (controller.signal.aborted) return;
      setOnlineDraft({
        name: result.suggestedName || result.title || undefined,
        address: result.suggestedAddress || undefined,
        category: result.suggestedCategory || undefined,
        note: result.suggestedNote || undefined,
        linkUrl: result.url ? sanitizeExternalUrl(result.url) || undefined : undefined,
        linkTitle: result.title || undefined,
      });
      glassHaptics.confirm();
    } catch {
      if (controller.signal.aborted) return;
      glassHaptics.reject();
      setParseError('联网识别失败。可继续填写，或检查网络后重试');
    } finally {
      if (onlineRequest.current === controller) {
        onlineRequest.current = null;
        setParsing(false);
      }
    }
  };

  const handleClipboardPaste = async () => {
    const revision = ++inputRevision.current;
    setInlineHint('');
    try {
      const clipboard = await readClipboardText();
      if (inputRevision.current !== revision) return;
      const text = clipboard?.trim();
      if (text) updateInput(text);
      else setInlineHint(MANUAL_PASTE_HINT);
    } catch {
      if (inputRevision.current === revision) setInlineHint(MANUAL_PASTE_HINT);
    }
  };

  const handleClose = () => {
    updateInput('');
    onClose();
  };

  const handleConfirm = async () => {
    cancelOnlineParse();
    const revision = inputRevision.current;
    const draft = trimmed
      ? onlineDraft ?? localPreview ?? (looksLikeLinkOrShare ? await extractLocalDraft(trimmed) : { name: trimmed })
      : undefined;
    if (inputRevision.current !== revision) return;
    onProceedToForm(draft);
    handleClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-scrim bottom"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={handleClose}
        >
          <motion.section
            className="am-add-sheet v12-add-sheet am-motion-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="添加地点"
            initial={reduceMotion ? { opacity: 0 } : { y: 64, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { y: 56, opacity: 0 }}
            transition={GLASS_SPRING}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="am-grabber-bar" style={{ marginTop: 8, marginBottom: 0 }} aria-hidden="true" />
            <div className="am-add-head">
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={handleClose}
                aria-label="返回"
              >
                <ChevronLeft size={19} strokeWidth={2.2} />
              </button>
              <h3>添加地点</h3>
              <button
                type="button"
                className={`am-circle-confirm${trimmed ? '' : ' v12-add-confirm-empty'}`}
                onClick={() => void handleConfirm()}
                aria-label="继续填写地点"
                title="进入完整地点表单"
              >
                <Check size={19} strokeWidth={2.5} />
              </button>
            </div>

            {/* Paste social link capsule */}
            <div className="am-add-input-box">
              <div className="am-add-search-pill">
                <Link2 size={16} strokeWidth={2} className="am-search-ico" />
                <input
                  ref={inputRef}
                  type="text"
                  className="am-add-search-input"
                  placeholder="粘贴链接或分享文案"
                  aria-label="链接或分享文案"
                  value={inputText}
                  onChange={(e) => updateInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleConfirm();
                    }
                  }}
                />
                {inputText ? (
                  <button
                    type="button"
                    className="am-input-clear"
                    onClick={() => {
                      updateInput('');
                      inputRef.current?.focus();
                    }}
                    aria-label="清空输入"
                  >
                    <X size={13} strokeWidth={2.2} />
                  </button>
                ) : canPaste ? (
                  <button
                    type="button"
                    className="am-inline-paste-btn"
                    onClick={() => void handleClipboardPaste()}
                  >
                    粘贴
                  </button>
                ) : null}
              </div>

              {(inlineHint || (!canPaste && !inputText)) && (
                <p className="am-add-inline-hint" role="status">{inlineHint || MANUAL_PASTE_HINT}</p>
              )}
            </div>

            <div className="am-add-scroll">
              {trimmed && (
                <div className="v12-add-online">
                  <button
                    type="button"
                    className="ya-btn ya-btn-secondary ya-btn-sm"
                    aria-describedby={parsing ? undefined : onlineHintId}
                    onClick={parsing ? cancelOnlineParse : () => void runOnlineParse()}
                  >
                    {parsing ? '取消识别' : '联网识别'}
                  </button>
                  <span id={onlineHintId} role="status">
                    {parsing ? '正在联网识别…' : '点击后将把文本发往服务器解析'}
                  </span>
                </div>
              )}
              {parseError && (
                <p className="form-error-banner" role="alert">
                  {parseError}
                </p>
              )}

              {parsed && (
                <div className="am-card am-parsed-card">
                  <div className="am-parsed-head">
                    <span className="am-parsed-badge">
                      <Link2 size={13} strokeWidth={2} />
                      <span>{onlineDraft ? '联网识别结果' : '本地提取结果'}</span>
                    </span>
                    {parsed.category && (
                      <span className="ya-badge primary">{parsed.category}</span>
                    )}
                  </div>
                  <div className="am-parsed-title">
                    {parsed.name || '未识别到地名'}
                  </div>
                  {parsed.address && (
                    <div className="am-parsed-sub">地址：{parsed.address}</div>
                  )}
                  {parsed.linkUrl && <div className="am-parsed-url">{parsed.linkUrl}</div>}
                  <button
                    type="button"
                    className="ya-btn ya-btn-primary am-full-btn"
                    onClick={() => void handleConfirm()}
                  >
                    继续填写
                  </button>
                </div>
              )}

              {/* Directly actionable map/manual creation methods */}
              <div className="am-card am-grouped-list">
                <div className="am-list-row-wrap">
                  <button
                    type="button"
                    className="am-list-row"
                    onClick={() => {
                      handleClose();
                      onPickOnMap();
                    }}
                  >
                    <span className="am-action-icon-circle">
                      <MapPin size={18} strokeWidth={1.9} />
                    </span>
                    <span className="am-list-main">
                      <span className="am-list-title">地图选点</span>
                    </span>
                    <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                  </button>
                </div>

                <div className="am-list-row-wrap">
                  <button
                    type="button"
                    className="am-list-row"
                    disabled={markingLocation}
                    onClick={() => {
                      setMarkingLocation(true);
                      void onMarkMyLocation().finally(() => setMarkingLocation(false));
                    }}
                  >
                    <span className="am-action-icon-circle">
                      {markingLocation ? (
                        <span className="ya-breathe" />
                      ) : (
                        <Crosshair size={18} strokeWidth={1.9} />
                      )}
                    </span>
                    <span className="am-list-main">
                      <span className="am-list-title">
                        {markingLocation ? '正在定位…' : '当前位置'}
                      </span>
                    </span>
                    <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                  </button>
                </div>

                <div className="am-list-row-wrap">
                  <button
                    type="button"
                    className="am-list-row"
                    onClick={() => void handleConfirm()}
                  >
                    <span className="am-action-icon-circle">
                      <PenLine size={18} strokeWidth={1.9} />
                    </span>
                    <span className="am-list-main">
                      <span className="am-list-title">手动填写</span>
                    </span>
                    <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                  </button>
                </div>
              </div>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
