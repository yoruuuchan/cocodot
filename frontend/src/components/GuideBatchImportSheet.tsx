// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  Copy,
  Info,
  ListChecks,
  MapPin,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api, getFriendlyErrorMessage } from '../api/client';
import type { MapConfig, PlaceDetail, PlaceSummary } from '../api/types';
import { hasLocalAiConfig } from '../local/aiConfig';
import type { McpPoiCandidate, McpToolTrace } from '../local/amapMcp';
import {
  buildExternalAiPrompt,
  parseMultiPlaceGuide,
  resolveGuideCandidates,
  type CitywalkPlaceInput,
  type GuidePlaceCandidate,
  type ResolvedGuideCandidate,
} from '../local/citywalkAssistant';
import { haversineMeters } from '../local/coords';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import { copyTextToClipboard } from '../utils/sharing';
import { LiquidGlassSwitch } from './glass/LiquidGlassSwitch';
import '../styles/v13-citywalk.css';

export interface GuideBatchImportSheetProps {
  open: boolean;
  isMobile: boolean;
  mapConfig: MapConfig | null;
  existingPlaces: PlaceSummary[];
  onImported: (created: PlaceDetail[]) => Promise<void> | void;
  onNotify?: (text: string, tone?: 'ok' | 'info' | 'error') => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
  onClose: () => void;
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s·\-—_()（）【】「」『』\[\]"'.,，。!！?？]/g, '');
}

