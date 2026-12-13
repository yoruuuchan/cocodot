import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { Share } from '@capacitor/share';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  KeyRound,
  LogOut,
  Map as MapIcon,
  MessageSquareWarning,
  QrCode,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import {
  ApiClientError,
  api,
  getFriendlyErrorMessage,
  getStorageRuntimeMode,
  isLocalFirstMode,
} from '../api/client';
import {
  APP_NAME,
  APP_VERSION,
  GITHUB_RELEASES_API,
  GITHUB_REPO_URL,
  type BackupSummary,
  type MapConfig,
  type RouteMode,
} from '../api/types';
import { isNativeApp } from '../local/amapKeys';
import {
  APP_ICON_OPTIONS,
  getActiveAppIcon,
  loadStoredAppIcon,
  setActiveAppIcon,
  type AppIconId,
} from '../utils/appIcon';
import {
  useAppPreferences,
  type CoordFormatPreference,
  type NavAppPreference,
  type ThemePreference,
} from '../utils/appPreferences';
import { formatTimestamp } from '../utils/format';
import { glassHaptics, useGlassHapticsEnabled } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import { openExternalUrl } from '../utils/nativeBridge';
import { generateQrCode } from '../utils/qrCode';
import { NAV_APP_LABELS } from '../utils/routes';
import { canNativeShareText, copyTextToClipboard, shareOrDownloadBlob } from '../utils/sharing';
import { GlassConfirmDialog } from './glass/GlassConfirmDialog';
import { LiquidGlassLayer } from './glass/LiquidGlassLayer';
import { LiquidGlassSegmented } from './glass/LiquidGlassSegmented';
import { LiquidGlassSwitch, type LiquidGlassSwitchHandle } from './glass/LiquidGlassSwitch';
import { LegalMarkdown, type BuiltInLegalDocumentFile } from './LegalMarkdown';
import type { LibrarySection } from './LibraryPanel';
import '../styles/v12-settings-share.css';

interface SettingsModalProps {
  mapConfig: MapConfig | null;
  onRestored: () => Promise<void>;
  onOpenLibrary?: (section: LibrarySection) => void;
  onGeoJsonImported: () => Promise<void>;
  onResetDemo?: () => Promise<void>;
  onOpenKeyGuide?: () => void;
  onReplayOnboarding: () => void;
  onOpenFeedback?: () => void;
  onNotify?: (text: string, tone?: 'ok' | 'info' | 'error') => void;
  onGlassOverlayActiveChange?: (active: boolean) => void;
  onLogout: () => Promise<void>;
  onClose: () => void;
}

type SettingsPage = 'root' | 'data' | 'map' | 'about' | 'recommend';

const PAGE_TITLES: Record<SettingsPage, string> = {
  root: '设置',
  data: '数据与备份',
  map: '地图与服务',
  about: '关于与开源许可',
  recommend: '推荐 CocoDot',
};

const NAV_APP_CHOICES = [
  { value: 'amap', label: '高德地图' },
  { value: 'baidu', label: '百度地图' },
  { value: 'google', label: 'Google Maps' },
  { value: 'tencent', label: '腾讯地图' },
  { value: 'apple', label: 'Apple 地图' },
] as const;

type NavAppOption = {
  value: (typeof NAV_APP_CHOICES)[number]['value'];
  label: string;
  disabled: boolean;
};

function isSupportedNavApp(value: string): value is NavAppPreference {
  return Object.prototype.hasOwnProperty.call(NAV_APP_LABELS, value);
}

const NATIVE_NAV_APPS: NavAppOption[] = NAV_APP_CHOICES.filter(({ value }) => value !== 'apple')
  .map((option) => ({ ...option, disabled: !isSupportedNavApp(option.value) }));
const WEB_NAV_APPS: NavAppOption[] = NAV_APP_CHOICES.filter(({ value }) =>
  value !== 'google' && value !== 'tencent' && isSupportedNavApp(value),
).map((option) => ({ ...option, disabled: false }));

const LEGAL_DOCUMENTS: ReadonlyArray<{ file: BuiltInLegalDocumentFile; title: string }> = [
  // Kept with a `.txt` extension on purpose: Capacitor's WebViewLocalServer treats an
  // extensionless path as a client-side route and answers it with `index.html`, which the
  // legal reader rejects as HTML instead of text.
  { file: 'LICENSE.txt', title: 'GNU AGPL-3.0 许可证' },
  { file: 'ADDITIONAL_PERMISSION.md', title: 'GMS 额外许可（§7）' },
  { file: 'THIRD_PARTY_NOTICES.md', title: '第三方许可、字体与 NASA 致谢' },
  { file: 'PRIVACY.md', title: '隐私政策' },
];
const RELEASES_URL = `${GITHUB_REPO_URL}/releases`;

const NUMERIC_IDENTIFIER = /^\d+$/;

function parseVersion(version: string) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i.exec(version);
  const prerelease = match?.[4]?.split('.') ?? [];
  if (!match || prerelease.some((id) => /^0\d+$/.test(id))) throw new Error('Invalid release version');
  return { core: match.slice(1, 4).map(BigInt), prerelease };
}

function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let i = 0; i < a.core.length; i += 1) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i] ? 1 : -1;
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return Number(a.prerelease.length === 0) - Number(b.prerelease.length === 0);
  }
  for (let i = 0; i < Math.min(a.prerelease.length, b.prerelease.length); i += 1) {
    const aId = a.prerelease[i];
    const bId = b.prerelease[i];
    if (aId === bId) continue;
    const aNumeric = NUMERIC_IDENTIFIER.test(aId);
    const bNumeric = NUMERIC_IDENTIFIER.test(bId);
    if (aNumeric && bNumeric) return BigInt(aId) > BigInt(bId) ? 1 : -1;
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    return aId > bId ? 1 : -1;
  }
  return a.prerelease.length - b.prerelease.length;
}

