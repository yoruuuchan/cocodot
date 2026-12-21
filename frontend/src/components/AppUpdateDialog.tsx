// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { APP_NAME, APP_VERSION } from '../api/types';
import {
  ignoreUpdateVersion,
  snoozeUpdateVersion,
  type UpdateReleaseInfo,
} from '../utils/appUpdater';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import {
  cancelNativeApkDownload,
  canRequestPackageInstalls,
  downloadNativeApk,
  installNativeApk,
  isAndroidNativeApp,
  openExternalUrl,
  openUnknownAppSourcesSettings,
  type ApkDownloadProgress,
} from '../utils/nativeBridge';
import { LiquidGlassLayer } from './glass/LiquidGlassLayer';

export interface AppUpdateDialogProps {
  open: boolean;
  release: UpdateReleaseInfo | null;
  isAutoPrompt?: boolean;
  onClose: () => void;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
}

type InstallStage =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'permission-needed'
  | 'ready'
  | 'error';

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${mb.toFixed(1)} MB` : `${mb.toFixed(2)} MB`;
}

function parseReleaseNotesLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^#+\s*/, '')
        .replace(/^[-*•]\s*/, '')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim(),
    )
    .filter((line) => line.length > 0)
    .slice(0, 8);
}

function isolateUpdateDialogBackground(scrimEl: HTMLElement | null): () => void {
  if (typeof document === 'undefined') return () => {};
  const suppressedModals: Array<{ el: Element; prevValue: string }> = [];
  document.querySelectorAll('[aria-modal="true"]').forEach((el) => {
    if (scrimEl && scrimEl.contains(el)) return;
    const prevValue = el.getAttribute('aria-modal');
    if (prevValue !== null) {
      suppressedModals.push({ el, prevValue });
      el.removeAttribute('aria-modal');
    }
  });
  const suppressedSiblings: Array<{
    el: HTMLElement;
    prevAriaHidden: string | null;
    prevInert: boolean;
  }> = [];
  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child === scrimEl || (scrimEl && child.contains(scrimEl))) continue;
    const tag = child.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'NOSCRIPT') continue;
    const prevAriaHidden = child.getAttribute('aria-hidden');
    const prevInert = Boolean(child.inert);
    suppressedSiblings.push({ el: child, prevAriaHidden, prevInert });
    child.setAttribute('aria-hidden', 'true');
    child.inert = true;
  }
  return () => {
    for (const { el, prevAriaHidden, prevInert } of suppressedSiblings) {
      if (!el.isConnected) continue;
      if (prevAriaHidden === null) el.removeAttribute('aria-hidden');
      else el.setAttribute('aria-hidden', prevAriaHidden);
      el.inert = prevInert;
    }
    for (const { el, prevValue } of suppressedModals) {
      if (!el.isConnected) continue;
      el.setAttribute('aria-modal', prevValue);
    }
  };
}

export function AppUpdateDialog({
  open,
  release,
  isAutoPrompt = false,
  onClose,
  onNotify,
  registerBackHandler,
}: AppUpdateDialogProps) {
  const reduceMotion = useReducedMotion();
  const titleId = useId();
  const descId = useId();
  const scrimRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const [stage, setStage] = useState<InstallStage>('idle');
  const [progress, setProgress] = useState<ApkDownloadProgress>({
    downloadedBytes: 0,
    totalBytes: -1,
    percent: 0,
    phase: 'downloading',
  });
  const [downloadedFileName, setDownloadedFileName] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const activeRunRef = useRef(0);

  const canNativeInstall = isAndroidNativeApp() && Boolean(release?.apkUrl);
  const releaseNotesLines = useMemo(
    () => (release ? parseReleaseNotesLines(release.releaseNotes || release.summary) : []),
    [release],
  );

  // Reset stage whenever dialog opens for a new release
  useEffect(() => {
    if (!open) return;
    activeRunRef.current += 1;
    setStage('idle');
    setProgress({ downloadedBytes: 0, totalBytes: -1, percent: 0, phase: 'downloading' });
    setDownloadedFileName(null);
    setErrorMessage(null);
  }, [open, release?.version, release?.apkUrl]);

  // Single aria-modal isolation + focus restoration
  useLayoutEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const activeScrim = scrimRef.current;
    const activeDialog = dialogRef.current;
    const restoreBackground = isolateUpdateDialogBackground(activeScrim);
    activeDialog?.focus({ preventScroll: true });

    return () => {
      if (activeDialog?.isConnected) activeDialog.removeAttribute('aria-modal');
      if (activeScrim?.isConnected) activeScrim.setAttribute('aria-hidden', 'true');
      restoreBackground();
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open]);

  const handleTriggerInstall = useCallback(
    async (fileName: string) => {
      try {
        const granted = await canRequestPackageInstalls();
        if (!granted) {
          setStage('permission-needed');
          return;
        }
        await installNativeApk(fileName);
        setStage('ready');
        glassHaptics.confirm();
      } catch (err) {
        const message =
          err instanceof Error && err.message ? err.message : '无法拉起系统安装器';
        if (/安装未知应用|INSTALL_PERMISSION_REQUIRED/i.test(message)) {
          setStage('permission-needed');
          return;
        }
        setErrorMessage(message);
        setStage('error');
        glassHaptics.reject();
      }
    },
    [],
  );

  // When returning from system unknown-app-sources settings, refresh permission status automatically
  useEffect(() => {
    if (!open || stage !== 'permission-needed' || !downloadedFileName) return;
    const checkPermissionOnResume = () => {
      if (document.visibilityState !== 'visible') return;
      void canRequestPackageInstalls().then((granted) => {
        if (granted) {
          setStage('ready');
        }
      });
    };
    document.addEventListener('visibilitychange', checkPermissionOnResume);
    window.addEventListener('focus', checkPermissionOnResume);
    return () => {
      document.removeEventListener('visibilitychange', checkPermissionOnResume);
      window.removeEventListener('focus', checkPermissionOnResume);
    };
  }, [open, stage, downloadedFileName]);

  const handleCloseSafely = useCallback(() => {
    if (stage === 'verifying') return;
    if (stage === 'downloading') {
      activeRunRef.current += 1;
      void cancelNativeApkDownload();
    }
    onClose();
  }, [onClose, stage]);

  useEffect(() => {
    if (!registerBackHandler) return;
    if (!open) {
      registerBackHandler(null);
      return;
    }
    registerBackHandler(() => {
      if (stage === 'verifying') return true;
      handleCloseSafely();
      return true;
    });
    return () => registerBackHandler(null);
  }, [open, stage, handleCloseSafely, registerBackHandler]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      handleCloseSafely();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, handleCloseSafely]);

  const handleOpenBrowserFallback = useCallback(async () => {
    if (!release) return;
    const url = release.apkUrl || release.downloadPageUrl || release.releasePageUrl;
    try {
      await openExternalUrl(url);
      glassHaptics.selection();
      if (stage !== 'downloading') {
        onClose();
      }
    } catch {
      glassHaptics.reject();
      onNotify?.('无法打开浏览器下载，请稍后重试', 'error');
    }
  }, [onClose, onNotify, release, stage]);

  const handleStartDownload = useCallback(async () => {
    if (!release) return;
    if (!canNativeInstall || !release.apkUrl) {
      await handleOpenBrowserFallback();
      return;
    }

    const runId = ++activeRunRef.current;
    setErrorMessage(null);
    setStage('downloading');
    setProgress({ downloadedBytes: 0, totalBytes: -1, percent: 0, phase: 'downloading' });
    glassHaptics.selection();

    try {
      const result = await downloadNativeApk(
        {
          url: release.apkUrl,
          fileName: release.apkFileName ?? `CocoDot-v${release.version}.apk`,
          sha256: release.sha256 ?? undefined,
        },
        (next) => {
          if (activeRunRef.current !== runId) return;
          setProgress(next);
          if (next.phase === 'verifying') {
            setStage('verifying');
          }
        },
      );
      if (activeRunRef.current !== runId) return;
      setDownloadedFileName(result.fileName);
      setStage('ready');
      await handleTriggerInstall(result.fileName);
    } catch (err) {
      if (activeRunRef.current !== runId) return;
      const msg = err instanceof Error ? err.message : '下载安装包失败，请重试';
      if (/CANCELLED|已取消下载/i.test(msg)) {
        setStage('idle');
        return;
      }
      setErrorMessage(msg);
      setStage('error');
      glassHaptics.reject();
    }
  }, [canNativeInstall, handleOpenBrowserFallback, handleTriggerInstall, release]);

  const handleCancelDownload = useCallback(() => {
    activeRunRef.current += 1;
    void cancelNativeApkDownload();
    setStage('idle');
    glassHaptics.selection();
  }, []);

  const handleSnooze = useCallback(() => {
    if (release) {
      snoozeUpdateVersion(release.version);
    }
    glassHaptics.selection();
    onClose();
  }, [onClose, release]);

  const handleIgnoreVersion = useCallback(() => {
    if (release) {
      ignoreUpdateVersion(release.version);
      onNotify?.(`已忽略 v${release.version} 更新提醒，之后仍可手动检查更新`, 'info');
    }
    glassHaptics.selection();
    onClose();
  }, [onClose, onNotify, release]);

  const handleOpenPermissionSettings = useCallback(async () => {
    glassHaptics.selection();
    const opened = await openUnknownAppSourcesSettings();
    if (!opened) {
      onNotify?.('请前往系统设置开启「允许此来源安装应用」', 'info');
    }
  }, [onNotify]);

  if (typeof document === 'undefined') return null;

  const percentText =
    progress.percent >= 0 ? `${Math.min(100, Math.max(0, Math.round(progress.percent)))}%` : '下载中…';
  const progressBarWidth =
    progress.percent >= 0 ? `${Math.min(100, Math.max(2, progress.percent))}%` : '45%';

  return createPortal(
    <AnimatePresence>
      {open && release && (
        <motion.div
          ref={scrimRef}
          className="am-glass-dialog-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={() => {
            if (stage !== 'downloading' && stage !== 'verifying') {
              handleCloseSafely();
            }
          }}
        >
          <motion.div
            ref={dialogRef}
            className="am-glass-dialog am-update-dialog"
            data-glass-host=""
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            tabIndex={-1}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.94, y: 6, transition: { duration: 0.14 } }
            }
            transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
            onClick={(event) => event.stopPropagation()}
          >
            <LiquidGlassLayer tier="veil" />

            <div className="am-update-head">
              <span className="am-update-badge-ico" aria-hidden="true">
                <Sparkles size={18} strokeWidth={2} />
              </span>
              <div className="am-update-title-wrap">
                <h3 id={titleId} className="am-update-title">
                  发现新版本 {release.tag}
                </h3>
                <p id={descId} className="am-update-meta ya-mono">
                  当前 v{APP_VERSION}
                  {release.sizeText ? ` · ${release.sizeText}` : ''}
                  {release.releasedAt ? ` · ${release.releasedAt}` : ''}
                </p>
              </div>
              {stage !== 'downloading' && stage !== 'verifying' && (
                <button
                  type="button"
                  className="am-circle-close am-update-close"
                  onClick={handleCloseSafely}
                  aria-label="关闭更新窗口"
                >
                  <X size={16} strokeWidth={2.2} />
                </button>
              )}
            </div>

            {releaseNotesLines.length > 0 && (
              <div className="am-update-notes" aria-label="更新说明">
                {releaseNotesLines.length === 1 ? (
                  <p>{releaseNotesLines[0]}</p>
                ) : (
                  <ul>
                    {releaseNotesLines.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {(stage === 'downloading' || stage === 'verifying') && (
              <div className="am-update-progress-box" role="status" aria-live="polite">
                <div className="am-update-progress-row">
                  <span>{stage === 'verifying' ? '正在校验安装包完整性…' : '正在下载安装包…'}</span>
                  <span className="ya-mono am-update-progress-pct">{percentText}</span>
                </div>
                <div
                  className={`am-update-progress-track${progress.percent < 0 ? ' indeterminate' : ''}`}
                >
                  <div
                    className="am-update-progress-fill"
                    style={{ width: stage === 'verifying' ? '100%' : progressBarWidth }}
                  />
                </div>
                {progress.downloadedBytes > 0 && (
                  <p className="am-update-progress-bytes ya-mono">
                    {formatMegabytes(progress.downloadedBytes)}
                    {progress.totalBytes > 0 ? ` / ${formatMegabytes(progress.totalBytes)}` : ''}
                  </p>
                )}
              </div>
            )}

            {stage === 'permission-needed' && (
              <div className="am-update-callout info" role="status">
                <ShieldCheck size={17} strokeWidth={2} aria-hidden="true" />
                <div>
                  <strong>需要开启「安装未知应用」权限</strong>
                  <p>在系统设置中允许 {APP_NAME} 安装更新后，返回本页即可一键继续安装。</p>
                </div>
              </div>
            )}

            {stage === 'ready' && (
              <div className="am-update-callout ok" role="status">
                <CheckCircle2 size={17} strokeWidth={2} aria-hidden="true" />
                <div>
                  <strong>安装包已下载并校验完成</strong>
                  <p>点击下方按钮即可拉起系统安装器完成覆盖升级，本地地点与照片不会丢失。</p>
                </div>
              </div>
            )}

            {stage === 'error' && errorMessage && (
              <div className="am-update-callout error" role="alert">
                <AlertTriangle size={17} strokeWidth={2} aria-hidden="true" />
                <div>
                  <strong>更新暂未完成</strong>
                  <p>{errorMessage}</p>
                </div>
              </div>
            )}

            <div className="am-update-actions">
              {stage === 'idle' && (
                <>
                  <button
                    type="button"
                    className="ya-btn v13-settings-primary am-update-primary-btn"
                    onClick={() => void handleStartDownload()}
                  >
                    <Download size={16} strokeWidth={2.1} aria-hidden="true" />
                    <span>{canNativeInstall ? '立即下载并安装' : '前往下载新版本'}</span>
                  </button>
                  <div className="am-update-secondary-row">
                    <button
                      type="button"
                      className="ya-btn v13-settings-secondary"
                      onClick={handleSnooze}
                    >
                      稍后提醒
                    </button>
                    {isAutoPrompt && (
                      <button
                        type="button"
                        className="ya-btn v13-settings-secondary"
                        onClick={handleIgnoreVersion}
                      >
                        忽略此版本
                      </button>
                    )}
                  </div>
                </>
              )}

              {stage === 'downloading' && (
                <button
                  type="button"
                  className="ya-btn v13-settings-secondary am-update-primary-btn"
                  onClick={handleCancelDownload}
                >
                  取消下载
                </button>
              )}

              {stage === 'verifying' && (
                <button
                  type="button"
                  className="ya-btn v13-settings-secondary am-update-primary-btn"
                  disabled
                >
                  <span className="ya-breathe" />
                  <span>正在校验…</span>
                </button>
              )}

              {stage === 'permission-needed' && (
                <>
                  <button
                    type="button"
                    className="ya-btn v13-settings-primary am-update-primary-btn"
                    onClick={() => void handleOpenPermissionSettings()}
                  >
                    <ShieldCheck size={16} strokeWidth={2.1} aria-hidden="true" />
                    <span>前往系统授权</span>
                  </button>
                  <button
                    type="button"
                    className="ya-btn v13-settings-secondary am-update-primary-btn"
                    onClick={() => {
                      if (downloadedFileName) void handleTriggerInstall(downloadedFileName);
                    }}
                  >
                    我已授权，继续安装
                  </button>
                </>
              )}

              {stage === 'ready' && (
                <button
                  type="button"
                  className="ya-btn v13-settings-primary am-update-primary-btn"
                  onClick={() => {
                    if (downloadedFileName) void handleTriggerInstall(downloadedFileName);
                  }}
                >
                  <Download size={16} strokeWidth={2.1} aria-hidden="true" />
                  <span>立即安装</span>
                </button>
              )}

              {stage === 'error' && (
                <div className="am-update-secondary-row">
                  <button
                    type="button"
                    className="ya-btn v13-settings-primary"
                    onClick={() => void handleStartDownload()}
                  >
                    <RefreshCw size={15} strokeWidth={2.1} aria-hidden="true" />
                    <span>重试下载</span>
                  </button>
                  <button
                    type="button"
                    className="ya-btn v13-settings-secondary"
                    onClick={handleCloseSafely}
                  >
                    稍后再说
                  </button>
                </div>
              )}

              <button
                type="button"
                className="am-update-browser-link"
                onClick={() => void handleOpenBrowserFallback()}
              >
                <span>{canNativeInstall ? '网络较慢？改用浏览器下载' : '查看发布说明'}</span>
                <ExternalLink size={13} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
