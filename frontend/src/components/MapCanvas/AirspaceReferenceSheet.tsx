import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, Copy, ExternalLink, Info, ShieldAlert, X } from 'lucide-react';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { openExternalUrl, writeClipboardText } from '../../utils/nativeBridge';

export interface AirspaceReferenceTarget {
  label: string;
  wgsLng: number;
  wgsLat: number;
}

interface AirspaceReferenceSheetProps {
  open: boolean;
  isMobile: boolean;
  target: AirspaceReferenceTarget;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

const UOM_PORTAL_URL = 'https://uom.caac.gov.cn/';
const DJI_GEO_REFERENCE_URL = 'https://fly-safe.dji.com/';
const AIRSPACE_DISCLAIMER =
  '空域图层仅供辅助参考，不构成飞行许可或空域批准。中国大陆请以民航 UOM 及最新临时管控信息为准；DJI GEO 仅代表设备厂商的飞行提示。';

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
  onNotify,
  onClose,
}: AirspaceReferenceSheetProps) {
  const reduceMotion = useReducedMotion();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  const coordText = `${target.wgsLat.toFixed(6)}, ${target.wgsLng.toFixed(6)}`;

  const handleCopy = async () => {
    const ok = await copyWgsCoord(coordText);
    if (ok) {
      setCopied(true);
      glassHaptics.confirm();
      onNotify?.(`已复制 WGS-84 坐标：${coordText}`, 'ok');
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      glassHaptics.reject();
      onNotify?.('复制坐标失败，请手动长按复制', 'error');
    }
  };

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
            className={`am-airspace-sheet ${isMobile ? 'mobile' : 'desktop'}`}
            role="dialog"
            aria-modal="true"
            aria-label="飞行空域参考"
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
            <div className="am-feedback-head">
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
                <h2 className="am-feedback-title">飞行空域参考</h2>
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

            <div className="am-airspace-body">
              <div className="am-card am-airspace-coord-card">
                <div className="am-airspace-coord-meta">
                  <span className="am-airspace-coord-label">{target.label}</span>
                  <span className="am-airspace-crs-badge ya-mono">WGS-84</span>
                </div>
                <div className="am-airspace-coord-value ya-mono">{coordText}</div>
                <button
                  type="button"
                  className="am-detail-primary-cta compact"
                  onClick={() => void handleCopy()}
                >
                  {copied ? <Check size={15} strokeWidth={2.4} /> : <Copy size={15} strokeWidth={2} />}
                  <span>{copied ? '已复制 WGS-84 坐标' : '复制 WGS-84 坐标'}</span>
                </button>
              </div>

              <div className="am-airspace-links">
                <button
                  type="button"
                  className="am-card am-airspace-link-btn"
                  onClick={() => handleOpenExternal(UOM_PORTAL_URL, '民航 UOM 页面')}
                >
                  <span className="am-airspace-link-ico uom" aria-hidden="true">
                    <ShieldAlert size={18} strokeWidth={2} />
                  </span>
                  <span className="am-airspace-link-copy">
                    <span className="am-airspace-link-title">在 UOM 核验</span>
                    <span className="am-airspace-link-sub">中国民航局无人驾驶航空器综合管理平台</span>
                  </span>
                  <ExternalLink size={15} strokeWidth={2} className="am-muted-chevron" />
                </button>

                <button
                  type="button"
                  className="am-card am-airspace-link-btn"
                  onClick={() => handleOpenExternal(DJI_GEO_REFERENCE_URL, 'DJI GEO 参考页面')}
                >
                  <span className="am-airspace-link-ico geo" aria-hidden="true">
                    <Info size={18} strokeWidth={2} />
                  </span>
                  <span className="am-airspace-link-copy">
                    <span className="am-airspace-link-title">DJI GEO 参考</span>
                    <span className="am-airspace-link-sub">设备厂商飞行安全提示参考（非官方空域批准）</span>
                  </span>
                  <ExternalLink size={15} strokeWidth={2} className="am-muted-chevron" />
                </button>
              </div>

              <p className="am-airspace-disclaimer" role="note">
                {AIRSPACE_DISCLAIMER}
              </p>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