function NavAppDropdown({
  value,
  options,
  labelId,
  onChange,
  onOverlayActiveChange,
}: {
  value: NavAppPreference;
  options: readonly NavAppOption[];
  labelId: string;
  onChange: (next: NavAppPreference) => void;
  onOverlayActiveChange?: (active: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties | null>(null);
  const reduceMotion = useReducedMotion();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const openRef = useRef(false);
  openRef.current = open;
  const menuId = useId();

  const currentOption = options.find((opt) => opt.value === value) ?? options[0];

  const computeMenuStyle = useCallback((): CSSProperties | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = Math.max(176, Math.min(212, Math.round(rect.width + 32)));
    const estimatedHeight = options.length * 42 + 16;
    const margin = 12;

    const left = Math.max(
      margin,
      Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - margin),
    );
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const triggerCenterX = rect.left + rect.width / 2;
    const originX = Math.max(18, Math.min(menuWidth - 18, Math.round(triggerCenterX - left)));

    return openUpward
      ? {
          position: 'fixed',
          left: `${left}px`,
          bottom: `${Math.max(margin, window.innerHeight - rect.top + 6)}px`,
          width: `${menuWidth}px`,
          transformOrigin: `${originX}px bottom`,
        }
      : {
          position: 'fixed',
          left: `${left}px`,
          top: `${Math.min(window.innerHeight - margin - 48, rect.bottom + 6)}px`,
          width: `${menuWidth}px`,
          transformOrigin: `${originX}px top`,
        };
  }, [options.length]);

  const updateMenuPosition = useCallback(() => {
    const next = computeMenuStyle();
    if (next) setMenuStyle(next);
  }, [computeMenuStyle]);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open, updateMenuPosition]);

  useEffect(() => () => onOverlayActiveChange?.(false), [onOverlayActiveChange]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScrollOrResize = () => {
      const trigger = triggerRef.current;
      if (!trigger) {
        setOpen(false);
        return;
      }
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      updateMenuPosition();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, updateMenuPosition]);

  const handleToggle = () => {
    glassHaptics.selection();
    if (open) {
      setOpen(false);
      return;
    }
    const next = computeMenuStyle();
    if (next) setMenuStyle(next);
    onOverlayActiveChange?.(true);
    setOpen(true);
  };

  const handleSelect = (option: NavAppOption) => {
    if (option.disabled || !isSupportedNavApp(option.value)) return;
    glassHaptics.selection();
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const closed = { opacity: 0, scale: reduceMotion ? 1 : 0.82 };

  return (
    <div className="v12-nav-select">
      <button
        ref={triggerRef}
        type="button"
        className={`v12-nav-select-trigger${open ? ' open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-labelledby={labelId}
        onClick={handleToggle}
      >
        <span className="v12-nav-select-value">{currentOption?.label ?? '高德地图'}</span>
        <ChevronsUpDown size={14} strokeWidth={2} className="v12-nav-select-ico" aria-hidden="true" />
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence
            onExitComplete={() => {
              if (!openRef.current) onOverlayActiveChange?.(false);
            }}
          >
            {open && menuStyle && (
              <motion.div
                key="v12-nav-glass-menu"
                ref={menuRef}
                id={menuId}
                role="listbox"
                aria-labelledby={labelId}
                className="glass-menu v12-nav-menu"
                data-glass-host=""
                style={menuStyle}
                initial={closed}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ ...closed, transition: { ...GLASS_SPRING, opacity: { duration: 0.14 } } }}
                transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <LiquidGlassLayer tier="dew" />
                {options.map((option) => {
                  const selected = option.value === value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      disabled={option.disabled}
                      className={`v12-nav-select-option${selected ? ' selected' : ''}`}
                      onClick={() => handleSelect(option)}
                    >
                      <span className="v12-nav-select-option-label">{option.label}</span>
                      {selected && (
                        <Check size={15} strokeWidth={2.4} className="v12-nav-select-check" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}

function LegalDocument({
  file,
  title,
  open,
  onToggle,
  detailsRef,
  onOpenExternalUrl,
  onOpenBuiltInDocument,
}: {
  file: BuiltInLegalDocumentFile;
  title: string;
  open: boolean;
  onToggle: (nextOpen: boolean) => void;
  detailsRef: (node: HTMLDetailsElement | null) => void;
  onOpenExternalUrl: (url: string) => void;
  onOpenBuiltInDocument: (file: BuiltInLegalDocumentFile) => void;
}) {
  return (
    <details
      ref={detailsRef}
      className="v12-legal-document"
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary className="settings-nav-row">
        <span className="backup-row-title">{title}</span>
        <ChevronRight size={15} strokeWidth={1.75} className="route-row-chev" aria-hidden="true" />
      </summary>
      {open && (
        <LegalText
          file={file}
          onOpenExternalUrl={onOpenExternalUrl}
          onOpenBuiltInDocument={onOpenBuiltInDocument}
        />
      )}
    </details>
  );
}

function LegalText({
  file,
  onOpenExternalUrl,
  onOpenBuiltInDocument,
}: {
  file: BuiltInLegalDocumentFile;
  onOpenExternalUrl: (url: string) => void;
  onOpenBuiltInDocument: (file: BuiltInLegalDocumentFile) => void;
}) {
  const [result, setResult] = useState<{ text: string } | 'error' | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}legal/${file}`, { signal: controller.signal });
        if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
          throw new Error('Legal document unavailable');
        }
        const text = await response.text();
        if (!controller.signal.aborted) setResult({ text });
      } catch {
        if (!controller.signal.aborted) setResult('error');
      }
    }
    void load();
    return () => controller.abort();
  }, [file, attempt]);

  if (!result) return <p className="v12-settings-message" role="status">正在加载许可文本…</p>;
  if (result === 'error') {
    return (
      <div className="v12-settings-message">
        <p role="alert">文件读取失败</p>
        <button
          type="button"
          className="ya-btn ya-btn-secondary ya-btn-sm"
          onClick={() => {
            setResult(null);
            setAttempt((previous) => previous + 1);
          }}
        >
          重试
        </button>
      </div>
    );
  }
  if (file.endsWith('.md')) {
    return (
      <div className="v12-legal-body">
        <LegalMarkdown
          markdown={result.text}
          onOpenExternalUrl={onOpenExternalUrl}
          onOpenBuiltInDocument={onOpenBuiltInDocument}
        />
      </div>
    );
  }
  return (
    <div className="v12-legal-body">
      <pre className="v12-legal-text ya-mono">{result.text}</pre>
    </div>
  );
}

