// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  CloudSun,
  Compass,
  Info,
  Route,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { api, getFriendlyErrorMessage, isLocalFirstMode } from '../../api/client';
import type { PlaceDetail, PlaceSummary, RouteLocation, RouteMode } from '../../api/types';
import { isNativeApp } from '../../local/amapKeys';
import { hasAmapMcpAvailable, type McpToolTrace } from '../../local/amapMcp';
import {
  planCitywalk,
  type CitywalkPlaceInput,
  type CitywalkPlanResult,
  type CitywalkStopPlan,
} from '../../local/citywalkAssistant';
import { formatDistance } from '../../utils/format';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { placeRouteLocation } from '../../utils/routes';
import { LiquidGlassSegmented } from '../glass/LiquidGlassSegmented';
import { LiquidGlassSwitch } from '../glass/LiquidGlassSwitch';
import { useDismissibleSheet } from '../mobile/useDismissibleSheet';
import { resolveDownloadPageUrl } from '../../utils/downloadUrl';
import '../../styles/v13-citywalk.css';
import '../../styles/v14-apple-sheets.css';

export interface CitywalkAppliedPlan {
  title: string;
  mode: RouteMode;
  stops: RouteLocation[];
  createdPlaces: PlaceDetail[];
}

export interface CitywalkPlannerSheetProps {
  open: boolean;
  isMobile: boolean;
  places: PlaceSummary[];
  initialMode: RouteMode;
  origin: RouteLocation | null;
  onApplyPlan: (applied: CitywalkAppliedPlan) => Promise<void> | void;
  onNotify?: (text: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

const MCP_TRACE_LABELS: Record<McpToolTrace['tool'], string> = {
  maps_weather: '实时天气',
  maps_around_search: '周边发现',
  maps_text_search: '地点检索',
};

export function formatMcpTraceBadge(trace: McpToolTrace): {
  label: string;
  tone: 'mcp' | 'fallback' | 'error';
} {
  const toolLabel = MCP_TRACE_LABELS[trace.tool] ?? trace.tool;
  const prefix = trace.source === 'amap-mcp' ? '高德 MCP' : '高德回退';
  if (!trace.ok) {
    return {
      label: `${prefix} · ${toolLabel}（未命中）`,
      tone: 'error',
    };
  }
  return {
    label: `${prefix} · ${toolLabel}`,
    tone: trace.source === 'amap-mcp' ? 'mcp' : 'fallback',
  };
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

export function CitywalkPlannerSheet({
  open,
  isMobile,
  places,
  initialMode,
  origin,
  onApplyPlan,
  onNotify,
  onClose,
}: CitywalkPlannerSheetProps) {
  const [idea, setIdea] = useState('');
  const [city, setCity] = useState('');
  const [mode, setMode] = useState<RouteMode>(initialMode);
  const [discoverAround, setDiscoverAround] = useState(true);
  const [mcpAvailable, setMcpAvailable] = useState(() => hasAmapMcpAvailable());
  const isWebDirectMode = !isNativeApp() && isLocalFirstMode();
  const downloadPageUrl = useMemo(() => resolveDownloadPageUrl(), []);

  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<CitywalkPlanResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const titleId = useId();
  const ideaId = useId();
  const cityId = useId();
  const aroundLabelId = useId();
  const reduceMotion = useReducedMotion();
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const cancelRunning = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  useEffect(() => {
    return () => cancelRunning();
  }, [cancelRunning]);

  useEffect(() => {
    if (!open) {
      cancelRunning();
      setGenerating(false);
      setApplying(false);
      return;
    }
    setMode(initialMode);
    setMcpAvailable(hasAmapMcpAvailable());
    setCity((prev) => prev || inferDefaultCity(places));
  }, [open, initialMode, places, cancelRunning]);

  const handleClose = useCallback(() => {
    if (applying) return;
    cancelRunning();
    onClose();
  }, [applying, cancelRunning, onClose]);

  const dismiss = useDismissibleSheet({
    enabled: open && isMobile && !applying,
    onClose: handleClose,
    scrollRef,
  });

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

  const placeInputs = useMemo<CitywalkPlaceInput[]>(
    () =>
      places.map((place) => ({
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
    [places],
  );

  const placeById = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);

  const handleGenerate = async () => {
    if (generating || applying) return;
    cancelRunning();
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setError(null);

    try {
      const originInput =
        origin?.endpoint.kind === 'pin'
          ? {
              name: origin.name,
              coordinate: origin.endpoint.coordinate,
            }
          : origin?.amapCoordinate
            ? {
                name: origin.name,
                coordinate: origin.amapCoordinate,
              }
            : null;

      const planned = await planCitywalk({
        places: placeInputs,
        city: city.trim() || inferDefaultCity(places),
        origin: originInput,
        request: idea.trim() || undefined,
        mode,
        discoverAround: discoverAround && mcpAvailable,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setResult(planned);
      if (planned.city && planned.city !== '当前城市' && !city.trim()) {
        setCity(planned.city);
      }
      glassHaptics.confirm();
    } catch (err) {
      if (controller.signal.aborted) return;
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(err, '生成顺路行程失败，请稍后重试'));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setGenerating(false);
    }
  };

  const discoveredStopCount = useMemo(
    () => (result ? result.stops.filter((stop) => stop.source === 'amap-discovered').length : 0),
    [result],
  );

  const handleApplyToRoute = async () => {
    if (!result || result.stops.length === 0 || applying) return;
    setApplying(true);
    setError(null);

    const createdPlaces: PlaceDetail[] = [];
    const routeStops: RouteLocation[] = [];

    try {
      for (const stop of result.stops) {
        if (stop.source === 'saved' && stop.placeId) {
          const existing = placeById.get(stop.placeId);
          if (existing) {
            routeStops.push(placeRouteLocation(existing));
            continue;
          }
        }
        // Save AMap MCP discovered stop into library before wiring into route
        const created = await api.createPlace({
          name: stop.name,
          coordinate: stop.coordinate,
          address: stop.address ?? null,
          city: result.city && result.city !== '当前城市' ? result.city : null,
          district: stop.district ?? null,
          category: stop.category ?? '店铺',
          tags: stop.tags,
          status: 'want_to_go',
          note: `${stop.timeSlot} · ${stop.reason}`,
        });
        createdPlaces.push(created);
        routeStops.push(placeRouteLocation(created));
      }

      if (routeStops.length === 0) {
        setError('没有可应用到路线的有效站点');
        return;
      }

      await onApplyPlan({
        title: result.title,
        mode: result.mode,
        stops: routeStops,
        createdPlaces,
      });
      glassHaptics.confirm();
      onNotify?.(
        createdPlaces.length > 0
          ? `已应用 ${routeStops.length} 站行程，并把 ${createdPlaces.length} 家高德周边推荐存入地点库`
          : `已将 ${routeStops.length} 站 Citywalk 行程应用到当前路线`,
        'ok',
      );
      onClose();
    } catch (err) {
      glassHaptics.reject();
      setError(getFriendlyErrorMessage(err, '应用行程到路线失败，请稍后重试'));
    } finally {
      setApplying(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className={`modal-scrim ${isMobile ? 'bottom v14-dismissible-scrim' : 'center'}`}
          style={dismiss.scrimStyle}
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
                aria-label="收起 Citywalk 灵感排程"
                {...dismiss.grabberProps}
              >
                <span className="am-grabber-bar" aria-hidden="true" />
              </button>
            )}

            <div className="v13-cw-head v14-sheet-drag-header" {...dismiss.headerProps}>
              <h2 id={titleId} className="v13-cw-title">Citywalk 灵感排程</h2>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={handleClose}
                disabled={applying}
                aria-label="关闭窗口"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div ref={scrollRef} className="v13-cw-scroll">
              {/* 1. Planning preferences card */}
              <div className="am-card v13-cw-card">
                <div className="v13-cw-section">
                  <label className="v13-cw-label" htmlFor={ideaId}>
                    这次想怎么逛（可选）
                  </label>
                  <input
                    id={ideaId}
                    type="text"
                    className="v13-cw-input-inline"
                    placeholder="如：周六下午逛江景咖啡和老街赶日落（留空也能直接排）"
                    value={idea}
                    onChange={(e) => setIdea(e.target.value)}
                  />

                  <label className="v13-cw-label" htmlFor={cityId}>
                    城市（用于查询实时天气与日落时刻）
                  </label>
                  <input
                    id={cityId}
                    type="text"
                    className="v13-cw-input-inline"
                    placeholder="如 重庆、成都、上海"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  />
                </div>

                <div className="v13-cw-section">
                  <div className="v13-cw-row-between">
                    <span className="v13-cw-label">出行方式</span>
                    <LiquidGlassSegmented<RouteMode>
                      className="compact"
                      ariaLabel="Citywalk 出行方式"
                      svgRefraction={false}
                      value={mode}
                      onChange={setMode}
                      options={[
                        { value: 'walking', label: '步行' },
                        { value: 'transit', label: '公交地铁' },
                        { value: 'driving', label: '驾车' },
                      ]}
                    />
                  </div>
                </div>

                <div className="v13-cw-section">
                  <div className="v13-cw-row-between">
                    <div>
                      <div id={aroundLabelId} className="v13-cw-label">
                        顺手找周边好店（高德 MCP）
                      </div>
                      <p className="v13-cw-sub">
                        {isWebDirectMode
                          ? '网页版受浏览器限制无法直连高德 MCP，当前将直接基于收藏离线排程'
                          : mcpAvailable
                            ? '结合当前城市与出发区域，用高德 MCP 顺路发现高匹配度新店'
                            : '配置高德 Web 服务 Key 后自动解锁，未配置时仍可基于收藏排程'}
                      </p>
                    </div>
                    <LiquidGlassSwitch
                      checked={discoverAround && mcpAvailable}
                      disabled={!mcpAvailable}
                      onChange={setDiscoverAround}
                      size="mobile"
                      svgRefraction={false}
                      ariaLabelledBy={aroundLabelId}
                    />
                  </div>
                  {isWebDirectMode && (
                    <div className="v13-cw-notice v13-cw-cors-notice" role="note">
                      <Info size={15} strokeWidth={2} aria-hidden="true" />
                      <span>
                        受浏览器安全限制，网页版无法直连高德 MCP。基于收藏的离线排程可正常使用；如需实时天气与周边新店发现，推荐使用{' '}
                        <a
                          className="v13-cw-notice-link"
                          href={downloadPageUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          Android 客户端
                        </a>{' '}
                        或自托管后端。
                      </span>
                    </div>
                  )}
                </div>

                <div className="v13-cw-section">
                  <button
                    type="button"
                    className="ya-btn v13-settings-primary"
                    disabled={generating || applying}
                    onClick={() => void handleGenerate()}
                  >
                    {generating ? (
                      <span className="ya-breathe" />
                    ) : (
                      <Sparkles size={16} strokeWidth={2} />
                    )}
                    <span>{generating ? '正在安排顺路行程…' : '生成顺路行程'}</span>
                  </button>
                </div>
              </div>

              {error && (
                <p className="form-error-banner" role="alert">
                  <AlertTriangle size={14} strokeWidth={2} />
                  <span>{error}</span>
                </p>
              )}

              {/* 2. Planning Result */}
              {result && (
                <>
                  {/* Restrained AMap MCP trace pills */}
                  {result.mcpTraces.length > 0 && (
                    <div className="v13-cw-trace-bar" aria-label="高德 MCP 调用轨迹">
                      {result.mcpTraces.map((trace, idx) => {
                        const badge = formatMcpTraceBadge(trace);
                        return (
                          <span
                            key={`${trace.tool}-${idx}`}
                            className={`v13-cw-trace-pill${
                              badge.tone === 'fallback'
                                ? ' is-fallback'
                                : badge.tone === 'error'
                                  ? ' is-error'
                                  : ''
                            }`}
                            title={trace.summary}
                          >
                            <Compass size={12} strokeWidth={2} aria-hidden="true" />
                            <span>{badge.label}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {result.warning && (
                    <div className="v13-cw-notice" role="status">
                      <Info size={15} strokeWidth={2} aria-hidden="true" />
                      <span>{result.warning}</span>
                    </div>
                  )}

                  {/* Weather & Golden Hour tip card */}
                  <div className="am-card v13-cw-card">
                    <div className="v13-cw-section">
                      <div className="v13-cw-env-row">
                        <span className="v13-cw-env-ico" aria-hidden="true">
                          <CloudSun size={16} strokeWidth={2} />
                        </span>
                        <div className="v13-cw-env-copy">
                          <span className="v13-cw-env-title">今日天气</span>
                          <p className="v13-cw-sub">{result.weatherTip}</p>
                        </div>
                      </div>
                    </div>
                    <div className="v13-cw-section">
                      <div className="v13-cw-env-row">
                        <span className="v13-cw-env-ico is-sun" aria-hidden="true">
                          <Sun size={16} strokeWidth={2} />
                        </span>
                        <div className="v13-cw-env-copy">
                          <span className="v13-cw-env-title">日落与黄金时刻</span>
                          <p className="v13-cw-sub">{result.lightTip}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Ordered stops card */}
                  <div className="am-card v13-cw-card">
                    <div className="v13-cw-section">
                      <div className="v13-cw-row-between">
                        <span className="v13-cw-label">{result.title}</span>
                        <span className="v13-cw-badge">
                          {result.usedAi ? 'AI 精排' : '本地时空排程'}
                        </span>
                      </div>
                      <p className="v13-cw-sub">{result.summary}</p>
                    </div>

                    {result.stops.length === 0 ? (
                      <div className="v13-cw-section">
                        <p className="v13-cw-sub">
                          还没有可用于排程的地点，请先收藏地点或开启高德 MCP 周边发现。
                        </p>
                      </div>
                    ) : (
                      result.stops.map((stop: CitywalkStopPlan) => (
                        <div key={`${stop.source}-${stop.order}-${stop.name}`} className="v13-cw-stop-row">
                          <span
                            className={`v13-cw-stop-num ya-mono${stop.isGoldenHourHighlight ? ' is-golden' : ''}`}
                          >
                            {stop.order}
                          </span>
                          <div className="v13-cw-stop-body">
                            <div className="v13-cw-stop-head">
                              <span className="v13-cw-candidate-title">{stop.name}</span>
                              {stop.isGoldenHourHighlight && (
                                <span className="v13-cw-badge is-golden">日落高光</span>
                              )}
                              {stop.source === 'amap-discovered' && (
                                <span className="v13-cw-badge is-mcp">高德周边推荐</span>
                              )}
                              {stop.category && (
                                <span className="v13-cw-badge">{stop.category}</span>
                              )}
                            </div>
                            <div className="v13-cw-row-wrap">
                              <span className="v13-cw-stop-time">{stop.timeSlot}</span>
                              {stop.distanceFromPrevMeters !== null && (
                                <span className="v13-cw-sub ya-mono">
                                  距上一站 {formatDistance(stop.distanceFromPrevMeters)}
                                </span>
                              )}
                            </div>
                            <p className="v13-cw-stop-reason">{stop.reason}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>

            {result && result.stops.length > 0 && (
              <div className="v13-cw-footer">
                <span className="v13-cw-footer-meta">
                  {discoveredStopCount > 0
                    ? `共 ${result.stops.length} 站（含 ${discoveredStopCount} 家新店将自动存入收藏）`
                    : `共 ${result.stops.length} 站，应用后自动算路`}
                </span>
                <button
                  type="button"
                  className="ya-btn v13-settings-primary v13-cw-footer-cta"
                  disabled={applying || generating}
                  onClick={() => void handleApplyToRoute()}
                >
                  {applying ? <span className="ya-breathe" /> : <Route size={16} strokeWidth={2} />}
                  <span>{applying ? '正在应用…' : '应用到当前路线'}</span>
                </button>
              </div>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