export function findDuplicateExistingPlace(
  poi: McpPoiCandidate | null,
  candidateName: string,
  existingPlaces: readonly PlaceSummary[],
): PlaceSummary | null {
  const candidateKey = normalizeName(candidateName);
  const poiKey = poi ? normalizeName(poi.name) : '';

  for (const existing of existingPlaces) {
    const existingKey = normalizeName(existing.name);
    if (existingKey && (existingKey === candidateKey || (poiKey && existingKey === poiKey))) {
      return existing;
    }
    if (poi && haversineMeters(existing.coordinate, poi.coordinate) < 80) {
      return existing;
    }
  }
  return null;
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
  const [aiAvailable, setAiAvailable] = useState(() => hasLocalAiConfig());

  const [parsing, setParsing] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const [candidates, setCandidates] = useState<GuidePlaceCandidate[]>([]);
  const [resolvedMap, setResolvedMap] = useState<Record<string, ResolvedGuideCandidate>>({});
  const [selectedPois, setSelectedPois] = useState<Record<string, McpPoiCandidate>>({});
  const [traces, setTraces] = useState<McpToolTrace[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const titleId = useId();
  const cityId = useId();
  const textId = useId();
  const aiSwitchLabelId = useId();
  const reduceMotion = useReducedMotion();
  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const cancelRunning = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cancelRunning();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, [cancelRunning]);

  useEffect(() => {
    if (!open) {
      cancelRunning();
      setParsing(false);
      setResolving(false);
      setSaving(false);
      return;
    }
    setAiAvailable(hasLocalAiConfig());
    setUseAiParse(false);
    setCityHint((prev) => prev || inferDefaultCity(existingPlaces));
  }, [open, existingPlaces, cancelRunning]);

  const handleClose = useCallback(() => {
    if (saving) return;
    cancelRunning();
    onClose();
  }, [saving, cancelRunning, onClose]);

  useEffect(() => {
    if (!registerBackHandler) return;
    if (!open) {
      registerBackHandler(null);
      return;
    }
    registerBackHandler(() => {
      handleClose();
      return true;
    });
    return () => registerBackHandler(null);
  }, [open, registerBackHandler, handleClose]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleClose]);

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

  const handleParseGuide = async () => {
    const trimmed = rawText.trim();
    if (!trimmed || parsing || resolving || saving) return;
    cancelRunning();
    const controller = new AbortController();
    abortRef.current = controller;
    setParsing(true);
    setError(null);
    setNotice(null);
    setResolvedMap({});
    setSelectedPois({});
    setTraces([]);

    try {
      const result = await parseMultiPlaceGuide({
        text: trimmed,
        cityHint: cityHint.trim() || undefined,
        useAi: aiAvailable && useAiParse,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setCandidates(result.items);
      if (result.cityHint && !cityHint.trim()) {
        setCityHint(result.cityHint);
      }
      if (result.items.length === 0) {
        setNotice('没有拆出明确的店铺名，试试把每个地点写成一行或带编号（如 1. 山城巷）');
      } else if (result.warning) {
        setNotice(result.warning);
      } else if (result.usedAi) {
        setNotice(`已用 AI 精细拆出 ${result.items.length} 个候选店铺，下一步点「高德校对位置」`);
      } else {
        setNotice(`本地已拆出 ${result.items.length} 个候选店铺，下一步点「高德校对位置」`);
      }
      glassHaptics.confirm();
    } catch (err) {
      if (controller.signal.aborted) return;
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(err, '攻略拆解失败，请稍后重试'));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setParsing(false);
    }
  };

  const handleResolveLocations = async () => {
    const activeCandidates = candidates.filter((item) => item.selected);
    if (activeCandidates.length === 0 || resolving || parsing || saving) return;

    cancelRunning();
    const controller = new AbortController();
    abortRef.current = controller;
    setResolving(true);
    setError(null);
    setNotice(null);

    try {
      const result = await resolveGuideCandidates(activeCandidates, {
        cityHint: cityHint.trim() || undefined,
        fallbackSdk: mapConfig?.sdk ?? null,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      const nextResolved: Record<string, ResolvedGuideCandidate> = {};
      const nextSelectedPois: Record<string, McpPoiCandidate> = {};
      let matchedCount = 0;

      for (const item of result.items) {
        nextResolved[item.candidate.id] = item;
        if (item.primaryMatch) {
          nextSelectedPois[item.candidate.id] = item.primaryMatch;
          matchedCount += 1;
        }
      }

      setResolvedMap(nextResolved);
      setSelectedPois(nextSelectedPois);
      setTraces(result.traces);

      if (matchedCount === 0) {
        setNotice('未在高德查到坐标，请确认已填写高德 Key 或补充城市名后重试');
      } else {
        setNotice(`已为 ${matchedCount} / ${activeCandidates.length} 个店铺校对高德位置，勾选后即可批量存入`);
      }
      glassHaptics.confirm();
    } catch (err) {
      if (controller.signal.aborted) return;
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(err, '高德位置校对失败，请检查网络或高德 Key 配置'));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setResolving(false);
    }
  };

  const toggleCandidate = (id: string) => {
    glassHaptics.selection();
    setCandidates((prev) =>
      prev.map((item) => (item.id === id ? { ...item, selected: !item.selected } : item)),
    );
  };

  const chooseAlternativePoi = (candidateId: string, poi: McpPoiCandidate) => {
    glassHaptics.selection();
    setSelectedPois((prev) => ({ ...prev, [candidateId]: poi }));
  };

  const readyToSaveItems = useMemo(() => {
    return candidates
      .filter((item) => item.selected && Boolean(selectedPois[item.id]))
      .map((item) => ({
        candidate: item,
        poi: selectedPois[item.id],
        duplicate: findDuplicateExistingPlace(selectedPois[item.id], item.name, existingPlaces),
      }));
  }, [candidates, selectedPois, existingPlaces]);

  const newSaveCount = useMemo(
    () => readyToSaveItems.filter((entry) => !entry.duplicate).length,
    [readyToSaveItems],
  );

  const handleBatchSave = async () => {
    if (readyToSaveItems.length === 0 || saving) return;
    setSaving(true);
    setError(null);

    const createdPlaces: PlaceDetail[] = [];
    let skippedDuplicate = 0;
    let failed = 0;
    const runtimeExisting = [...existingPlaces];

    try {
      for (const { candidate, poi } of readyToSaveItems) {
        const dup = findDuplicateExistingPlace(poi, candidate.name, runtimeExisting);
        if (dup) {
          skippedDuplicate += 1;
          continue;
        }
        try {
          const created = await api.createPlace({
            name: poi.name || candidate.name,
            coordinate: poi.coordinate,
            address: poi.address ?? candidate.addressHint ?? null,
            province: poi.province ?? null,
            city: poi.city ?? (cityHint.trim() || null),
            district: poi.district ?? null,
            adcode: poi.adcode ?? null,
            category: candidate.category ?? '店铺',
            tags: candidate.tags,
            status: 'want_to_go',
            note: buildPlaceNoteFromCandidate(candidate),
          });
          createdPlaces.push(created);
          runtimeExisting.push(created);
        } catch {
          failed += 1;
        }
      }

      if (createdPlaces.length > 0) {
        await onImported(createdPlaces);
      }
      const summary = formatBatchImportSummary({
        created: createdPlaces.length,
        skippedDuplicate,
        failed,
      });
      if (createdPlaces.length > 0) {
        glassHaptics.confirm();
        onNotify?.(summary, failed > 0 ? 'info' : 'ok');
        onClose();
      } else {
        glassHaptics.selection();
        setNotice(summary);
        onNotify?.(summary, failed > 0 ? 'error' : 'info');
      }
    } finally {
      setSaving(false);
    }
  };

  const traceSummary = useMemo(() => {
    const mcpOk = traces.filter((t) => t.source === 'amap-mcp' && t.ok).length;
    const fallbackOk = traces.filter((t) => t.source === 'amap-fallback' && t.ok).length;
    const failed = traces.filter((t) => !t.ok).length;
    return { mcpOk, fallbackOk, failed };
  }, [traces]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className={`modal-scrim ${isMobile ? 'bottom' : 'center'}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={handleClose}
        >
          <motion.section
            className={`v13-cw-sheet ${isMobile ? 'mobile' : 'desktop'}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={reduceMotion ? { opacity: 0 } : isMobile ? { y: 48, opacity: 0 } : { scale: 0.96, opacity: 0 }}
            animate={isMobile ? { y: 0, opacity: 1 } : { scale: 1, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : isMobile ? { y: 40, opacity: 0 } : { scale: 0.96, opacity: 0 }}
            transition={GLASS_SPRING}
            onClick={(e) => e.stopPropagation()}
          >
            {isMobile && (
              <button
                type="button"
                className="v13-cw-grabber"
                aria-label="收起整篇攻略批量拆店"
                onClick={handleClose}
              >
                <span className="am-grabber-bar" aria-hidden="true" />
              </button>
            )}

            <div className="v13-cw-head">
              <h2 id={titleId} className="v13-cw-title">整篇攻略批量拆店</h2>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={handleClose}
                disabled={saving}
                aria-label="关闭窗口"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div className="v13-cw-scroll">
              {/* 1. External AI prompt bridge + Paste guide input */}
              <div className="am-card v13-cw-card">
                <div className="v13-cw-section">
                  <div className="v13-cw-row-between">
                    <span className="v13-cw-label">零 AI Key 玩法</span>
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
                    复制给豆包、ChatGPT 或千问生成带日落时段的探店清单，再整段粘贴到下方一键落图。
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
                    disabled={!rawText.trim() || parsing || resolving || saving}
                    onClick={() => void handleParseGuide()}
                  >
                    {parsing ? <span className="ya-breathe" /> : <Sparkles size={16} strokeWidth={2} />}
                    <span>{parsing ? '正在拆解店铺…' : '拆解店铺'}</span>
                  </button>
                </div>
              </div>

              {error && (
                <p className="form-error-banner" role="alert">
                  <AlertTriangle size={14} strokeWidth={2} />
                  <span>{error}</span>
                </p>
              )}

              {notice && (
                <div className="v13-cw-notice" role="status">
                  <Info size={15} strokeWidth={2} aria-hidden="true" />
                  <span>{notice}</span>
                </div>
              )}

              {/* 2. Parsed candidates & AMap coordinate calibration */}
              {candidates.length > 0 && (
                <div className="am-card v13-cw-card">
                  <div className="v13-cw-section">
                    <div className="v13-cw-row-between">
                      <span className="v13-cw-label">
                        已拆出 {candidates.length} 个候选店铺
                      </span>
                      <button
                        type="button"
                        className="ya-btn ya-btn-secondary ya-btn-sm"
                        disabled={
                          resolving ||
                          saving ||
                          candidates.every((item) => !item.selected)
                        }
                        onClick={() => void handleResolveLocations()}
                      >
                        {resolving ? (
                          <span className="ya-breathe" />
                        ) : (
                          <Search size={14} strokeWidth={2} />
                        )}
                        <span>{resolving ? '校对中…' : '高德校对位置'}</span>
                      </button>
                    </div>

                    {traces.length > 0 && (
                      <div className="v13-cw-trace-bar" aria-label="高德位置校对来源">
                        {traceSummary.mcpOk > 0 && (
                          <span className="v13-cw-trace-pill">
                            高德 MCP · 地点校对 ({traceSummary.mcpOk})
                          </span>
                        )}
                        {traceSummary.fallbackOk > 0 && (
                          <span className="v13-cw-trace-pill is-fallback">
                            高德搜索回退 ({traceSummary.fallbackOk})
                          </span>
                        )}
                        {traceSummary.failed > 0 && (
                          <span className="v13-cw-trace-pill is-error">
                            未命中或失败 ({traceSummary.failed})
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {candidates.map((candidate) => {
                    const resolved = resolvedMap[candidate.id];
                    const activePoi = selectedPois[candidate.id] ?? null;
                    const dup = activePoi
                      ? findDuplicateExistingPlace(activePoi, candidate.name, existingPlaces)
                      : null;
                    const altOptions = resolved
                      ? [
                          ...(resolved.primaryMatch ? [resolved.primaryMatch] : []),
                          ...resolved.alternatives,
                        ]
                      : [];

                    return (
                      <div key={candidate.id} className="v13-cw-candidate-row">
                        <input
                          type="checkbox"
                          className="v13-cw-checkbox"
                          checked={candidate.selected}
                          aria-label={`选择 ${candidate.name}`}
                          onChange={() => toggleCandidate(candidate.id)}
                        />
                        <div className="v13-cw-candidate-main">
                          <div className="v13-cw-row-wrap">
                            <span className="v13-cw-candidate-title">{candidate.name}</span>
                            {candidate.category && (
                              <span className="v13-cw-badge">{candidate.category}</span>
                            )}
                            {candidate.suggestedTimeSlot && (
                              <span className="v13-cw-badge">{candidate.suggestedTimeSlot}</span>
                            )}
                            {dup && (
                              <span className="v13-cw-badge is-dup">
                                地点库已有「{dup.name}」
                              </span>
                            )}
                          </div>

                          {candidate.highlight && (
                            <p className="v13-cw-sub">{candidate.highlight}</p>
                          )}

                          {resolved ? (
                            activePoi ? (
                              <>
                                <div className="v13-cw-candidate-match">
                                  <MapPin size={13} strokeWidth={2} aria-hidden="true" />
                                  <span>
                                    {activePoi.name}
                                    {activePoi.address ? ` · ${activePoi.address}` : ''}
                                  </span>
                                  <span
                                    className={`v13-cw-badge${resolved.source === 'amap-mcp' ? ' is-mcp' : ''}`}
                                  >
                                    {resolved.source === 'amap-mcp' ? '高德 MCP' : '高德搜索'}
                                  </span>
                                </div>
                                {altOptions.length > 1 && (
                                  <div className="v13-cw-alt-row" role="group" aria-label="切换备选地点">
                                    {altOptions.slice(0, 3).map((option) => {
                                      const picked = option.providerId === activePoi.providerId;
                                      return (
                                        <button
                                          key={option.providerId}
                                          type="button"
                                          className="v13-cw-alt-btn"
                                          aria-pressed={picked}
                                          onClick={() => chooseAlternativePoi(candidate.id, option)}
                                        >
                                          {picked ? `✓ ${option.name}` : option.name}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </>
                            ) : (
                              <div className="v13-cw-candidate-match is-error">
                                <AlertTriangle size={13} strokeWidth={2} aria-hidden="true" />
                                <span>
                                  {resolved.errorMessage || '未在高德查到坐标，可补充城市名后重试'}
                                </span>
                              </div>
                            )
                          ) : (
                            <p className="v13-cw-sub">
                              {candidate.addressHint
                                ? `线索：${candidate.addressHint} · 待高德校对位置`
                                : '待高德校对位置'}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {candidates.length > 0 && (
              <div className="v13-cw-footer">
                <span className="v13-cw-footer-meta">
                  {readyToSaveItems.length > 0
                    ? `待存入 ${newSaveCount} 个${
                        readyToSaveItems.length > newSaveCount
                          ? `（跳过 ${readyToSaveItems.length - newSaveCount} 个重复）`
                          : ''
                      }`
                    : '请先点「高德校对位置」'}
                </span>
                <button
                  type="button"
                  className="ya-btn v13-settings-primary v13-cw-footer-cta"
                  disabled={readyToSaveItems.length === 0 || saving || resolving}
                  onClick={() => void handleBatchSave()}
                >
                  {saving ? (
                    <span className="ya-breathe" />
                  ) : (
                    <ListChecks size={16} strokeWidth={2} />
                  )}
                  <span>{saving ? '正在批量存入…' : '一键批量存入地点库'}</span>
                </button>
              </div>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