function ReleaseQrCode() {
  const [{ path, width }] = useState(() => {
    const qr = generateQrCode(RELEASES_URL);
    const path = qr.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x} ${y}h1v1h-1z`] : [])).join('');
    return { path, width: qr.length + 8 };
  });
  return (
    <svg
      className="v12-release-qr"
      role="img"
      aria-label="CocoDot GitHub 发布页二维码"
      viewBox={`-4 -4 ${width} ${width}`}
      width={width * 4}
      height={width * 4}
      shapeRendering="crispEdges"
    >
      <rect x={-4} y={-4} width={width} height={width} fill="white" />
      <path d={path} fill="black" />
    </svg>
  );
}

function SettingsRecommend() {
  const [statusMessage, setStatusMessage] = useState('');
  const [sharing, setSharing] = useState(false);
  const canShareLink = isNativeApp() || canNativeShareText();

  const handleCopyLink = async () => {
    const copied = await copyTextToClipboard(RELEASES_URL);
    if (copied) {
      glassHaptics.confirm();
      setStatusMessage('已复制发布页链接');
    } else {
      glassHaptics.reject();
      setStatusMessage('可长按下方链接手动复制');
    }
  };

  const handleShareLink = async () => {
    if (sharing) return;
    setSharing(true);
    const shareText = `${APP_NAME} — 本地优先的地点收藏与路线规划工具`;
    try {
      if (isNativeApp()) {
        await Share.share({
          title: APP_NAME,
          text: shareText,
          url: RELEASES_URL,
          dialogTitle: `分享 ${APP_NAME}`,
        });
        glassHaptics.confirm();
        return;
      }
      if (canNativeShareText()) {
        await navigator.share({
          title: APP_NAME,
          text: shareText,
          url: RELEASES_URL,
        });
        glassHaptics.confirm();
        return;
      }
    } catch (error) {
      if (
        (error instanceof DOMException && error.name === 'AbortError') ||
        (error instanceof Error && /cancel|abort|dismiss/i.test(error.message))
      ) {
        return;
      }
      const copied = await copyTextToClipboard(RELEASES_URL);
      setStatusMessage(copied ? '已复制发布页链接' : '可长按下方链接手动复制');
    } finally {
      setSharing(false);
    }
  };

  return (
    <section className="settings-block v12-recommend-page">
      <div className="backup-well ya-sunken v12-release-card v12-recommend-card">
        <div className="v12-recommend-brand">
          <strong>{APP_NAME}</strong>
          <span className="ya-mono">v{APP_VERSION}</span>
        </div>
        <div className="v12-recommend-qr-frame">
          <ReleaseQrCode />
        </div>
        <div className="v12-release-card-content">
          <p className="v12-recommend-caption">扫码打开 GitHub 发布页，分享给一起探索的朋友</p>
          <div className="v12-recommend-actions">
            <button
              type="button"
              className="ya-btn ya-btn-primary ya-btn-sm"
              onClick={() => void handleCopyLink()}
            >
              <Copy size={14} strokeWidth={1.85} />
              <span>复制 Release 链接</span>
            </button>
            {canShareLink && (
              <button
                type="button"
                className="ya-btn ya-btn-secondary ya-btn-sm"
                disabled={sharing}
                onClick={() => void handleShareLink()}
              >
                <Share2 size={14} strokeWidth={1.85} />
                <span>分享链接</span>
              </button>
            )}
          </div>
          {statusMessage && <p className="backup-row-sub" role="status">{statusMessage}</p>}
          {statusMessage === '可长按下方链接手动复制' && (
            <p className="v12-release-url ya-mono">{RELEASES_URL}</p>
          )}
        </div>
      </div>
    </section>
  );
}

function SettingsAbout({
  onNotify,
  onDialogActiveChange,
}: {
  onNotify: SettingsModalProps['onNotify'];
  onDialogActiveChange?: (active: boolean) => void;
}) {
  const updateRequest = useRef<AbortController | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [releaseTag, setReleaseTag] = useState<string | null>(null);
  const [openDocs, setOpenDocs] = useState<Partial<Record<BuiltInLegalDocumentFile, boolean>>>({});
  const docRefs = useRef<Partial<Record<BuiltInLegalDocumentFile, HTMLDetailsElement | null>>>({});
  useEffect(() => () => updateRequest.current?.abort(), []);
  useLayoutEffect(() => {
    onDialogActiveChange?.(releaseTag !== null);
  }, [releaseTag, onDialogActiveChange]);
  useEffect(() => () => onDialogActiveChange?.(false), [onDialogActiveChange]);

  const openBuiltInDocument = useCallback((file: BuiltInLegalDocumentFile) => {
    setOpenDocs((prev) => ({ ...prev, [file]: true }));
    window.requestAnimationFrame(() => {
      docRefs.current[file]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  const checkForUpdate = async () => {
    if (updateRequest.current) return;
    const controller = new AbortController();
    updateRequest.current = controller;
    setCheckingUpdate(true);
    try {
      const response = await fetch(GITHUB_RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 404) {
        onNotify?.(`GitHub 暂无可用的发布版本，当前为 v${APP_VERSION}`, 'info');
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { tag_name: tag } = await response.json();
      if (controller.signal.aborted) return;
      if (typeof tag !== 'string') throw new Error('Missing release tag');
      if (compareVersions(tag, APP_VERSION) > 0) setReleaseTag(tag);
      else onNotify?.(`当前已是最新版本 v${APP_VERSION}`, 'ok');
    } catch {
      if (!controller.signal.aborted) onNotify?.(`检查更新失败，当前为 v${APP_VERSION}`, 'error');
    } finally {
      if (!controller.signal.aborted) {
        updateRequest.current = null;
        setCheckingUpdate(false);
      }
    }
  };

  const openLink = async (url: string) => {
    try {
      await openExternalUrl(url);
      return true;
    } catch {
      onNotify?.('无法打开链接，请重试', 'error');
      return false;
    }
  };

  return (
    <>
      <section className="settings-block">
        <div className="v12-about-version">
          <strong>{APP_NAME}</strong>
          <span className="ya-mono">v{APP_VERSION}</span>
        </div>
        <div className="backup-well ya-sunken settings-nav-list v12-about-list">
          <button type="button" className="settings-nav-row" onClick={() => void openLink(GITHUB_REPO_URL)}>
            <span className="backup-row-title route-grow">源码仓库</span>
            <ExternalLink size={15} strokeWidth={1.75} className="route-row-chev" />
          </button>
          <div className="settings-nav-divider" />
          <button
            type="button"
            className="settings-nav-row"
            disabled={checkingUpdate}
            onClick={() => void checkForUpdate()}
          >
            <span className="backup-row-title route-grow">{checkingUpdate ? '检查更新中…' : '检查更新'}</span>
            <RefreshCw size={15} strokeWidth={1.75} className="route-row-chev" />
          </button>
        </div>
      </section>

      <section className="settings-block">
        <h3 className="settings-block-title">许可与隐私</h3>
        <div className="backup-well ya-sunken settings-nav-list v12-about-list">
          {LEGAL_DOCUMENTS.map((doc, index) => (
            <Fragment key={doc.file}>
              {index > 0 && <div className="settings-nav-divider" />}
              <LegalDocument
                file={doc.file}
                title={doc.title}
                open={Boolean(openDocs[doc.file])}
                onToggle={(nextOpen) =>
                  setOpenDocs((prev) => (Boolean(prev[doc.file]) === nextOpen ? prev : { ...prev, [doc.file]: nextOpen }))
                }
                detailsRef={(node) => {
                  docRefs.current[doc.file] = node;
                }}
                onOpenExternalUrl={(url) => void openLink(url)}
                onOpenBuiltInDocument={openBuiltInDocument}
              />
            </Fragment>
          ))}
        </div>
      </section>

      <GlassConfirmDialog
        open={releaseTag !== null}
        title={releaseTag ? `发现新版本 ${releaseTag}` : '发现新版本'}
        description={`当前版本 v${APP_VERSION}。前往 GitHub 发布页查看版本说明和下载。`}
        tone="primary"
        confirmLabel="前往发布页"
        cancelLabel="稍后"
        onCancel={() => setReleaseTag(null)}
        onConfirm={async () => {
          if (releaseTag && await openLink(`${RELEASES_URL}/tag/${encodeURIComponent(releaseTag)}`)) {
            setReleaseTag(null);
          }
        }}
      />
    </>
  );
}

export function SettingsModal({
  mapConfig,
  onRestored,
  onOpenLibrary,
  onGeoJsonImported,
  onResetDemo,
  onOpenKeyGuide,
  onReplayOnboarding,
  onOpenFeedback,
  onNotify,
  onGlassOverlayActiveChange,
  onLogout,
  onClose,
}: SettingsModalProps) {
  const runtimeMode = getStorageRuntimeMode();
  const localFirst = isLocalFirstMode();
  const nativeApp = isNativeApp();
  const { prefs, updatePreferences } = useAppPreferences();
  const [page, setPage] = useState<SettingsPage>('root');
  const [navMenuOverlayActive, setNavMenuOverlayActive] = useState(false);
  const [aboutDialogOverlayActive, setAboutDialogOverlayActive] = useState(false);
  const titleId = useId();
  const [appIcon, setAppIcon] = useState<AppIconId>(() => loadStoredAppIcon());
  const [switchingIcon, setSwitchingIcon] = useState(false);
  const hapticsEnabled = useGlassHapticsEnabled();
  const hapticsTitleId = useId();
  const navAppLabelId = useId();
  const hapticsSwitchRef = useRef<LiquidGlassSwitchHandle | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const geoJsonInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [geoJsonFeedback, setGeoJsonFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<BackupSummary | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreSuccess, setRestoreSuccess] = useState<string | null>(null);
  const navAppOptions = nativeApp ? NATIVE_NAV_APPS : WEB_NAV_APPS;
  const unavailableNavApps = navAppOptions
    .filter(({ disabled }) => disabled)
    .map(({ label }) => label)
    .join('、');
  const selectedNavApp = navAppOptions.some(({ value, disabled }) => value === prefs.navApp && !disabled)
    ? prefs.navApp
    : 'amap';

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [page]);

  const hasGlassOverlay =
    (page === 'root' && navMenuOverlayActive) || (page === 'about' && aboutDialogOverlayActive);

  useLayoutEffect(() => {
    onGlassOverlayActiveChange?.(hasGlassOverlay);
  }, [hasGlassOverlay, onGlassOverlayActiveChange]);

  useEffect(() => () => onGlassOverlayActiveChange?.(false), [onGlassOverlayActiveChange]);

  useEffect(() => {
    if (nativeApp && prefs.navApp !== selectedNavApp) updatePreferences({ navApp: selectedNavApp });
  }, [nativeApp, prefs.navApp, selectedNavApp, updatePreferences]);

  useEffect(() => {
    let alive = true;
    void getActiveAppIcon().then((resolved) => {
      if (alive) setAppIcon(resolved);
    });
    return () => {
      alive = false;
    };
  }, []);

  const handleSelectAppIcon = async (next: AppIconId) => {
    if (switchingIcon || next === appIcon) return;
    const prev = appIcon;
    setAppIcon(next);
    setSwitchingIcon(true);
    glassHaptics.selection();
    try {
      const result = await setActiveAppIcon(next);
      setAppIcon(result.icon);
      if (result.nativeApplied && result.changed) {
        onNotify?.(
          result.applied ? '图标已切换' : '图标已切换，回到桌面后生效',
          'info',
        );
      }
    } catch {
      setAppIcon(prev);
      glassHaptics.reject();
      onNotify?.('图标切换失败，请重试', 'error');
    } finally {
      setSwitchingIcon(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSelectedFile(file);
    setValidation(null);
    setBackupError(null);
    setConfirmOverwrite(false);
    setRestoreSuccess(null);
    setValidating(true);

    try {
      const summary = await api.validateBackup(file);
      setValidation(summary);
    } catch (err) {
      setBackupError(getFriendlyErrorMessage(err, '备份包校验失败'));
    } finally {
      setValidating(false);
    }
  };

  const handleRestore = async () => {
    if (!selectedFile || !validation || !confirmOverwrite || restoring) return;
    setRestoring(true);
    setBackupError(null);
    try {
      const result = await api.restoreBackup(selectedFile, validation.sha256);
      await onRestored();
      glassHaptics.confirm();
      setRestoreSuccess(
        `已恢复 ${result.places} 个地点、${result.images} 张图片、${result.basketItems} 个清单项、${result.savedRoutes} 条路线、${result.collections} 个合集和 ${result.departurePoints} 个常用出发点`,
      );
      setValidation(null);
      setSelectedFile(null);
      setConfirmOverwrite(false);
    } catch (err) {
      glassHaptics.reject();
      setBackupError(getFriendlyErrorMessage(err, '恢复备份失败'));
    } finally {
      setRestoring(false);
    }
  };

  const handleGeoJsonExport = async () => {
    setExporting(true);
    setGeoJsonFeedback(null);
    try {
      const blob = await api.exportGeoJson();
      const msg = await shareOrDownloadBlob(blob, 'urbex-places.geojson', '导出 GeoJSON 地点数据');
      if (msg) {
        glassHaptics.confirm();
        setGeoJsonFeedback({ message: msg, error: false });
      }
    } catch (err) {
      glassHaptics.reject();
      const message = err instanceof ApiClientError && err.status === 413
        ? '地点资料超过 GeoJSON 导出上限，可导出完整 ZIP'
        : getFriendlyErrorMessage(err, 'GeoJSON 导出失败');
      setGeoJsonFeedback({ message, error: true });
    } finally {
      setExporting(false);
    }
  };

  const handleZipExport = async () => {
    if (exportingZip) return;
    setExportingZip(true);
    setBackupError(null);
    try {
      const blob = await api.exportBackupBlob();
      const msg = await shareOrDownloadBlob(blob, 'urbex-backup.zip', '导出完整数据备份 ZIP');
      if (msg) {
        glassHaptics.confirm();
        setRestoreSuccess(msg);
      }
    } catch (err) {
      glassHaptics.reject();
      setBackupError(getFriendlyErrorMessage(err, '导出 ZIP 备份失败'));
    } finally {
      setExportingZip(false);
    }
  };

  const handleResetDemo = async () => {
    if (!onResetDemo || resettingDemo) return;
    setResettingDemo(true);
    try {
      await onResetDemo();
      glassHaptics.confirm();
      setRestoreSuccess(
        runtimeMode === 'web_demo' ? '已重置为初始演示数据' : '已导入示例地点数据',
      );
    } catch (err) {
      glassHaptics.reject();
      setBackupError(getFriendlyErrorMessage(err, '操作失败'));
    } finally {
      setResettingDemo(false);
    }
  };

  const handleGeoJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setGeoJsonFeedback(null);
    if (file.size > 16 * 1024 * 1024) {
      glassHaptics.reject();
      setGeoJsonFeedback({ message: 'GeoJSON 文件上限为 16 MiB', error: true });
      return;
    }

    setImporting(true);
    try {
      const document: unknown = JSON.parse(await file.text());
      const result = await api.importGeoJson(document);
      glassHaptics.confirm();
      setGeoJsonFeedback({ message: `已导入 ${result.created} 个地点，跳过 ${result.skipped} 个重复地点`, error: false });
      await onGeoJsonImported();
    } catch (err) {
      glassHaptics.reject();
      setGeoJsonFeedback({
        message: err instanceof SyntaxError ? '文件内容不是有效的 JSON' : getFriendlyErrorMessage(err, 'GeoJSON 导入失败'),
        error: true,
      });
    } finally {
      setImporting(false);
    }
  };

  const mapEngineShort = mapConfig?.sdk ? '高德地图' : '默认地图';

  return (
    <div className="modal-scrim center" onClick={onClose}>
      <div
        className="settings-modal ya-surface"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="settings-head">
          <div className="settings-head-left">
            {page !== 'root' && (
              <button
                type="button"
                className="ya-icon-btn settings-back-btn"
                onClick={() => setPage('root')}
                aria-label="返回设置主页"
              >
                <ChevronLeft size={18} strokeWidth={2.1} />
              </button>
            )}
            <h2 id={titleId} className="settings-title">{PAGE_TITLES[page]}</h2>
          </div>
          <button type="button" className="ya-icon-btn" onClick={onClose} aria-label="关闭设置">
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        <div ref={scrollRef} className="settings-scroll">
          {page === 'root' && (
            <>
              {/* 1. Appearance & Material */}
              <section className="settings-block">
                <div className="settings-block-title">外观与材质</div>
                <div className="backup-well ya-sunken">
                  <div className="settings-pref-row">
                    <div className="backup-row-title" id="settings-glass-label">
                      液态玻璃
                    </div>
                    <LiquidGlassSwitch
                      checked={prefs.glassEnabled}
                      onChange={(next) => updatePreferences({ glassEnabled: next })}
                      size="mobile"
                      svgRefraction={false}
                      ariaLabelledBy="settings-glass-label"
                    />
                  </div>

                  <div className="backup-divider" />

                  {nativeApp && (
                    <>
                      <div
                        className="settings-pref-row"
                        onPointerDown={(e) => {
                          if (e.button === 0) hapticsSwitchRef.current?.previewPress();
                        }}
                        onPointerCancel={() => hapticsSwitchRef.current?.previewRelease()}
                        onPointerLeave={() => hapticsSwitchRef.current?.previewRelease()}
                        onClick={() => hapticsSwitchRef.current?.triggerToggle()}
                        style={{ cursor: 'pointer' }}
                      >
                        <div id={hapticsTitleId} className="backup-row-title">触感反馈</div>
                        <LiquidGlassSwitch
                          ref={hapticsSwitchRef}
                          checked={hapticsEnabled}
                          disableHaptics
                          size="mobile"
                          svgRefraction={false}
                          ariaLabelledBy={hapticsTitleId}
                          onChange={(next) => glassHaptics.setEnabled(next)}
                        />
                      </div>
                      <div className="backup-divider" />
                    </>
                  )}

                  <div className="settings-pref-row">
                    <div className="backup-row-title">外观</div>
                    <LiquidGlassSegmented<ThemePreference>
                      className="compact"
                      ariaLabel="外观主题"
                      svgRefraction={false}
                      value={prefs.themeMode}
                      onChange={(next) => updatePreferences({ themeMode: next })}
                      options={[
                        { value: 'auto', label: '自动' },
                        { value: 'akari', label: '浅色' },
                        { value: 'yoru', label: '深色' },
                      ]}
                    />
                  </div>

                  <div className="backup-divider" />

                  <div className="settings-pref-row settings-icon-row">
                    <div className="backup-row-title" id="settings-app-icon-label">
                      应用图标
                    </div>
                    <div
                      className="settings-icon-picker"
                      role="radiogroup"
                      aria-labelledby="settings-app-icon-label"
                    >
                      {APP_ICON_OPTIONS.map((option) => {
                        const selected = appIcon === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={switchingIcon}
                            className={`settings-icon-opt${selected ? ' active' : ''}`}
                            onClick={() => void handleSelectAppIcon(option.id)}
                          >
                            <span className="settings-icon-thumb">
                              <img
                                src={option.previewSrc}
                                alt={option.label}
                                width={52}
                                height={52}
                                draggable={false}
                              />
                              {selected && (
                                <span className="settings-icon-check" aria-hidden="true">
                                  <Check size={11} strokeWidth={3} />
                                </span>
                              )}
                            </span>
                            <span className="settings-icon-label">{option.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>

              {/* 2. Map & Travel Preferences */}
              <section className="settings-block">
                <div className="settings-block-title">地图与出行</div>
                <div className="backup-well ya-sunken">
                  <div className="settings-pref-row">
                    <div className="backup-row-title">出行方式</div>
                    <LiquidGlassSegmented<RouteMode>
                      className="compact"
                      ariaLabel="默认出行方式"
                      svgRefraction={false}
                      value={prefs.defaultRouteMode}
                      onChange={(next) => updatePreferences({ defaultRouteMode: next })}
                      options={[
                        { value: 'transit', label: '公交' },
                        { value: 'walking', label: '步行' },
                        { value: 'driving', label: '驾车' },
                      ]}
                    />
                  </div>

                  <div className="backup-divider" />

                  <div className="settings-pref-row">
                    <div className="backup-row-title">坐标格式</div>
                    <LiquidGlassSegmented<CoordFormatPreference>
                      className="compact"
                      ariaLabel="默认坐标格式"
                      svgRefraction={false}
                      value={prefs.coordFormat}
                      onChange={(next) => updatePreferences({ coordFormat: next })}
                      options={[
                        { value: 'gcj02', label: 'GCJ-02' },
                        { value: 'wgs84', label: 'WGS-84' },
                      ]}
                    />
                  </div>

                  <div className="backup-divider" />

                  <div className="settings-pref-row v12-settings-nav-app">
                    <div className="backup-row-title" id={navAppLabelId}>导航应用</div>
                    <NavAppDropdown
                      value={selectedNavApp}
                      options={navAppOptions}
                      labelId={navAppLabelId}
                      onChange={(next) => updatePreferences({ navApp: next })}
                      onOverlayActiveChange={setNavMenuOverlayActive}
                    />
                    {unavailableNavApps && (
                      <p className="backup-row-sub v12-settings-nav-note">
                        {unavailableNavApps}跳转暂不可用
                      </p>
                    )}
                  </div>

                  <div className="backup-divider" />

                  <div className="settings-pref-row">
                    <div className="backup-row-title" id="settings-autolocate-label">
                      启动自动定位
                    </div>
                    <LiquidGlassSwitch
                      checked={prefs.autoLocateOnStart}
                      onChange={(next) => updatePreferences({ autoLocateOnStart: next })}
                      size="mobile"
                      svgRefraction={false}
                      ariaLabelledBy="settings-autolocate-label"
                    />
                  </div>
                </div>
              </section>

              {/* 3. Categorized Drill-down Navigation */}
              <section className="settings-block">
                <div className="settings-block-title">服务与数据</div>
                <div className="backup-well ya-sunken settings-nav-list">
                  {onOpenLibrary && (
                    <>
                      <button
                        type="button"
                        className="settings-nav-row"
                        onClick={() => onOpenLibrary('collections')}
                      >
                        <span className="settings-nav-ico">
                          <FolderOpen size={16} strokeWidth={1.85} />
                        </span>
                        <div className="route-grow">
                          <div className="backup-row-title">合集与常用出发点</div>
                        </div>
                        <ChevronRight size={15} strokeWidth={1.75} className="route-row-chev" />
                      </button>

                      <div className="settings-nav-divider" />
                    </>
                  )}

                  <button
                    type="button"
                    className="settings-nav-row"
                    onClick={() => setPage('map')}
                  >
                    <span className="settings-nav-ico">
                      <MapIcon size={16} strokeWidth={1.85} />
                    </span>
                    <div className="route-grow">
                      <div className="backup-row-title">地图与服务</div>
                    </div>
                    <span className="settings-nav-val">{mapEngineShort}</span>
                    <ChevronRight size={15} strokeWidth={1.75} className="route-row-chev" />
                  </button>

                  <div className="settings-nav-divider" />

                  <button
                    type="button"
                    className="settings-nav-row"
                    onClick={() => setPage('data')}
                  >
                    <span className="settings-nav-ico">
                      <Database size={16} strokeWidth={1.85} />
                    </span>
                    <div className="route-grow">
                      <div className="backup-row-title">数据与备份</div>
                    </div>
                    <ChevronRight size={15} strokeWidth={1.75} className="route-row-chev" />
                  </button>

                  <div className="settings-nav-divider" />

                  <button type="button" className="settings-nav-row" onClick={() => setPage('about')}>
                    <span className="settings-nav-ico">
                      <ScrollText size={16} strokeWidth={1.85} />
                    </span>
                    <span className="backup-row-title route-grow">关于与开源许可</span>
                    <span className="settings-nav-val ya-mono">v{APP_VERSION}</span>
                    <ChevronRight size={15} strokeWidth={1.75} className="route-row-chev" />
                  </button>
                </div>
              </section>

              {/* Support & Account */}
              <section className="settings-block">
                <div className="settings-block-title">{localFirst ? '支持' : '支持与账号'}</div>
                <div className="backup-well ya-sunken settings-nav-list">
                  <button
                    type="button"
                    className="settings-nav-row"
                    onClick={() => {
                      onClose();
                      onReplayOnboarding();
                    }}
                  >
                    <span className="settings-nav-ico">
                      <BookOpen size={16} strokeWidth={1.85} />
                    </span>
                    <div className="route-grow">
                      <div className="backup-row-title">重看使用指引</div>
                    </div>
                    <ChevronRight size={15} strokeWidth={1.75} className="route-row-chev" />
                  </button>
                  <div className="settings-nav-divider" />
                  <button
                    type="button"
                    className="settings-nav-row"
                    onClick={() => setPage('recommend')}
                  >
                    <span className="settings-nav-ico">
                      <QrCode size={16} strokeWidth={1.85} />
                    </span>
                    <div className="route-grow">
                      <div className="backup-row-title">推荐 CocoDot</div>
                    </div>
                    <span className="settings-nav-val">扫码分享</span>
                    <ChevronRight size={15} strokeWidth={1.75} className="route-row-chev" />
                  </button>
                  {onOpenFeedback && (
                    <>
                      <div className="settings-nav-divider" />
                      <button
                        type="button"
                        className="settings-nav-row"
                        onClick={() => {
                          onClose();
                          onOpenFeedback();
                        }}
                      >
                        <span className="settings-nav-ico">
                          <MessageSquareWarning size={16} strokeWidth={1.85} />
                        </span>
                        <div className="route-grow">
                          <div className="backup-row-title">报告问题</div>
                        </div>
                        <ChevronRight size={15} strokeWidth={1.75} className="route-row-chev" />
                      </button>
                    </>
                  )}
                  {!localFirst && (
                    <>
                      <div className="settings-nav-divider" />
                      <button
                        type="button"
                        className="settings-nav-row danger"
                        onClick={() => void onLogout()}
                      >
                        <span className="settings-nav-ico danger">
                          <LogOut size={16} strokeWidth={1.85} />
                        </span>
                        <div className="route-grow">
                          <div className="backup-row-title">退出登录</div>
                        </div>
                      </button>
                    </>
                  )}
                </div>
              </section>
            </>
          )}

          {page === 'about' && (
            <SettingsAbout
              onNotify={onNotify}
              onDialogActiveChange={setAboutDialogOverlayActive}
            />
          )}

          {page === 'recommend' && <SettingsRecommend />}

          {page === 'data' && (
            <>
              <section className="settings-block">
                <div className="settings-block-title">GeoJSON</div>
                <div className="backup-well ya-sunken">
                  <div className="backup-row">
                    <div>
                      <div className="backup-row-sub">WGS84 · 自动去重</div>
                    </div>
                  </div>
                  <div className="route-toolbar">
                    <button
                      type="button"
                      className="ya-btn ya-btn-secondary ya-btn-sm"
                      disabled={exporting || importing || restoring}
                      onClick={() => void handleGeoJsonExport()}
                    >
                      {exporting ? (
                        <span className="ya-breathe" />
                      ) : (
                        <Download size={14} strokeWidth={1.85} />
                      )}
                      <span>{exporting ? '导出中…' : '导出'}</span>
                    </button>
                    <button
                      type="button"
                      className="ya-btn ya-btn-secondary ya-btn-sm"
                      disabled={importing || exporting || restoring}
                      onClick={() => geoJsonInputRef.current?.click()}
                    >
                      {importing ? (
                        <span className="ya-breathe" />
                      ) : (
                        <Upload size={14} strokeWidth={1.85} />
                      )}
                      <span>{importing ? '导入中…' : '导入'}</span>
                    </button>
                    <input
                      ref={geoJsonInputRef}
                      type="file"
                      accept=".geojson,.json,application/geo+json,application/json"
                      aria-label="选择 GeoJSON 文件"
                      hidden
                      onChange={handleGeoJsonImport}
                    />
                  </div>
                  {geoJsonFeedback && (
                    <div role="status" className={`backup-feedback ${geoJsonFeedback.error ? 'error' : 'ok'}`}>
                      {geoJsonFeedback.message}
                    </div>
                  )}
                </div>
              </section>

              <section className="settings-block">
                <div className="settings-block-title">完整备份</div>
                <div className="backup-well ya-sunken">
                  <div className="backup-row">
                    <div>
                      <div className="backup-row-title">导出备份</div>
                      <div className="backup-row-sub">
                        地点、图片与路线 (ZIP)
                      </div>
                    </div>
                    <button
                      type="button"
                      className="ya-btn ya-btn-secondary ya-btn-sm"
                      onClick={() => void handleZipExport()}
                      disabled={exportingZip || restoring}
                    >
                      {exportingZip ? (
                        <span className="ya-breathe" />
                      ) : (
                        <Download size={14} strokeWidth={1.85} />
                      )}
                      <span>{exportingZip ? '打包中…' : '导出'}</span>
                    </button>
                  </div>

                  <div className="backup-divider" />

                  <div className="backup-row">
                    <div>
                      <div className="backup-row-title">恢复备份</div>
                    </div>
                    <button
                      type="button"
                      className="ya-btn ya-btn-secondary ya-btn-sm"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={validating || restoring}
                    >
                      {validating ? (
                        <span className="ya-breathe" />
                      ) : (
                        <Upload size={14} strokeWidth={1.85} />
                      )}
                      <span>{validating ? '校验中…' : '选择 ZIP'}</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".zip,application/zip"
                      hidden
                      onChange={handleFileChange}
                    />
                  </div>

                  {backupError && (
                    <div className="backup-feedback error">
                      <AlertTriangle size={14} strokeWidth={2} />
                      <span>{backupError}</span>
                    </div>
                  )}

                  {restoreSuccess && (
                    <div className="backup-feedback ok">
                      <CheckCircle2 size={14} strokeWidth={2} />
                      <span>{restoreSuccess}</span>
                    </div>
                  )}

                  {validation && selectedFile && (
                    <div className="backup-preview">
                      <div className="backup-preview-head">
                        校验通过 · {selectedFile.name}
                      </div>
                      <div className="backup-stats">
                        <span className="ya-badge primary">地点 {validation.places}</span>
                        <span className="ya-badge primary">图片 {validation.images}</span>
                        <span className="ya-badge neutral">待规划 {validation.basketItems}</span>
                        <span className="ya-badge neutral">已保存路线 {validation.savedRoutes}</span>
                        <span className="ya-badge neutral">地点合集 {validation.collections}</span>
                        <span className="ya-badge neutral">常用出发点 {validation.departurePoints}</span>
                      </div>
                      <div className="backup-meta ya-mono">
                        备份时间：{formatTimestamp(validation.createdAt)}
                        <br />
                        SHA-256：{validation.sha256.slice(0, 12)}…{validation.sha256.slice(-8)}
                      </div>
                      <label className="backup-confirm-check">
                        <input
                          type="checkbox"
                          checked={confirmOverwrite}
                          onChange={(e) => setConfirmOverwrite(e.target.checked)}
                        />
                        <span>我确认用这份备份整体覆盖当前资料库，包括地点、图片、路线、合集和常用出发点</span>
                      </label>
                      <div className="backup-preview-actions">
                        <button
                          type="button"
                          className="ya-btn ya-btn-ghost ya-btn-sm"
                          onClick={() => {
                            setValidation(null);
                            setSelectedFile(null);
                            setConfirmOverwrite(false);
                          }}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="ya-btn ya-btn-danger ya-btn-sm"
                          disabled={!confirmOverwrite || restoring || importing}
                          onClick={handleRestore}
                        >
                          {restoring ? (
                            <>
                              <span className="ya-breathe" />
                              <span>恢复中…</span>
                            </>
                          ) : (
                            '确认覆盖恢复'
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {localFirst && onResetDemo && (
                <section className="settings-block">
                  <div className="settings-block-title">
                    {runtimeMode === 'web_demo' ? '演示数据' : '示例数据'}
                  </div>
                  <div className="backup-well ya-sunken">
                    <div className="backup-row">
                      <div className="backup-row-title">
                        {runtimeMode === 'web_demo' ? '重置演示数据' : '导入示例地点'}
                      </div>
                      <button
                        type="button"
                        className="ya-btn ya-btn-secondary ya-btn-sm"
                        disabled={resettingDemo || restoring}
                        onClick={() => void handleResetDemo()}
                      >
                        {resettingDemo ? (
                          <span className="ya-breathe" />
                        ) : (
                          <RotateCcw size={14} strokeWidth={1.85} />
                        )}
                        <span>
                          {resettingDemo
                            ? '处理中…'
                            : runtimeMode === 'web_demo'
                              ? '重置'
                              : '导入'}
                        </span>
                      </button>
                    </div>
                  </div>
                </section>
              )}
            </>
          )}

          {page === 'map' && (
            <>
              <section className="settings-block">
                <div className="settings-block-title">服务状态</div>
                <div className="status-well ya-sunken">
                  <div className="status-kv">
                    <span>数据存储</span>
                    <span className="status-flag">
                      <span className="ya-dot success" />
                      <span>
                        {runtimeMode === 'native_local'
                          ? '本机离线'
                          : runtimeMode === 'web_demo'
                            ? '本地演示'
                            : '私有服务端'}
                      </span>
                    </span>
                  </div>
                  <div className="status-kv">
                    <span>当前底图</span>
                    <span className="status-flag">
                      <span className={`ya-dot ${mapConfig?.sdk ? 'success' : 'frost'}`} />
                      <span>{mapConfig?.sdk ? '高德地图' : '默认地图'}</span>
                    </span>
                  </div>
                  <div className="status-kv">
                    <span>搜地点与算路</span>
                    <span className="status-flag">
                      <span
                        className={`ya-dot ${
                          mapConfig?.placeSearchAvailable ? 'success' : 'warning'
                        }`}
                      />
                      <span>{mapConfig?.placeSearchAvailable ? '已启用' : '离线估算'}</span>
                    </span>
                  </div>
                </div>
              </section>

              {onOpenKeyGuide && (
                <section className="settings-block">
                  <div className="backup-well ya-sunken">
                    <div className="backup-row">
                      <div className="backup-row-title">高德地图 Key</div>
                      <button
                        type="button"
                        className="ya-btn ya-btn-secondary ya-btn-sm"
                        onClick={() => {
                          onClose();
                          onOpenKeyGuide();
                        }}
                      >
                        <KeyRound size={14} strokeWidth={1.85} />
                        <span>{mapConfig?.sdk ? '配置' : '去接入'}</span>
                      </button>
                    </div>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
