import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  KeyRound,
  Link2,
  MapPin,
  PenLine,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { api, getFriendlyErrorMessage } from '../../api/client';
import type { LinkParseResult, Poi } from '../../api/types';
import { isNativeApp, resolveGatewayBaseUrl } from '../../local/amapKeys';
import { localStore } from '../../local/localStore';
import { sanitizeExternalUrl } from '../../local/urlSafety';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { readClipboardText } from '../../utils/nativeBridge';
import '../../styles/v12-settings-share.css';

export interface MobileAddDraftPrefill {
  providerId?: string;
  name?: string;
  address?: string;
  province?: string;
  city?: string;
  district?: string;
  adcode?: string;
  category?: string;
  note?: string;
  linkUrl?: string;
  linkTitle?: string;
}

interface MobileAddPlaceSheetProps {
  open: boolean;
  canSearchPoi: boolean;
  onClose: () => void;
  onProceedToForm: (prefill?: MobileAddDraftPrefill) => void;
  onSelectPoi: (poi: Poi) => void;
  onPickOnMap: () => void;
  onMarkMyLocation: () => Promise<void>;
  onOpenKeyGuide?: () => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
}

const LINK_OR_SHARE_RE = /https?:\/\/|xhslink|xiaohongshu|douyin|dianping|【|】/i;
const MANUAL_PASTE_HINT = '可长按输入框粘贴';

