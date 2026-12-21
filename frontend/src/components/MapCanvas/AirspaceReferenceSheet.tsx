// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useDragControls, useReducedMotion } from 'motion/react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Compass,
  Copy,
  ExternalLink,
  ShieldCheck,
  X,
} from 'lucide-react';
import '../../styles/v14-apple-map-tools.css';
import {
  AIRSPACE_DISCLAIMER,
  EXTERNAL_CHECK_SOURCES,
  formatWgs84ClipboardText,
} from '../../local/overlaySources';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { openExternalUrl, writeClipboardText } from '../../utils/nativeBridge';
import { LiquidGlassSegmented, type LiquidGlassSegmentedOption } from '../glass/LiquidGlassSegmented';
import {
  LocalLayerControls,
  OverseasLayerControls,
  TileLayerControls,
  type RunLayerAction,
} from './AirspaceLayerControls';
import type { AirspaceOverlays } from './useAirspaceOverlays';

export interface AirspaceReferenceTarget {
  label: string;
  wgsLng: number;
  wgsLat: number;
}

interface AirspaceReferenceSheetProps {
  open: boolean;
  isMobile: boolean;
  target: AirspaceReferenceTarget;
  overlays: AirspaceOverlays;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

type AirspaceTab = 'verify' | 'layers';
const [UOM_SOURCE, DJI_SOURCE] = EXTERNAL_CHECK_SOURCES;

async function copyWgsCoord(text: string): Promise<boolean> {
  try {
    const ok = await writeClipboardText(text);
    if (ok) return true;
  } catch {
    // Fallback below for restricted webviews
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function AirspaceReferenceSheet({
  open,
  isMobile,
  target,
  overlays,
  onNotify,
  onClose,
}: AirspaceReferenceSheetProps) {
  const reduceMotion = useReducedMotion();
  const dragControls = useDragControls();
  const titleId = useId();
  const guideBodyId = useId();
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<AirspaceTab>('verify');
  const [guideOpen, setGuideOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const pendingRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);

  const activeLayerCount = useMemo(() => {
    const localCount = overlays.local.filter((item) => item.visible).length;
    const tileCount = overlays.customTiles.filter((item) => item.visible).length;
    const openAipCount = overlays.openAip?.visible ? 1 : 0;
    const faaCount = overlays.faaEnabled ? 1 : 0;
    const ed269Count = overlays.ed269.filter((item) => item.visible).length;
    return localCount + tileCount + openAipCount + faaCount + ed269Count;
  }, [overlays.customTiles, overlays.ed269, overlays.faaEnabled, overlays.local, overlays.openAip]);

  const tabOptions = useMemo<LiquidGlassSegmentedOption<AirspaceTab>[]>(
    () => [
      { value: 'verify', label: '国内核验' },
      {
        value: 'layers',
        label: (
          <span className="am-airspace-tab-label">
            <span>更多图层</span>
            {activeLayerCount > 0 && (
              <span className="am-airspace-tab-badge ya-mono">{activeLayerCount}</span>
            )}
          </span>
        ),
      },
    ],
    [activeLayerCount],
  );

  useEffect(() => {
    if (!open) {
      setCopied(false);
      return;
    }
    const previousFocus = document.activeElement;
    dialogRef.current?.querySelector('button')?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
      if (event.key === 'Tab') {
        const controls = Array.from(
          dialogRef.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select, textarea, summary, a[href]',
          ) ?? [],
        ).filter((control) => control.getClientRects().length > 0);
        const first = controls[0];
        const last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first && last) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last && first) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  const coordText = `${target.wgsLat.toFixed(6)}, ${target.wgsLng.toFixed(6)}`;

  const handleCopy = async () => {
    const ok = await copyWgsCoord(
      formatWgs84ClipboardText({ lng: target.wgsLng, lat: target.wgsLat }),
    );
    if (ok) {
      setCopied(true);
      glassHaptics.confirm();
      onNotify?.(`已复制查询坐标：${coordText}`, 'ok');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } else {
      glassHaptics.reject();
      onNotify?.('复制坐标失败，请手动长按复制', 'error');
    }
  };

  const run: RunLayerAction = async (action) => {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const message = await action();
      if (message) setFeedback({ text: message });
      return true;
    } catch (error) {
      setFeedback({
        text: error instanceof Error ? error.message : '操作失败，请重试',
        error: true,
      });
      return false;
    } finally {
      pendingRef.current = false;
      setBusy(false);
    }
  };

  const layerProps = { overlays, run, busy: busy || overlays.storageStatus.loading };

  const handleOpenExternal = (url: string, label: string) => {
    glassHaptics.selection();
    void openExternalUrl(url).catch(() => {
      glassHaptics.reject();
      onNotify?.(`无法打开${label}，请检查系统浏览器设置`, 'error');
    });
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className={`modal-scrim am-airspace-scrim ${isMobile ? 'bottom' : 'center'}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={onClose}
        >
          <motion.section
            ref={dialogRef}
            className={`am-airspace-sheet map-tool-airspace ${isMobile ? 'mobile' : 'desktop'}`}
            data-glass-tier="veil"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            drag={isMobile && !reduceMotion ? 'y' : false}
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.65 }}
            onDragEnd={(_, info) => {
              if (isMobile && (info.offset.y > 96 || info.velocity.y > 520)) {
                glassHaptics.snap();
                onClose();
              }
            }}
            initial={
              reduceMotion
                ? { opacity: 0 }
                : isMobile
                  ? { y: 44, opacity: 0 }
                  : { scale: 0.96, opacity: 0 }
            }
            animate={isMobile ? { y: 0, opacity: 1 } : { scale: 1, opacity: 1 }}
            exit={
              reduceMotion
                ? { opacity: 0 }
                : isMobile
                  ? { y: 36, opacity: 0 }
                  : { scale: 0.96, opacity: 0 }
            }
            transition={GLASS_SPRING}
            onClick={(event) => event.stopPropagation()}
          >
            {isMobile && (
              <div
                className="v14-sheet-grabber-zone"
                aria-hidden="true"
                onPointerDown={(event) => {
                  if (!reduceMotion) dragControls.start(event);
                }}
              >
                <span className="v14-sheet-grabber-bar" />
              </div>
            )}
            <div
              className="am-feedback-head am-airspace-head"
              onPointerDown={(event) => {
                if (!isMobile || reduceMotion) return;
                if (event.target instanceof Element && event.target.closest('button')) return;
                dragControls.start(event);
              }}
            >
              <div className="am-feedback-title-wrap">
                <span className="am-feedback-ico" aria-hidden="true">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M9 9 6 6M15 9l3-3M9 15l-3 3m9-3 3 3" />
                    <circle cx="5" cy="5" r="3" />
                    <circle cx="19" cy="5" r="3" />
                    <circle cx="5" cy="19" r="3" />
                    <circle cx="19" cy="19" r="3" />
                    <rect x="9" y="8" width="6" height="8" rx="3" />
                  </svg>
                </span>
                <h2 id={titleId} className="am-feedback-title">
                  飞行空域参考
                </h2>
              </div>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={onClose}
                aria-label="关闭飞行空域参考"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div className="am-airspace-seg-wrap">
              <LiquidGlassSegmented<AirspaceTab>
                options={tabOptions}
                value={tab}
                ariaLabel="空域参考视图切换"
                className="compact am-airspace-segmented"
                svgRefraction={false}
                onChange={(next) => {
                  setTab(next);
                  setFeedback(null);
                }}
              />
            </div>

            {tab === 'layers' && (feedback || busy || overlays.storageStatus.error) && (
              <p
                className={`map-tool-sheet-status map-tool-feedback ${
                  feedback?.error || overlays.storageStatus.error ? 'error' : ''
                }`}
                role="status"
              >
                {busy ? '正在处理…' : feedback?.text ?? overlays.storageStatus.error}
              </p>
            )}

            <div className="am-airspace-body" key={tab}>
              {tab === 'verify' ? (
                <>
                  {/* Step 1: Current query location + one-tap copy */}
                  <div className="am-card am-airspace-coord-card">
                    <div className="am-airspace-coord-top">
                      <span className="am-airspace-coord-label">{target.label}</span>
                      <span className="am-airspace-coord-sub">国际通用坐标 WGS-84</span>
                    </div>
                    <div className="am-airspace-coord-value ya-mono">{coordText}</div>
                    <p className="am-airspace-coord-guide">
                      复制坐标后，去民航平台粘贴即可查询是否适飞。
                    </p>
                    <button
                      type="button"
                      className="ya-btn v13-settings-primary am-airspace-copy-btn"
                      onClick={() => void handleCopy()}
                    >
                      {copied ? (
                        <Check size={16} strokeWidth={2.4} aria-hidden="true" />
                      ) : (
                        <Copy size={16} strokeWidth={2} aria-hidden="true" />
                      )}
                      <span>{copied ? '已复制坐标' : '复制坐标'}</span>
                    </button>
                  </div>

                  {/* Step 2: Official verification portals grouped in one L1 card */}
                  <div className="am-airspace-group-label">官方核验入口</div>
                  <div className="am-card am-airspace-portal-card">
                    <button
                      type="button"
                      className="am-airspace-portal-row"
                      onClick={() => handleOpenExternal(UOM_SOURCE.url, '中国民航 UOM 平台')}
                    >
                      <span className="am-airspace-portal-ico uom" aria-hidden="true">
                        <ShieldCheck size={18} strokeWidth={2} />
                      </span>
                      <span className="am-airspace-portal-copy">
                        <span className="am-airspace-portal-head">
                          <span className="am-airspace-portal-title">中国民航 UOM</span>
                          <span className="am-airspace-tag primary">必查 · 官方权威</span>
                        </span>
                        <span className="am-airspace-portal-sub">
                          查询适飞空域、管制区与提交飞行报备
                        </span>
                      </span>
                      <ExternalLink size={15} strokeWidth={2} className="am-muted-chevron" />
                    </button>

                    <div className="am-airspace-portal-divider" />

                    <button
                      type="button"
                      className="am-airspace-portal-row"
                      onClick={() => handleOpenExternal(DJI_SOURCE.url, '大疆飞行安全地图')}
                    >
                      <span className="am-airspace-portal-ico dji" aria-hidden="true">
                        <Compass size={18} strokeWidth={2} />
                      </span>
                      <span className="am-airspace-portal-copy">
                        <span className="am-airspace-portal-head">
                          <span className="am-airspace-portal-title">大疆飞行安全地图</span>
                          <span className="am-airspace-tag neutral">参考</span>
                        </span>
                        <span className="am-airspace-portal-sub">
                          查看机场与大疆设备限飞提示，具体以民航为准
                        </span>
                      </span>
                      <ExternalLink size={15} strokeWidth={2} className="am-muted-chevron" />
                    </button>
                  </div>

                  {/* Step 3: Collapsible beginner quick tips */}
                  <div
                    className="am-card am-airspace-guide-card"
                    data-open={guideOpen ? 'true' : undefined}
                  >
                    <button
                      type="button"
                      className="am-airspace-guide-summary"
                      aria-expanded={guideOpen}
                      aria-controls={guideBodyId}
                      onClick={() => {
                        glassHaptics.selection();
                        setGuideOpen((prev) => !prev);
                      }}
                    >
                      <span className="am-airspace-guide-summary-left">
                        <BookOpen size={16} strokeWidth={2} aria-hidden="true" />
                        <span>新手起飞前速览</span>
                      </span>
                      <ChevronDown size={16} strokeWidth={2} className="am-airspace-chevron" />
                    </button>
                    <AnimatePresence initial={false}>
                      {guideOpen && (
                        <motion.div
                          id={guideBodyId}
                          className="v14-disclosure-anim"
                          initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                          transition={
                            reduceMotion
                              ? { duration: 0.01 }
                              : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
                          }
                        >
                          <ul className="am-airspace-guide-list">
                            <li>
                              <strong>适飞区 vs 管制区：</strong>
                              绿色适飞区在规定高度内无需提前申报；机场周边、管制区与临时禁飞区必须先在 UOM 申请批准。
                            </li>
                            <li>
                              <strong>120 米真高：</strong>
                              轻微型无人机在适飞空域通常限高 120 米（从起飞点地面算起），超出高度需提前报备。
                            </li>
                            <li>
                              <strong>为什么以 UOM 为准：</strong>
                              厂商安全地图仅作参考，临时管制与最新划设一律以中国民航 UOM 平台为准。
                            </li>
                          </ul>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </>
              ) : (
                <div className="am-airspace-layers-stack">
                  <LocalLayerControls {...layerProps} />
                  <OverseasLayerControls {...layerProps} />
                  <TileLayerControls {...layerProps} />
                </div>
              )}
            </div>

            <p className="am-airspace-disclaimer map-tool-disclaimer" role="note">
              {AIRSPACE_DISCLAIMER}
            </p>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