function formatPoiSubtitle(poi: Poi): string {
  const address = poi.address?.trim() || '';
  const areaParts: string[] = [];
  for (const raw of [poi.city, poi.district]) {
    const part = raw?.trim();
    if (!part) continue;
    if (areaParts.includes(part)) continue;
    if (address && address.includes(part)) continue;
    areaParts.push(part);
  }
  const parts = address ? [...areaParts, address] : areaParts;
  if (parts.length > 0) return parts.join(' · ');
  return poi.province?.trim() || '查看地图位置';
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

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
  canSearchPoi,
  onClose,
  onProceedToForm,
  onSelectPoi,
  onPickOnMap,
  onMarkMyLocation,
  onOpenKeyGuide,
  registerBackHandler,
}: MobileAddPlaceSheetProps) {
  const [view, setView] = useState<'main' | 'search'>('main');
  const [inputText, setInputText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [localDraft, setLocalDraft] = useState<{ text: string; draft: MobileAddDraftPrefill } | null>(null);
  const [onlineDraft, setOnlineDraft] = useState<MobileAddDraftPrefill | null>(null);
  const [parseError, setParseError] = useState('');
  const [inlineHint, setInlineHint] = useState('');
  const [markingLocation, setMarkingLocation] = useState(false);

  // POI search subview state
  const [poiQuery, setPoiQuery] = useState('');
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const [poiResults, setPoiResults] = useState<Poi[]>([]);
  const [poiPage, setPoiPage] = useState(1);
  const [poiHasMore, setPoiHasMore] = useState(false);
  const [poiLoading, setPoiLoading] = useState(false);
  const [poiLoadingMore, setPoiLoadingMore] = useState(false);
  const [poiError, setPoiError] = useState('');
  const [poiSearched, setPoiSearched] = useState(false);

  const reduceMotion = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const poiInputRef = useRef<HTMLInputElement>(null);
  const onlineRequest = useRef<AbortController | null>(null);
  const poiRequest = useRef<AbortController | null>(null);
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

  const resetPoiSearch = useCallback(() => {
    poiRequest.current?.abort();
    poiRequest.current = null;
    setPoiQuery('');
    setLastSearchedQuery('');
    setPoiResults([]);
    setPoiPage(1);
    setPoiHasMore(false);
    setPoiLoading(false);
    setPoiLoadingMore(false);
    setPoiError('');
    setPoiSearched(false);
  }, []);

  const updateInput = useCallback((text: string) => {
    inputRevision.current += 1;
    cancelOnlineParse();
    setInputText(text);
    setOnlineDraft(null);
    setParseError('');
    setInlineHint('');
  }, [cancelOnlineParse]);

  const returnToMainView = useCallback(() => {
    poiRequest.current?.abort();
    poiRequest.current = null;
    setPoiLoading(false);
    setPoiLoadingMore(false);
    setView('main');
  }, []);

  useEffect(() => {
    if (!open) {
      updateInput('');
      resetPoiSearch();
      setView('main');
    }
    return () => {
      onlineRequest.current?.abort();
      poiRequest.current?.abort();
      inputRevision.current += 1;
    };
  }, [open, updateInput, resetPoiSearch]);

  useEffect(() => {
    if (!registerBackHandler) return;
    if (open && view === 'search') {
      registerBackHandler(() => {
        returnToMainView();
        return true;
      });
    } else {
      registerBackHandler(null);
    }
    return () => registerBackHandler(null);
  }, [open, view, registerBackHandler, returnToMainView]);

  useEffect(() => {
    if (!open || view !== 'search' || !canSearchPoi) return;
    const frame = window.requestAnimationFrame(() => {
      poiInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, view, canSearchPoi]);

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
    resetPoiSearch();
    setView('main');
    onClose();
  };

  const runPoiSearch = async (nextPage = 1, explicitQuery?: string) => {
    const query = (explicitQuery ?? (nextPage === 1 ? poiQuery : lastSearchedQuery)).trim();
    if (!query || !canSearchPoi) return;
    poiRequest.current?.abort();
    const controller = new AbortController();
    poiRequest.current = controller;
    if (nextPage === 1) {
      setPoiLoading(true);
      setPoiLoadingMore(false);
      setLastSearchedQuery(query);
    } else {
      setPoiLoadingMore(true);
    }
    setPoiError('');
    try {
      const res = await api.searchPoi({ q: query, page: nextPage, pageSize: 10 }, controller.signal);
      if (controller.signal.aborted) return;
      setPoiSearched(true);
      setPoiPage(res.page);
      setPoiHasMore(res.hasMore);
      setPoiResults((prev) => {
        if (nextPage === 1) return res.items;
        const seen = new Set(prev.map((item) => item.providerId));
        return [...prev, ...res.items.filter((item) => !seen.has(item.providerId))];
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      glassHaptics.reject();
      setPoiError(getFriendlyErrorMessage(err, '高德地点搜索失败，请检查网络后重试'));
    } finally {
      if (poiRequest.current === controller) {
        poiRequest.current = null;
        setPoiLoading(false);
        setPoiLoadingMore(false);
      }
    }
  };

  const handleSelectPoiItem = (poi: Poi) => {
    glassHaptics.confirm();
    onSelectPoi(poi);
    handleClose();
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

  const isSearchView = view === 'search';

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
            className={`am-add-sheet v12-add-sheet am-motion-sheet${isSearchView && canSearchPoi ? ' v12-add-sheet-search' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label={isSearchView ? '搜索添加' : '添加地点'}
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
                onClick={isSearchView ? returnToMainView : handleClose}
                aria-label={isSearchView ? '返回添加地点' : '返回'}
              >
                <ChevronLeft size={19} strokeWidth={2.2} />
              </button>
              <h3>{isSearchView ? '搜索添加' : '添加地点'}</h3>
              {isSearchView ? (
                <span className="v12-add-head-spacer" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  className={`am-circle-confirm${trimmed ? '' : ' v12-add-confirm-empty'}`}
                  onClick={() => void handleConfirm()}
                  aria-label="继续填写地点"
                  title="进入完整地点表单"
                >
                  <Check size={19} strokeWidth={2.5} />
                </button>
              )}
            </div>

            {isSearchView ? (
              !canSearchPoi ? (
                <div className="am-add-scroll">
                  <div className="am-card v12-poi-empty-card">
                    <span className="am-action-icon-circle v12-poi-empty-ico" aria-hidden="true">
                      <KeyRound size={20} strokeWidth={1.9} />
                    </span>
                    <div className="v12-poi-empty-title">
                      配置高德地图 Key 后，即可按地名在线搜索添加
                    </div>
                    <p className="v12-poi-empty-sub">
                      直接复用高德 Web 端 JS Key，无需额外申请第二个 Key
                    </p>
                    {onOpenKeyGuide && (
                      <button
                        type="button"
                        className="ya-btn ya-btn-primary am-full-btn"
                        onClick={() => {
                          handleClose();
                          onOpenKeyGuide();
                        }}
                      >
                        <KeyRound size={15} strokeWidth={1.9} />
                        <span>去配置高德 Key</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="am-add-input-box">
                    <div className="v12-poi-search-row">
                      <div className="am-add-search-pill v12-poi-search-pill">
                        <Search size={16} strokeWidth={2} className="am-search-ico" aria-hidden="true" />
                        <input
                          ref={poiInputRef}
                          type="search"
                          enterKeyHint="search"
                          className="am-add-search-input"
                          placeholder="输入地名、地标或地址，如 解放碑"
                          aria-label="搜索高德地点"
                          value={poiQuery}
                          onChange={(e) => setPoiQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              void runPoiSearch(1);
                            }
                          }}
                        />
                        {poiQuery && (
                          <button
                            type="button"
                            className="am-input-clear"
                            onClick={() => {
                              poiRequest.current?.abort();
                              poiRequest.current = null;
                              setPoiQuery('');
                              setPoiError('');
                              setPoiLoading(false);
                              setPoiLoadingMore(false);
                              poiInputRef.current?.focus();
                            }}
                            aria-label="清空搜索词"
                          >
                            <X size={13} strokeWidth={2.2} />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className="ya-btn ya-btn-primary v12-poi-search-btn"
                        disabled={!poiQuery.trim() || poiLoading}
                        onClick={() => void runPoiSearch(1)}
                      >
                        {poiLoading ? <span className="ya-breathe" /> : '搜索'}
                      </button>
                    </div>
                  </div>

                  <div className="am-add-scroll v12-poi-scroll">
                    {poiLoading && (
                      <div className="am-card v12-poi-status-card" role="status">
                        <span className="ya-breathe" />
                        <span>正在搜索高德地点…</span>
                      </div>
                    )}

                    {!poiLoading && poiError && (
                      <div className="am-card v12-poi-error-card" role="alert">
                        <div className="v12-poi-error-head">
                          <AlertCircle size={16} strokeWidth={2} />
                          <span>{poiError}</span>
                        </div>
                        <button
                          type="button"
                          className="ya-btn ya-btn-secondary ya-btn-sm"
                          onClick={() => void runPoiSearch(1, poiQuery.trim() || lastSearchedQuery)}
                        >
                          <RefreshCw size={14} strokeWidth={1.9} />
                          <span>重试</span>
                        </button>
                      </div>
                    )}

                    {!poiLoading && !poiError && !poiSearched && (
                      <p className="v12-poi-initial-hint">
                        输入地名或地标后点击「搜索」，选中即可自动填入坐标与地址
                      </p>
                    )}

                    {!poiLoading && !poiError && poiSearched && poiResults.length === 0 && (
                      <div className="am-card v12-poi-empty-card" role="status">
                        <div className="v12-poi-empty-title">
                          未找到相关地点，试试换个关键词或地图选点
                        </div>
                        <button
                          type="button"
                          className="ya-btn ya-btn-secondary ya-btn-sm"
                          onClick={() => {
                            handleClose();
                            onPickOnMap();
                          }}
                        >
                          <MapPin size={14} strokeWidth={1.9} />
                          <span>地图选点</span>
                        </button>
                      </div>
                    )}

                    {!poiLoading && poiResults.length > 0 && (
                      <>
                        <div className="am-card am-grouped-list v12-poi-results-list">
                          {poiResults.map((poi) => (
                            <div key={poi.providerId} className="am-list-row-wrap">
                              <button
                                type="button"
                                className="am-list-row v12-poi-row"
                                onClick={() => handleSelectPoiItem(poi)}
                              >
                                <span className="am-action-icon-circle v12-poi-row-ico" aria-hidden="true">
                                  <MapPin size={17} strokeWidth={1.9} />
                                </span>
                                <span className="am-list-main v12-poi-row-main">
                                  <span className="am-list-title v12-poi-name">{poi.name}</span>
                                  <span className="v12-poi-sub">{formatPoiSubtitle(poi)}</span>
                                </span>
                                <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                              </button>
                            </div>
                          ))}
                        </div>

                        {poiHasMore && (
                          <button
                            type="button"
                            className="ya-btn ya-btn-secondary v12-poi-more-btn"
                            disabled={poiLoadingMore}
                            onClick={() => void runPoiSearch(poiPage + 1)}
                          >
                            {poiLoadingMore ? (
                              <>
                                <span className="ya-breathe" />
                                <span>加载中…</span>
                              </>
                            ) : (
                              '加载更多'
                            )}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </>
              )
            ) : (
              <>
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

                  {/* Directly actionable search/map/manual creation methods */}
                  <div className="am-card am-grouped-list">
                    <div className="am-list-row-wrap">
                      <button
                        type="button"
                        className="am-list-row"
                        onClick={() => {
                          glassHaptics.selection();
                          setView('search');
                        }}
                      >
                        <span className="am-action-icon-circle">
                          <Search size={18} strokeWidth={1.9} />
                        </span>
                        <span className="am-list-main">
                          <span className="am-list-title">搜索添加</span>
                        </span>
                        <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                      </button>
                    </div>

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
              </>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
