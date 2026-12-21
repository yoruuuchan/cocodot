// SPDX-License-Identifier: AGPL-3.0-only
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Share } from '@capacitor/share';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Code2,
  Compass,
  Copy,
  Database,
  Download,
  Droplets,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  LocateFixed,
  LogOut,
  Map as MapIcon,
  MessageSquareWarning,
  Navigation,
  Palette,
  QrCode,
  RefreshCw,
  RotateCcw,
  Route,
  ScrollText,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SunMoon,
  Vibrate,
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
  GITHUB_REPO_URL,
  type BackupSummary,
  type GeoJsonImportResult,
  type LinkItem,
  type MapConfig,
  type RouteMode,
} from '../api/types';
import { isNativeApp } from '../local/amapKeys';
import {
  clearLocalAiConfig,
  fetchAvailableAiModels,
  hasLocalAiConfig,
  loadLocalAiConfig,
  maskSecret,
  saveLocalAiConfig,
} from '../local/aiConfig';
import {
  exportPlacesToGpx,
  exportPlacesToKml,
  extractPointsFromGeoDocument,
  GeoParseError,
  parseGeoDocument,
  readGeoFile,
  type GeoExportPoint,
  type ParsedGeoDocument,
} from '../local/geoParsers';
import {
  ensurePersistentStorage,
  evaluateBackupReminder,
  markBackupExportedNow,
  readPersistentStorageStatus,
  type BackupReminderState,
  type PersistentStorageStatus,
} from '../local/storagePersist';
import { sanitizeExternalUrl } from '../local/urlSafety';
import {
  APP_ICON_OPTIONS,
  getActiveAppIcon,
  loadStoredAppIcon,
  setActiveAppIcon,
  supportsAppIconSwitch,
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
import {
  getDistributionFlavor,
  openExternalUrl,
  type DistributionFlavor,
} from '../utils/nativeBridge';
import { generateQrCode } from '../utils/qrCode';
import { NAV_APP_LABELS } from '../utils/routes';
import { canNativeShareText, copyTextToClipboard, shareOrDownloadBlob } from '../utils/sharing';
import { LiquidGlassLayer } from './glass/LiquidGlassLayer';
import { LiquidGlassSegmented } from './glass/LiquidGlassSegmented';
import { LiquidGlassSwitch, type LiquidGlassSwitchHandle } from './glass/LiquidGlassSwitch';
import { AppleDisclosure } from './AppleDisclosure';
import { LegalMarkdown, type BuiltInLegalDocumentFile } from './LegalMarkdown';
import type { LibrarySection } from './LibraryPanel';
import { useDismissibleSheet, useIsMobileViewport } from './mobile/useDismissibleSheet';
import '../styles/v12-settings-share.css';
import '../styles/v13-intake.css';
import '../styles/v13-citywalk.css';
import '../styles/v14-apple-sheets.css';

export type SettingsPage = 'root' | 'data' | 'map' | 'advanced' | 'ai' | 'about' | 'recommend';

type SettingsIconTone = 'blue' | 'indigo' | 'orange' | 'green' | 'teal' | 'purple' | 'slate' | 'red';

function SettingsRowIcon({ tone, children }: { tone: SettingsIconTone; children: ReactNode }) {
  return (
    <span className={`settings-ios-ico tone-${tone}`} aria-hidden="true">
      {children}
    </span>
  );
}

interface SettingsModalProps {
  mapConfig: MapConfig | null;
  placeCount?: number;
  initialPage?: SettingsPage;
  initialOpenLegalDoc?: BuiltInLegalDocumentFile | null;
  onRestored: () => Promise<void>;
  onOpenLibrary?: (section: LibrarySection) => void;
  onGeoJsonImported: () => Promise<void>;
  onResetDemo?: () => Promise<void>;
  onOpenKeyGuide?: () => void;
  onReplayOnboarding: () => void;
  onOpenFeedback?: () => void;
  onCheckUpdate?: () => void;
  checkingUpdate?: boolean;
  hasAvailableUpdate?: boolean;
  onNotify?: (text: string, tone?: 'ok' | 'info' | 'error') => void;
  onGlassOverlayActiveChange?: (active: boolean) => void;
  onLogout: () => Promise<void>;
  onClose: () => void;
}

const PAGE_TITLES: Record<SettingsPage, string> = {
  root: '设置',
  data: '数据与备份',
  map: '地图与服务',
  advanced: '高级',
  ai: 'AI 助手接口',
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

export function formatDistributionFlavorLabel(flavor: DistributionFlavor): string {
  if (flavor === 'foss') return 'FOSS 纯净开源版';
  if (flavor === 'gms') return 'GMS 便利版';
  return 'Web';
}

import { resolveDownloadPageUrl } from '../utils/downloadUrl';
export { resolveDownloadPageUrl };

export interface KmlGpxImportSummary {
  format: 'kml' | 'gpx';
  totalPoints: number;
  created: number;
  skippedDuplicates: number;
  skippedNetworkLinks: number;
  skippedInvalidPoints: number;
  warnings: string[];
  message: string;
}

export function formatKmlGpxImportMessage(
  summary: Omit<KmlGpxImportSummary, 'message'>,
): string {
  const extras: string[] = [];
  if (summary.skippedNetworkLinks > 0) {
    extras.push(`已安全忽略 ${summary.skippedNetworkLinks} 个 <NetworkLink>`);
  }
  if (summary.skippedInvalidPoints > 0) {
    extras.push(`忽略 ${summary.skippedInvalidPoints} 处越界或无效点`);
  }
  const suffix = extras.length > 0 ? `；${extras.join('，')}` : '';

  if (summary.totalPoints === 0) {
    return `文件中未找到可导入的点位${suffix}`;
  }
  return `共解析 ${summary.totalPoints} 个点位：导入 ${summary.created} 个，跳过重名同位 ${summary.skippedDuplicates} 个${suffix}`;
}

function isRawGeoTextInput(
  input: File | { text: string; fileName?: string },
): input is { text: string; fileName?: string } {
  return typeof (input as { text?: unknown }).text === 'string';
}

export async function importKmlOrGpxDocument(
  input: File | { text: string; fileName?: string },
  importer: (body: unknown) => Promise<GeoJsonImportResult> = api.importGeoJson,
  options: { includeGeometryCentroids?: boolean } = {},
): Promise<KmlGpxImportSummary> {
  const doc: ParsedGeoDocument = isRawGeoTextInput(input)
    ? parseGeoDocument(input.text, { fileName: input.fileName })
    : await readGeoFile(input);

  if (doc.format !== 'kml' && doc.format !== 'gpx') {
    throw new GeoParseError('UNSUPPORTED_FORMAT', '仅支持导入 .kml 或 .gpx 点位文件');
  }

  const points = extractPointsFromGeoDocument(doc, {
    includeGeometryCentroids: Boolean(options.includeGeometryCentroids),
  });
  const skippedNetworkLinks = doc.skippedNetworkLinks;
  const skippedInvalidPoints = doc.skippedVertexCount + doc.skippedFeatureCount;

  if (points.length === 0) {
    const base = {
      format: doc.format,
      totalPoints: 0,
      created: 0,
      skippedDuplicates: 0,
      skippedNetworkLinks,
      skippedInvalidPoints,
      warnings: doc.warnings,
    };
    return { ...base, message: formatKmlGpxImportMessage(base) };
  }

  const featureCollection = {
    type: 'FeatureCollection',
    features: points.map((pt) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [pt.lng, pt.lat],
      },
      properties: {
        name: pt.name.trim().slice(0, 160) || '导入点位',
        note: pt.description ? pt.description.slice(0, 10_000) : null,
        links: pt.links,
      },
    })),
  };

  const result = await importer(featureCollection);
  const base = {
    format: doc.format,
    totalPoints: points.length,
    created: result.created,
    skippedDuplicates: result.skipped,
    skippedNetworkLinks,
    skippedInvalidPoints,
    warnings: doc.warnings,
  };
  return { ...base, message: formatKmlGpxImportMessage(base) };
}

export function extractGeoExportPointsFromGeoJson(raw: unknown): GeoExportPoint[] {
  if (!raw || typeof raw !== 'object') return [];
  const collection = raw as { type?: unknown; features?: unknown };
  if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
    return [];
  }

  const points: GeoExportPoint[] = [];
  for (const item of collection.features) {
    if (!item || typeof item !== 'object') continue;
    const feat = item as {
      geometry?: { type?: unknown; coordinates?: unknown };
      properties?: Record<string, unknown>;
    };
    if (
      feat.geometry?.type !== 'Point' ||
      !Array.isArray(feat.geometry.coordinates) ||
      feat.geometry.coordinates.length < 2
    ) {
      continue;
    }
    const lng = feat.geometry.coordinates[0];
    const lat = feat.geometry.coordinates[1];
    if (
      typeof lng !== 'number' ||
      typeof lat !== 'number' ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      continue;
    }

    const props = feat.properties && typeof feat.properties === 'object' ? feat.properties : {};
    const name =
      typeof props.name === 'string' && props.name.trim() ? props.name.trim() : '未命名地点';

    const descParts: string[] = [];
    if (typeof props.address === 'string' && props.address.trim()) {
      descParts.push(`地址：${props.address.trim()}`);
    }
    if (typeof props.note === 'string' && props.note.trim()) {
      descParts.push(props.note.trim());
    }
    if (typeof props.transportNote === 'string' && props.transportNote.trim()) {
      descParts.push(`交通：${props.transportNote.trim()}`);
    }

    const links: LinkItem[] = [];
    if (Array.isArray(props.links)) {
      for (const rawLink of props.links) {
        if (!rawLink || typeof rawLink !== 'object') continue;
        const candidate = rawLink as { url?: unknown; title?: unknown };
        const safeUrl = sanitizeExternalUrl(candidate.url);
        if (!safeUrl) continue;
        links.push({
          url: safeUrl,
          title: typeof candidate.title === 'string' && candidate.title.trim()
            ? candidate.title.trim()
            : null,
        });
      }
    }

    points.push({
      name,
      lng,
      lat,
      description: descParts.length > 0 ? descParts.join('\n') : null,
      links,
    });
  }
  return points;
}

export async function buildPlacesGeoExportBlob(
  format: 'kml' | 'gpx',
  fetchGeoJson: () => Promise<Blob> = api.exportGeoJson,
): Promise<{ blob: Blob; fileName: string; count: number; mimeType: string }> {
  const geoJsonBlob = await fetchGeoJson();
  const parsed: unknown = JSON.parse(await geoJsonBlob.text());
  const points = extractGeoExportPointsFromGeoJson(parsed);
  if (points.length === 0) {
    throw new Error('当前资料库还没有可导出的地点');
  }
  const xml =
    format === 'kml'
      ? exportPlacesToKml(points, 'CocoDot 地点')
      : exportPlacesToGpx(points, 'CocoDot 地点');
  const mimeType =
    format === 'kml'
      ? 'application/vnd.google-earth.kml+xml;charset=utf-8'
      : 'application/gpx+xml;charset=utf-8';
  return {
    blob: new Blob([xml], { type: mimeType }),
    fileName: format === 'kml' ? 'cocodot-places.kml' : 'cocodot-places.gpx',
    count: points.length,
    mimeType,
  };
}

export function formatBackupReminderCopy(state: BackupReminderState): {
  title: string;
  body: string;
} {
  if (state.reason === 'never_exported') {
    return {
      title: '可以留一份备份了',
      body: `你已经收藏了 ${state.placeCount} 个地点。有空可以存一份备份，换手机时用得上。`,
    };
  }
  const days = state.daysSinceExport ?? state.thresholdDays;
  return {
    title: '有空可以更新一下备份',
    body: `距上次备份已经 ${days} 天。可以把新收藏的地点也存一份。`,
  };
}

export function formatLastBackup(daysSinceExport: number | null): string {
  if (daysSinceExport === null) return '还未备份过';
  return daysSinceExport === 0 ? '刚刚' : `${daysSinceExport} 天前`;
}

export function formatStorageUsage(usageBytes: number): string {
  const mb = usageBytes / (1024 * 1024);
  if (mb < 1) return '不足 1 MB';
  if (mb < 1024) return `已用 ${Math.round(mb)} MB`;
  return `已用 ${(mb / 1024).toFixed(1).replace(/\.0$/, '')} GB`;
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
  subtitle,
  open,
  onToggle,
  detailsRef,
  onOpenExternalUrl,
  onOpenBuiltInDocument,
}: {
  file: BuiltInLegalDocumentFile;
  title: string;
  subtitle?: string;
  open: boolean;
  onToggle: (nextOpen: boolean) => void;
  detailsRef: (node: HTMLDivElement | null) => void;
  onOpenExternalUrl: (url: string) => void;
  onOpenBuiltInDocument: (file: BuiltInLegalDocumentFile) => void;
}) {
  const isPrivacy = file === 'PRIVACY.md';
  return (
    <AppleDisclosure
      containerRef={detailsRef}
      className="v12-legal-document"
      triggerClassName="settings-ios-row settings-ios-action"
      icon={
        <SettingsRowIcon tone={isPrivacy ? 'green' : 'slate'}>
          {isPrivacy ? <ShieldCheck size={16} strokeWidth={1.9} /> : <ScrollText size={16} strokeWidth={1.9} />}
        </SettingsRowIcon>
      }
      title={title}
      subtitle={subtitle}
      open={open}
      onToggle={onToggle}
    >
      <LegalText
        file={file}
        onOpenExternalUrl={onOpenExternalUrl}
        onOpenBuiltInDocument={onOpenBuiltInDocument}
      />
    </AppleDisclosure>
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

function ReleaseQrCode({ url, label }: { url: string; label: string }) {
  const qrData = useMemo(() => {
    try {
      const qr = generateQrCode(url);
      const path = qr.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x} ${y}h1v1h-1z`] : [])).join('');
      return { path, width: qr.length + 8 };
    } catch {
      return null;
    }
  }, [url]);

  if (!qrData) return null;

  return (
    <svg
      className="v12-release-qr"
      role="img"
      aria-label={label}
      viewBox={`-4 -4 ${qrData.width} ${qrData.width}`}
      width={qrData.width * 6}
      height={qrData.width * 6}
      shapeRendering="crispEdges"
    >
      <rect x={-4} y={-4} width={qrData.width} height={qrData.width} fill="white" />
      <path d={qrData.path} fill="black" />
    </svg>
  );
}

function SettingsRecommend({
  appIcon,
  onNotify,
}: {
  appIcon: AppIconId;
  onNotify?: SettingsModalProps['onNotify'];
}) {
  const [statusMessage, setStatusMessage] = useState('');
  const [sharing, setSharing] = useState(false);
  const downloadPageUrl = useMemo(() => resolveDownloadPageUrl(), []);
  const iconSrc = APP_ICON_OPTIONS.find(({ id }) => id === appIcon)?.previewSrc ?? APP_ICON_OPTIONS[0].previewSrc;

  const handleCopyLink = async (forSharing = false) => {
    const copied = await copyTextToClipboard(downloadPageUrl);
    if (copied) {
      glassHaptics.confirm();
      setStatusMessage(forSharing ? '已复制下载链接，可以发给好友' : '已复制下载链接');
    } else {
      glassHaptics.reject();
      setStatusMessage('可长按下方的下载页链接手动复制');
    }
  };

  const handleShareLink = async () => {
    if (sharing) return;
    const native = isNativeApp();
    if (!native && !canNativeShareText()) {
      await handleCopyLink(true);
      return;
    }
    setSharing(true);
    setStatusMessage('');
    const shareData = {
      title: APP_NAME,
      text: '用 CocoDot 收藏地点、规划路线。',
      url: downloadPageUrl,
    };
    try {
      if (native) {
        await Share.share({ ...shareData, dialogTitle: `分享 ${APP_NAME}` });
      } else {
        await navigator.share(shareData);
      }
      glassHaptics.confirm();
    } catch (error) {
      if (
        (error instanceof DOMException && error.name === 'AbortError') ||
        (error instanceof Error && /cancel|abort|dismiss/i.test(error.message))
      ) {
        return;
      }
      await handleCopyLink(true);
    } finally {
      setSharing(false);
    }
  };

  const handleOpenLink = async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch {
      onNotify?.('无法打开链接，请重试', 'error');
    }
  };

  return (
    <section className="settings-block am-card v12-recommend-card">
      <div className="v12-recommend-intro">
        <img src={iconSrc} alt="" width={56} height={56} />
        <div className="v12-recommend-brand">
          <strong>{APP_NAME}</strong>
          <span>v{APP_VERSION}</span>
        </div>
        <p className="v12-recommend-caption">把 CocoDot 分享给一起探索城市的朋友</p>
      </div>

      <ReleaseQrCode url={downloadPageUrl} label="CocoDot 下载页二维码" />

      <div className="v12-recommend-actions">
        <button
          type="button"
          className="ya-btn v13-settings-primary"
          onClick={() => void handleCopyLink()}
        >
          <Copy size={16} strokeWidth={1.85} aria-hidden="true" />
          <span>复制下载链接</span>
        </button>
        <button
          type="button"
          className="ya-btn v13-settings-secondary"
          disabled={sharing}
          onClick={() => void handleShareLink()}
        >
          <Share2 size={16} strokeWidth={1.85} aria-hidden="true" />
          <span>直接分享给好友</span>
        </button>
      </div>

      {statusMessage && <p className="v12-recommend-caption" role="status">{statusMessage}</p>}
      <div className="v12-recommend-links">
        <button
          type="button"
          className="v12-recommend-link-btn"
          onClick={() => void handleOpenLink(downloadPageUrl)}
        >
          在浏览器打开下载页
        </button>
        <button
          type="button"
          className="v12-recommend-link-btn"
          onClick={() => void handleOpenLink(RELEASES_URL)}
        >
          GitHub 发布页
        </button>
      </div>
    </section>
  );
}

function SettingsAbout({
  appIcon,
  initialOpenLegalDoc,
  checkingUpdate = false,
  hasAvailableUpdate = false,
  onCheckUpdate,
  onNotify,
}: {
  appIcon: AppIconId;
  initialOpenLegalDoc?: BuiltInLegalDocumentFile | null;
  checkingUpdate?: boolean;
  hasAvailableUpdate?: boolean;
  onCheckUpdate?: () => void;
  onNotify: SettingsModalProps['onNotify'];
}) {
  const [flavor, setFlavor] = useState<DistributionFlavor | null>(null);
  const [openDocs, setOpenDocs] = useState<Partial<Record<BuiltInLegalDocumentFile, boolean>>>(() =>
    initialOpenLegalDoc ? { [initialOpenLegalDoc]: true } : {},
  );
  const docRefs = useRef<Partial<Record<BuiltInLegalDocumentFile, HTMLDivElement | null>>>({});
  const downloadPageUrl = useMemo(() => resolveDownloadPageUrl(), []);
  const iconSrc = APP_ICON_OPTIONS.find(({ id }) => id === appIcon)?.previewSrc ?? APP_ICON_OPTIONS[0].previewSrc;

  useEffect(() => {
    if (!initialOpenLegalDoc) return;
    setOpenDocs((prev) => ({ ...prev, [initialOpenLegalDoc]: true }));
    const frame = window.requestAnimationFrame(() => {
      docRefs.current[initialOpenLegalDoc]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [initialOpenLegalDoc]);

  useEffect(() => {
    let alive = true;
    void getDistributionFlavor()
      .then((resolved) => {
        if (alive) setFlavor(resolved);
      })
      .catch(() => {
        if (alive) setFlavor('web');
      });
    return () => {
      alive = false;
    };
  }, []);

  const openBuiltInDocument = useCallback((file: BuiltInLegalDocumentFile) => {
    setOpenDocs((prev) => ({ ...prev, [file]: true }));
    window.requestAnimationFrame(() => {
      docRefs.current[file]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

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
        <div className="v12-about-hero">
          <img src={iconSrc} alt="" width={46} height={46} className="v12-about-hero-icon" />
          <div className="v12-about-version">
            <strong>{APP_NAME}</strong>
            <div className="v12-about-version-meta">
              <span className="ya-mono">v{APP_VERSION}</span>
              {flavor && (
                <span className="v13-flavor-badge">{formatDistributionFlavorLabel(flavor)}</span>
              )}
            </div>
          </div>
        </div>
        <div className="am-card settings-group-card">
          <button
            type="button"
            className="settings-ios-row settings-ios-action"
            onClick={() => void openLink(downloadPageUrl)}
          >
            <SettingsRowIcon tone="blue">
              <Download size={16} strokeWidth={1.9} />
            </SettingsRowIcon>
            <div className="settings-ios-main">
              <div className="settings-ios-title">下载页与更新说明</div>
              <div className="settings-ios-sub">获取安卓安装包、查看版本区别与安装方式</div>
            </div>
            <ExternalLink size={15} strokeWidth={1.85} className="settings-ios-chev" aria-hidden="true" />
          </button>
          <div className="settings-ios-divider" />
          <button
            type="button"
            className="settings-ios-row settings-ios-action"
            onClick={() => void openLink(GITHUB_REPO_URL)}
          >
            <SettingsRowIcon tone="slate">
              <Code2 size={16} strokeWidth={1.9} />
            </SettingsRowIcon>
            <div className="settings-ios-main">
              <div className="settings-ios-title">源码仓库</div>
            </div>
            <ExternalLink size={15} strokeWidth={1.85} className="settings-ios-chev" aria-hidden="true" />
          </button>
          <div className="settings-ios-divider" />
          <button
            type="button"
            className="settings-ios-row settings-ios-action"
            disabled={checkingUpdate}
            onClick={() => onCheckUpdate?.()}
          >
            <SettingsRowIcon tone="orange">
              <RefreshCw size={16} strokeWidth={1.9} className={checkingUpdate ? 'v13-spin' : undefined} />
            </SettingsRowIcon>
            <div className="settings-ios-main">
              <div className="settings-ios-title">检查更新</div>
            </div>
            {hasAvailableUpdate && !checkingUpdate && (
              <span className="settings-update-dot" aria-label="有新版本可用" />
            )}
            <span className="settings-ios-val">
              {checkingUpdate ? '检查中…' : hasAvailableUpdate ? '有新版本' : `v${APP_VERSION}`}
            </span>
            <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
          </button>
        </div>
      </section>

      <section className="settings-block">
        <h3 className="settings-block-title">许可与隐私</h3>
        <div className="am-card settings-group-card">
          {LEGAL_DOCUMENTS.map((doc, index) => (
            <Fragment key={doc.file}>
              {index > 0 && <div className="settings-ios-divider" />}
              <LegalDocument
                file={doc.file}
                title={doc.title}
                subtitle={flavor === 'foss' && doc.file === 'ADDITIONAL_PERMISSION.md' ? '仅 GMS 便利版适用' : undefined}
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
    </>
  );
}

export function SettingsAiSection({
  onNotify,
  onConfiguredChange,
}: {
  onNotify?: (text: string, tone?: 'ok' | 'info' | 'error') => void;
  onConfiguredChange?: (configured: boolean) => void;
}) {
  const initial = useMemo(() => loadLocalAiConfig(), []);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [model, setModel] = useState(initial.model);
  const [keyVisible, setKeyVisible] = useState(false);
  const [configured, setConfigured] = useState(() => hasLocalAiConfig(initial));
  const [savedMask, setSavedMask] = useState(() => maskSecret(initial.apiKey));
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [modelFetchNote, setModelFetchNote] = useState<string | null>(null);
  const baseUrlId = useId();
  const apiKeyId = useId();
  const modelId = useId();
  const timerRef = useRef<number | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      fetchAbortRef.current?.abort();
    };
  }, []);

  const handleFetchModels = async () => {
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    setError(null);
    setModelFetchNote(null);
    setFetchingModels(true);
    try {
      const models = await fetchAvailableAiModels(
        { baseUrl, apiKey },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setAvailableModels(models);
      if (!model.trim() && models.length === 1) {
        setModel(models[0]);
        setModelFetchNote(`已拉取并填入模型：${models[0]}`);
      } else {
        setModelFetchNote(`已拉取 ${models.length} 个模型，点选即可填入`);
      }
      glassHaptics.confirm();
    } catch (err) {
      if (controller.signal.aborted) return;
      glassHaptics.reject();
      setError(err instanceof Error ? err.message : '拉取模型失败，请手动填写模型名称');
    } finally {
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setFetchingModels(false);
      }
    }
  };

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const trimmedBase = baseUrl.trim();
    const trimmedKey = apiKey.trim();
    const trimmedModel = model.trim();

    if (!trimmedBase && !trimmedKey && !trimmedModel) {
      clearLocalAiConfig();
      setConfigured(false);
      setSavedMask('');
      onConfiguredChange?.(false);
      glassHaptics.confirm();
      onNotify?.('已清空 AI 接口配置', 'info');
      return;
    }

    if (!trimmedBase || !trimmedKey || !trimmedModel) {
      glassHaptics.reject();
      setError('请完整填写接口地址、API Key 和模型名称，或点击「清空」恢复默认');
      return;
    }

    try {
      const saved = saveLocalAiConfig({
        baseUrl: trimmedBase,
        apiKey: trimmedKey,
        model: trimmedModel,
      });
      setBaseUrl(saved.baseUrl);
      setApiKey(saved.apiKey);
      setModel(saved.model);
      const isReady = hasLocalAiConfig(saved);
      setConfigured(isReady);
      setSavedMask(maskSecret(saved.apiKey));
      onConfiguredChange?.(isReady);
      setSavedNotice(true);
      glassHaptics.confirm();
      onNotify?.('已保存 AI 助手配置（仅存当前设备）', 'ok');
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setSavedNotice(false);
      }, 1600);
    } catch (err) {
      glassHaptics.reject();
      setError(err instanceof Error ? err.message : '保存失败，请检查接口地址格式');
    }
  };

  const handleClear = () => {
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = null;
    setFetchingModels(false);
    setAvailableModels([]);
    setModelFetchNote(null);
    setError(null);
    setBaseUrl('');
    setApiKey('');
    setModel('');
    setKeyVisible(false);
    setConfigured(false);
    setSavedMask('');
    setSavedNotice(false);
    clearLocalAiConfig();
    onConfiguredChange?.(false);
    glassHaptics.selection();
    onNotify?.('已清空 AI 助手配置，可继续零门槛离线使用', 'info');
  };

  const hasAnyInput = Boolean(baseUrl.trim() || apiKey.trim() || model.trim());

  return (
    <section className="settings-block v13-data-block">
      <div className="am-card am-key-panel v13-ai-card">
        <div className="am-key-active-banner">
          <span className="am-key-active-left">
            <span className={configured ? 'ya-dot success' : 'ya-dot neutral'} aria-hidden="true" />
            <span>{configured ? '已配置个人模型接口' : '未配置（照常可用基础功能）'}</span>
          </span>
          {configured && savedMask && (
            <span className="v13-ai-mask ya-mono">{savedMask}</span>
          )}
        </div>

        <p className="v13-ai-intro">
          <strong>不填也能用攻略拆店和高德 MCP 排程</strong>；填自己的模型接口后，可解锁一句话排程与精细拆店，密钥仅存当前设备，绝不写入备份。
        </p>

        <form className="am-key-form" onSubmit={handleSave}>
          <div className="am-key-field">
            <label htmlFor={baseUrlId}>接口地址（Base URL，OpenAI 兼容）</label>
            <input
              id={baseUrlId}
              type="url"
              className="am-flat-input ya-mono"
              placeholder="https://api.openai.com/v1"
              autoComplete="off"
              spellCheck={false}
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value);
                if (availableModels.length > 0) setAvailableModels([]);
                if (modelFetchNote) setModelFetchNote(null);
                if (error) setError(null);
              }}
            />
          </div>

          <div className="am-key-field">
            <label htmlFor={apiKeyId}>API Key</label>
            <div className="am-key-input-wrap">
              <input
                id={apiKeyId}
                type={keyVisible ? 'text' : 'password'}
                className="am-key-input ya-mono"
                placeholder="粘贴你的模型 API Key"
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                onChange={(event) => {
                  setApiKey(event.target.value);
                  if (error) setError(null);
                }}
              />
              <button
                type="button"
                className="am-key-eye"
                aria-pressed={keyVisible}
                aria-controls={apiKeyId}
                aria-label={keyVisible ? '隐藏 API Key' : '显示 API Key'}
                onClick={() => setKeyVisible((v) => !v)}
              >
                {keyVisible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
          </div>

          <div className="am-key-field">
            <div className="v13-ai-field-head">
              <label htmlFor={modelId}>模型名称（Model）</label>
              <button
                type="button"
                className="v13-ai-fetch-btn"
                disabled={fetchingModels || !baseUrl.trim() || !apiKey.trim()}
                onClick={() => void handleFetchModels()}
              >
                <RefreshCw
                  size={13}
                  strokeWidth={2.2}
                  className={fetchingModels ? 'v13-spin' : undefined}
                  aria-hidden="true"
                />
                <span>{fetchingModels ? '拉取中…' : '拉取模型'}</span>
              </button>
            </div>
            <input
              id={modelId}
              type="text"
              className="am-flat-input ya-mono"
              placeholder="如 gpt-4o-mini、deepseek-chat"
              autoComplete="off"
              spellCheck={false}
              value={model}
              onChange={(event) => {
                setModel(event.target.value);
                if (error) setError(null);
              }}
            />
            {modelFetchNote && (
              <p className="v13-ai-model-caption" role="status">
                {modelFetchNote}
              </p>
            )}
            {availableModels.length > 0 && (
              <div
                className="v13-ai-model-list"
                role="listbox"
                aria-label="已拉取的可用模型"
              >
                {availableModels.map((item) => {
                  const active = model.trim() === item;
                  return (
                    <button
                      key={item}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`v13-ai-model-chip ya-mono${active ? ' is-active' : ''}`}
                      onClick={() => {
                        setModel(item);
                        if (error) setError(null);
                        glassHaptics.selection();
                      }}
                    >
                      {active && <Check size={13} strokeWidth={2.4} aria-hidden="true" />}
                      <span>{item}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && (
            <p className="am-key-error" role="alert">
              <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <div className="v13-ai-actions">
            <button type="submit" className="ya-btn v13-settings-primary">
              {savedNotice && <Check size={16} strokeWidth={2.2} aria-hidden="true" />}
              <span>{savedNotice ? '已保存' : '保存'}</span>
            </button>
            <button
              type="button"
              className="ya-btn v13-settings-secondary"
              disabled={!hasAnyInput && !configured}
              onClick={handleClear}
            >
              清空
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

export function SettingsModal({
  mapConfig,
  placeCount,
  initialPage = 'root',
  initialOpenLegalDoc = null,
  onRestored,
  onOpenLibrary,
  onGeoJsonImported,
  onResetDemo,
  onOpenKeyGuide,
  onReplayOnboarding,
  onOpenFeedback,
  onCheckUpdate,
  checkingUpdate = false,
  hasAvailableUpdate = false,
  onNotify,
  onGlassOverlayActiveChange,
  onLogout,
  onClose,
}: SettingsModalProps) {
  const runtimeMode = getStorageRuntimeMode();
  const localFirst = isLocalFirstMode();
  const nativeApp = isNativeApp();
  const showHapticsToggle = glassHaptics.isSupported();
  const showAppIconSwitcher = supportsAppIconSwitch();
  const { prefs, updatePreferences } = useAppPreferences();
  const reduceMotion = useReducedMotion();
  const isMobileViewport = useIsMobileViewport();
  const [navState, setNavState] = useState<{ stack: SettingsPage[]; direction: 1 | -1 }>(() => ({
    stack:
      initialPage === 'root'
        ? ['root']
        : initialPage === 'ai'
          ? ['root', 'advanced', 'ai']
          : ['root', initialPage],
    direction: 1,
  }));
  const pageStack = navState.stack;
  const navDirection = navState.direction;
  const page = pageStack[pageStack.length - 1] ?? 'root';
  const pushPage = useCallback((next: SettingsPage) => {
    glassHaptics.selection();
    setNavState((prev) =>
      prev.stack[prev.stack.length - 1] === next
        ? prev
        : { stack: [...prev.stack, next], direction: 1 },
    );
  }, []);
  const goBack = useCallback(() => {
    glassHaptics.selection();
    setNavState((prev) =>
      prev.stack.length > 1
        ? { stack: prev.stack.slice(0, -1), direction: -1 }
        : { stack: ['root'], direction: -1 },
    );
  }, []);
  const parentPage = pageStack.length > 1 ? pageStack[pageStack.length - 2] : null;
  const [isScrolled, setIsScrolled] = useState(false);
  const [aiConfigured, setAiConfigured] = useState(() => hasLocalAiConfig());
  const [navMenuOverlayActive, setNavMenuOverlayActive] = useState(false);
  const titleId = useId();
  const [appIcon, setAppIcon] = useState<AppIconId>(() => loadStoredAppIcon());
  const [switchingIcon, setSwitchingIcon] = useState(false);
  const hapticsEnabled = useGlassHapticsEnabled();
  const hapticsTitleId = useId();
  const navAppLabelId = useId();
  const hapticsSwitchRef = useRef<LiquidGlassSwitchHandle | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dismiss = useDismissibleSheet({
    enabled: isMobileViewport,
    onClose,
    scrollRef,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const geoJsonInputRef = useRef<HTMLInputElement | null>(null);
  const kmlGpxInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [geoJsonFeedback, setGeoJsonFeedback] = useState<{ message: string; error: boolean } | null>(null);

  // KML / GPX import & export state (NEED-06)
  const [importingKmlGpx, setImportingKmlGpx] = useState(false);
  const [exportingGeoFormat, setExportingGeoFormat] = useState<'kml' | 'gpx' | null>(null);
  const [includeCentroids, setIncludeCentroids] = useState(false);
  const [kmlGpxFeedback, setKmlGpxFeedback] = useState<{ message: string; error: boolean } | null>(null);

  // Persistent storage & gentle 14-day backup reminder state (NEW-08)
  const [storageStatus, setStorageStatus] = useState<PersistentStorageStatus | null>(null);
  const [requestingPersist, setRequestingPersist] = useState(false);
  const [libraryPlaceCount, setLibraryPlaceCount] = useState<number>(
    typeof placeCount === 'number' ? placeCount : 0,
  );
  const [backupReminder, setBackupReminder] = useState<BackupReminderState | null>(() =>
    localFirst && typeof placeCount === 'number' ? evaluateBackupReminder({ placeCount }) : null,
  );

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

  const refreshStorageAndReminder = useCallback(
    async (options: { requestPersist?: boolean; explicitCount?: number } = {}) => {
      if (!localFirst) return;
      const status = options.requestPersist
        ? await ensurePersistentStorage()
        : await readPersistentStorageStatus();
      setStorageStatus(status);

      let count =
        typeof options.explicitCount === 'number'
          ? options.explicitCount
          : typeof placeCount === 'number'
            ? placeCount
            : null;
      if (count === null) {
        try {
          const list = await api.listPlaces({});
          count = list.items.length;
        } catch {
          count = 0;
        }
      }
      setLibraryPlaceCount(count);
      setBackupReminder(evaluateBackupReminder({ placeCount: count }));
    },
    [localFirst, placeCount],
  );

  useEffect(() => {
    if (!localFirst) return;
    let alive = true;
    void (async () => {
      const status = await ensurePersistentStorage();
      if (!alive) return;
      setStorageStatus(status);

      let count = typeof placeCount === 'number' ? placeCount : null;
      if (count === null) {
        try {
          const list = await api.listPlaces({});
          count = list.items.length;
        } catch {
          count = 0;
        }
      }
      if (!alive) return;
      setLibraryPlaceCount(count);
      setBackupReminder(evaluateBackupReminder({ placeCount: count }));
    })();
    return () => {
      alive = false;
    };
  }, [localFirst, placeCount]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    setIsScrolled(false);
  }, [page]);

  const hasGlassOverlay = page === 'root' && navMenuOverlayActive;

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

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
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
      await refreshStorageAndReminder({ explicitCount: result.places });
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

  const handleKmlGpxExport = async (format: 'kml' | 'gpx') => {
    if (exportingGeoFormat || importingKmlGpx || restoring) return;
    setExportingGeoFormat(format);
    setKmlGpxFeedback(null);
    try {
      const { blob, fileName, count } = await buildPlacesGeoExportBlob(format);
      const label = format === 'kml' ? 'KML' : 'GPX';
      const msg = await shareOrDownloadBlob(blob, fileName, `导出 ${label} 地点文件`);
      if (msg) {
        glassHaptics.confirm();
        setKmlGpxFeedback({ message: `${msg}（共 ${count} 个地点，${label}）`, error: false });
      }
    } catch (err) {
      glassHaptics.reject();
      setKmlGpxFeedback({
        message: getFriendlyErrorMessage(err, `导出 ${format.toUpperCase()} 失败`),
        error: true,
      });
    } finally {
      setExportingGeoFormat(null);
    }
  };

  const handleKmlGpxImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setKmlGpxFeedback(null);
    setImportingKmlGpx(true);
    try {
      const summary = await importKmlOrGpxDocument(file, api.importGeoJson, {
        includeGeometryCentroids: includeCentroids,
      });
      if (summary.created > 0) {
        await onGeoJsonImported();
        await refreshStorageAndReminder();
      }
      glassHaptics.confirm();
      setKmlGpxFeedback({ message: summary.message, error: false });
    } catch (err) {
      glassHaptics.reject();
      setKmlGpxFeedback({
        message:
          err instanceof GeoParseError
            ? err.message
            : getFriendlyErrorMessage(err, 'KML / GPX 导入失败'),
        error: true,
      });
    } finally {
      setImportingKmlGpx(false);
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
        markBackupExportedNow();
        setBackupReminder(evaluateBackupReminder({ placeCount: libraryPlaceCount }));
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

  const handleRequestPersist = async () => {
    if (requestingPersist) return;
    setRequestingPersist(true);
    try {
      const next = await ensurePersistentStorage();
      setStorageStatus(next);
      if (next.granted) {
        glassHaptics.confirm();
        onNotify?.('已开启防清理保护', 'ok');
      } else {
        onNotify?.('目前仍使用系统默认设置，记得定期导出备份', 'info');
      }
    } finally {
      setRequestingPersist(false);
    }
  };

  const handleResetDemo = async () => {
    if (!onResetDemo || resettingDemo) return;
    setResettingDemo(true);
    try {
      await onResetDemo();
      glassHaptics.confirm();
      onNotify?.(
        runtimeMode === 'web_demo' ? '已重置为初始演示数据' : '已导入示例地点数据',
        'ok',
      );
      await refreshStorageAndReminder();
    } catch (err) {
      glassHaptics.reject();
      onNotify?.(getFriendlyErrorMessage(err, '操作失败'), 'error');
    } finally {
      setResettingDemo(false);
    }
  };

  const handleGeoJsonImport = async (e: ChangeEvent<HTMLInputElement>) => {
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
      await refreshStorageAndReminder();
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
  const showBackupReminder = Boolean(localFirst && backupReminder?.shouldRemind);
  const reminderCopy = backupReminder?.shouldRemind
    ? formatBackupReminderCopy(backupReminder)
    : null;

  const isSubpage = page !== 'root';
  const navVariants = {
    enter: (direction: 1 | -1) =>
      reduceMotion
        ? { opacity: 0, x: 0 }
        : { x: direction > 0 ? '24%' : '-14%', opacity: 0 },
    center: { x: 0, opacity: 1 },
    exit: (direction: 1 | -1) =>
      reduceMotion
        ? { opacity: 0, x: 0 }
        : { x: direction > 0 ? '-12%' : '26%', opacity: 0 },
  };
  const navTransition = reduceMotion
    ? { duration: 0.01 }
    : {
        x: { type: 'spring' as const, stiffness: 420, damping: 36, mass: 0.9 },
        opacity: { duration: 0.16 },
      };

  return (
    <motion.div
      className="modal-scrim center v14-dismissible-scrim"
      style={dismiss.scrimStyle}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
      onClick={onClose}
    >
      <motion.div
        className="settings-modal ya-surface v14-apple-sheet"
        data-settings-page={page}
        style={dismiss.sheetStyle}
        transformTemplate={isMobileViewport ? dismiss.sheetTransformTemplate : undefined}
        initial={
          reduceMotion
            ? { opacity: 0 }
            : isMobileViewport
              ? { y: 64, opacity: 0 }
              : { scale: 0.96, opacity: 0 }
        }
        animate={isMobileViewport ? { y: 0, opacity: 1 } : { scale: 1, opacity: 1 }}
        exit={
          reduceMotion
            ? { opacity: 0 }
            : isMobileViewport
              ? { y: 56, opacity: 0 }
              : { scale: 0.96, opacity: 0 }
        }
        transition={GLASS_SPRING}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <button
          className="v14-sheet-grabber v14-sheet-grabber-mobile-only"
          aria-label="收起设置"
          {...dismiss.grabberProps}
        >
          <span className="am-grabber-bar" aria-hidden="true" />
        </button>

        <div
          className="settings-head v14-settings-nav-head v14-sheet-drag-header"
          data-scrolled={isScrolled ? 'true' : 'false'}
          data-subpage={isSubpage ? 'true' : 'false'}
          {...dismiss.headerProps}
        >
          <div className="v14-settings-head-left">
            {isSubpage && (
              <button
                type="button"
                className="am-circle-close settings-back-btn"
                onClick={goBack}
                aria-label={parentPage ? `返回${PAGE_TITLES[parentPage]}` : '返回设置主页'}
              >
                <ChevronLeft size={19} strokeWidth={2.2} />
              </button>
            )}
          </div>
          <div className="v14-settings-head-center">
            <h2 id={titleId} className="settings-title v14-settings-inline-title">
              {PAGE_TITLES[page]}
            </h2>
          </div>
          <div className="v14-settings-head-right">
            <button type="button" className="am-circle-close" onClick={onClose} aria-label="关闭设置">
              <X size={18} strokeWidth={2.2} />
            </button>
          </div>
          {!isSubpage && (
            <div className="v14-settings-large-title-slot" aria-hidden="true">
              <span className="v14-settings-large-title">{PAGE_TITLES.root}</span>
            </div>
          )}
        </div>

        <div
          ref={scrollRef}
          className="settings-scroll"
          onScroll={(event) => {
            const nextScrolled = event.currentTarget.scrollTop > 22;
            setIsScrolled((prev) => (prev === nextScrolled ? prev : nextScrolled));
          }}
        >
          <div className="v14-nav-stage">
            <AnimatePresence mode="popLayout" initial={false} custom={navDirection}>
              <motion.div
                key={page}
                className="v14-nav-page"
                custom={navDirection}
                variants={navVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={navTransition}
              >
          {page === 'root' && (
            <>
              {/* 1. Appearance & Experience */}
              <section className="settings-block">
                <div className="settings-block-title">外观与体验</div>
                <div className="am-card settings-group-card">
                  <div className="settings-ios-row">
                    <SettingsRowIcon tone="indigo">
                      <SunMoon size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">外观</div>
                    </div>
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

                  <div className="settings-ios-divider" />

                  <div className="settings-ios-row">
                    <SettingsRowIcon tone="blue">
                      <Droplets size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title" id="settings-glass-label">
                        液态玻璃
                      </div>
                    </div>
                    <LiquidGlassSwitch
                      checked={prefs.glassEnabled}
                      onChange={(next) => updatePreferences({ glassEnabled: next })}
                      size="mobile"
                      svgRefraction={false}
                      ariaLabelledBy="settings-glass-label"
                    />
                  </div>

                  {showHapticsToggle && (
                    <>
                      <div className="settings-ios-divider" />
                      <div
                        className="settings-ios-row settings-ios-action"
                        onPointerDown={(e) => {
                          if (e.button === 0) hapticsSwitchRef.current?.previewPress();
                        }}
                        onPointerCancel={() => hapticsSwitchRef.current?.previewRelease()}
                        onPointerLeave={() => hapticsSwitchRef.current?.previewRelease()}
                        onClick={() => hapticsSwitchRef.current?.triggerToggle()}
                      >
                        <SettingsRowIcon tone="orange">
                          <Vibrate size={16} strokeWidth={1.9} />
                        </SettingsRowIcon>
                        <div className="settings-ios-main">
                          <div id={hapticsTitleId} className="settings-ios-title">触感反馈</div>
                        </div>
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
                    </>
                  )}

                  {showAppIconSwitcher && (
                    <>
                      <div className="settings-ios-divider" />
                      <div className="settings-ios-row settings-icon-row">
                        <SettingsRowIcon tone="indigo">
                          <Palette size={16} strokeWidth={1.9} />
                        </SettingsRowIcon>
                        <div className="settings-ios-main">
                          <div className="settings-ios-title" id="settings-app-icon-label">
                            应用图标
                          </div>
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
                                    width={48}
                                    height={48}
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
                    </>
                  )}
                </div>
              </section>

              {/* 2. Map & Travel */}
              <section className="settings-block">
                <div className="settings-block-title">地图与出行</div>
                <div className="am-card settings-group-card">
                  <div className="settings-ios-row">
                    <SettingsRowIcon tone="green">
                      <Route size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">默认出行方式</div>
                    </div>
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

                  <div className="settings-ios-divider" />

                  <div className="settings-ios-row v12-settings-nav-app">
                    <SettingsRowIcon tone="blue">
                      <Navigation size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title" id={navAppLabelId}>默认导航应用</div>
                      {unavailableNavApps && (
                        <div className="settings-ios-sub">{unavailableNavApps}跳转暂不可用</div>
                      )}
                    </div>
                    <NavAppDropdown
                      value={selectedNavApp}
                      options={navAppOptions}
                      labelId={navAppLabelId}
                      onChange={(next) => updatePreferences({ navApp: next })}
                      onOverlayActiveChange={setNavMenuOverlayActive}
                    />
                  </div>

                  <div className="settings-ios-divider" />

                  <div className="settings-ios-row">
                    <SettingsRowIcon tone="green">
                      <LocateFixed size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title" id="settings-autolocate-label">
                        启动自动定位
                      </div>
                    </div>
                    <LiquidGlassSwitch
                      checked={prefs.autoLocateOnStart}
                      onChange={(next) => updatePreferences({ autoLocateOnStart: next })}
                      size="mobile"
                      svgRefraction={false}
                      ariaLabelledBy="settings-autolocate-label"
                    />
                  </div>

                  {onOpenLibrary && (
                    <>
                      <div className="settings-ios-divider" />
                      <button
                        type="button"
                        className="settings-ios-row settings-ios-action"
                        onClick={() => onOpenLibrary('collections')}
                      >
                        <SettingsRowIcon tone="orange">
                          <FolderOpen size={16} strokeWidth={1.9} />
                        </SettingsRowIcon>
                        <div className="settings-ios-main">
                          <div className="settings-ios-title">合集与常用出发点</div>
                        </div>
                        <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                      </button>
                    </>
                  )}

                  <div className="settings-ios-divider" />

                  <button
                    type="button"
                    className="settings-ios-row settings-ios-action"
                    onClick={() => pushPage('map')}
                  >
                    <SettingsRowIcon tone="blue">
                      <MapIcon size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">地图服务与高德 Key</div>
                    </div>
                    <span className="settings-ios-val">{mapEngineShort}</span>
                    <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                  </button>
                </div>
              </section>

              {/* 3. Data & Advanced */}
              <section className="settings-block">
                <div className="settings-block-title">数据与高级</div>
                <div className="am-card settings-group-card">
                  <button
                    type="button"
                    className="settings-ios-row settings-ios-action"
                    onClick={() => pushPage('data')}
                  >
                    <SettingsRowIcon tone="teal">
                      <Database size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">数据与备份</div>
                    </div>
                    {showBackupReminder && (
                      <span className="v13-reminder-pill">建议备份</span>
                    )}
                    <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                  </button>

                  <div className="settings-ios-divider" />

                  <button
                    type="button"
                    className="settings-ios-row settings-ios-action"
                    onClick={() => pushPage('advanced')}
                  >
                    <SettingsRowIcon tone="slate">
                      <SlidersHorizontal size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">高级</div>
                    </div>
                    <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                  </button>
                </div>
              </section>

              {/* 4. Support & About */}
              <section className="settings-block">
                <div className="settings-block-title">{localFirst ? '支持与关于' : '支持、关于与账号'}</div>
                <div className="am-card settings-group-card">
                  <button
                    type="button"
                    className="settings-ios-row settings-ios-action"
                    onClick={() => {
                      onClose();
                      onReplayOnboarding();
                    }}
                  >
                    <SettingsRowIcon tone="teal">
                      <BookOpen size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">重看使用指引</div>
                    </div>
                    <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                  </button>

                  <div className="settings-ios-divider" />

                  <button
                    type="button"
                    className="settings-ios-row settings-ios-action"
                    onClick={() => pushPage('recommend')}
                  >
                    <SettingsRowIcon tone="blue">
                      <QrCode size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">推荐 CocoDot</div>
                    </div>
                    <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                  </button>

                  {onOpenFeedback && (
                    <>
                      <div className="settings-ios-divider" />
                      <button
                        type="button"
                        className="settings-ios-row settings-ios-action"
                        onClick={() => {
                          onClose();
                          onOpenFeedback();
                        }}
                      >
                        <SettingsRowIcon tone="orange">
                          <MessageSquareWarning size={16} strokeWidth={1.9} />
                        </SettingsRowIcon>
                        <div className="settings-ios-main">
                          <div className="settings-ios-title">报告问题</div>
                        </div>
                        <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                      </button>
                    </>
                  )}

                  <div className="settings-ios-divider" />

                  <button
                    type="button"
                    className="settings-ios-row settings-ios-action"
                    onClick={() => pushPage('about')}
                  >
                    <SettingsRowIcon tone="slate">
                      <Info size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">关于与开源许可</div>
                    </div>
                    {hasAvailableUpdate && (
                      <span className="settings-update-dot" aria-label="有新版本可用" />
                    )}
                    <span className="settings-ios-val ya-mono">v{APP_VERSION}</span>
                    <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                  </button>

                  {!localFirst && (
                    <>
                      <div className="settings-ios-divider" />
                      <button
                        type="button"
                        className="settings-ios-row settings-ios-action danger"
                        onClick={() => void onLogout()}
                      >
                        <SettingsRowIcon tone="red">
                          <LogOut size={16} strokeWidth={1.9} />
                        </SettingsRowIcon>
                        <div className="settings-ios-main">
                          <div className="settings-ios-title">退出登录</div>
                        </div>
                      </button>
                    </>
                  )}
                </div>
              </section>
            </>
          )}

          {page === 'advanced' && (
            <>
              <section className="settings-block">
                <div className="settings-block-title">坐标与工具</div>
                <div className="am-card settings-group-card">
                  <div className="settings-ios-row settings-ios-row-wrap">
                    <SettingsRowIcon tone="indigo">
                      <Compass size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">坐标格式</div>
                      <div className="settings-ios-sub">国内地图默认用 GCJ-02，一般无需修改</div>
                    </div>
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

                  <div className="settings-ios-divider" />

                  <button
                    type="button"
                    className="settings-ios-row settings-ios-action"
                    onClick={() => pushPage('ai')}
                  >
                    <SettingsRowIcon tone="purple">
                      <Sparkles size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">AI 助手接口</div>
                      <div className="settings-ios-sub">配置个人 OpenAI 兼容模型（可选）</div>
                    </div>
                    <span className="settings-ios-val">{aiConfigured ? '已配置' : '未配置'}</span>
                    <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                  </button>

                  <div className="settings-ios-divider" />

                  <div className="settings-ios-row">
                    <SettingsRowIcon tone="blue">
                      <RefreshCw size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title" id="settings-autoupdate-label">
                        启动时自动检查更新
                      </div>
                      <div className="settings-ios-sub">打开应用时静默检查新版本</div>
                    </div>
                    <LiquidGlassSwitch
                      checked={prefs.autoCheckUpdates}
                      onChange={(next) => updatePreferences({ autoCheckUpdates: next })}
                      size="mobile"
                      svgRefraction={false}
                      ariaLabelledBy="settings-autoupdate-label"
                    />
                  </div>
                </div>
              </section>

              {localFirst && (
                <section className="settings-block">
                  <div className="settings-block-title">本机存储与维护</div>
                  <div className="am-card settings-group-card">
                    <div className="settings-ios-row">
                      <SettingsRowIcon tone="green">
                        <ShieldCheck size={16} strokeWidth={1.9} />
                      </SettingsRowIcon>
                      <div className="settings-ios-main">
                        <div className="settings-ios-title">防清理保护</div>
                        <div className="settings-ios-sub">
                          {!storageStatus
                            ? '正在检查…'
                            : storageStatus.persisted
                              ? '已开启，系统不会轻易回收本机资料'
                              : '系统默认（建议定期导出备份）'}
                        </div>
                      </div>
                      {storageStatus?.supported && !storageStatus.persisted && (
                        <button
                          type="button"
                          className="ya-btn v13-settings-secondary settings-ios-mini-btn"
                          disabled={requestingPersist}
                          onClick={() => void handleRequestPersist()}
                        >
                          {requestingPersist ? '申请中…' : '开启保护'}
                        </button>
                      )}
                    </div>

                    {storageStatus?.usageBytes != null && (
                      <>
                        <div className="settings-ios-divider" />
                        <div className="settings-ios-row">
                          <SettingsRowIcon tone="slate">
                            <HardDrive size={16} strokeWidth={1.9} />
                          </SettingsRowIcon>
                          <div className="settings-ios-main">
                            <div className="settings-ios-title">本机占用</div>
                          </div>
                          <span className="settings-ios-val ya-mono">
                            {formatStorageUsage(storageStatus.usageBytes)}
                          </span>
                        </div>
                      </>
                    )}

                    <div className="settings-ios-divider" />

                    <div className="settings-ios-row">
                      <SettingsRowIcon tone="teal">
                        <Archive size={16} strokeWidth={1.9} />
                      </SettingsRowIcon>
                      <div className="settings-ios-main">
                        <div className="settings-ios-title">上次备份</div>
                      </div>
                      <span className="settings-ios-val">
                        {formatLastBackup(backupReminder?.daysSinceExport ?? null)}
                      </span>
                    </div>

                    {onResetDemo && (
                      <>
                        <div className="settings-ios-divider" />
                        <button
                          type="button"
                          className="settings-ios-row settings-ios-action"
                          disabled={resettingDemo || restoring}
                          onClick={() => void handleResetDemo()}
                        >
                          <SettingsRowIcon tone="orange">
                            <RotateCcw size={16} strokeWidth={1.9} />
                          </SettingsRowIcon>
                          <div className="settings-ios-main">
                            <div className="settings-ios-title">
                              {resettingDemo
                                ? '处理中…'
                                : runtimeMode === 'web_demo' ? '重置演示数据' : '导入示例地点'}
                            </div>
                          </div>
                          <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </section>
              )}
            </>
          )}

          {page === 'about' && (
            <SettingsAbout
              appIcon={appIcon}
              initialOpenLegalDoc={initialOpenLegalDoc}
              checkingUpdate={checkingUpdate}
              hasAvailableUpdate={hasAvailableUpdate}
              onCheckUpdate={onCheckUpdate}
              onNotify={onNotify}
            />
          )}

          {page === 'ai' && (
            <SettingsAiSection
              onNotify={onNotify}
              onConfiguredChange={setAiConfigured}
            />
          )}

          {page === 'recommend' && <SettingsRecommend appIcon={appIcon} onNotify={onNotify} />}

          {page === 'data' && (
            <>
              <section className="settings-block v13-data-block">
                <h3 className="settings-block-title">完整备份与恢复</h3>
                <div className="am-card settings-group-card">
                  {showBackupReminder && reminderCopy && (
                    <>
                      <div className="settings-ios-block v13-backup-reminder" role="status">
                        <Archive size={17} strokeWidth={1.85} aria-hidden="true" />
                        <div>
                          <strong>{reminderCopy.title}</strong>
                          <p>{reminderCopy.body}</p>
                        </div>
                      </div>
                      <div className="settings-ios-divider full-inset" />
                    </>
                  )}
                  <div className="settings-ios-block v13-data-group">
                    <p className="v13-data-note">
                      把你收藏的所有地点、照片、合集和路线打成一个压缩包（ZIP），换手机或重装前存一份就放心了。
                    </p>
                    <button
                      type="button"
                      className="ya-btn v13-settings-primary"
                      disabled={exportingZip || restoring}
                      onClick={() => void handleZipExport()}
                    >
                      {exportingZip ? <span className="ya-breathe" /> : <Download size={16} aria-hidden="true" />}
                      <span>{exportingZip ? '打包中…' : '导出完整备份'}</span>
                    </button>
                  </div>
                  <div className="settings-ios-divider full-inset" />
                  <button
                    type="button"
                    className="settings-ios-row settings-ios-action"
                    disabled={validating || restoring}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <SettingsRowIcon tone="blue">
                      <RotateCcw size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">{validating ? '正在检查备份…' : '从备份恢复'}</div>
                    </div>
                    <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".zip,application/zip"
                    aria-label="选择备份文件"
                    hidden
                    onChange={handleFileChange}
                  />
                  {backupError && (
                    <>
                      <div className="settings-ios-divider full-inset" />
                      <div className="settings-ios-block backup-feedback error" role="alert">
                        <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
                        <span>{backupError}</span>
                      </div>
                    </>
                  )}
                  {restoreSuccess && (
                    <>
                      <div className="settings-ios-divider full-inset" />
                      <div className="settings-ios-block backup-feedback ok" role="status">
                        <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
                        <span>{restoreSuccess}</span>
                      </div>
                    </>
                  )}
                  {validation && selectedFile && (
                    <>
                      <div className="settings-ios-divider full-inset" />
                      <div className="settings-ios-block v13-data-group v13-backup-preview">
                        <strong className="settings-ios-title">备份文件已通过检查</strong>
                        <p className="v13-data-note">{selectedFile.name} · {formatTimestamp(validation.createdAt)}</p>
                        <div className="backup-stats">
                          <span>地点 {validation.places}</span>
                          <span>照片 {validation.images}</span>
                          <span>待规划 {validation.basketItems}</span>
                          <span>路线 {validation.savedRoutes}</span>
                          <span>合集 {validation.collections}</span>
                          <span>常用出发点 {validation.departurePoints}</span>
                        </div>
                        <div className="v13-data-switch-row">
                          <span id="settings-confirm-overwrite-label" className="v13-data-switch-label">
                            我确认用这份备份替换当前资料库
                          </span>
                          <LiquidGlassSwitch
                            checked={confirmOverwrite}
                            onChange={(next) => setConfirmOverwrite(next)}
                            size="mobile"
                            svgRefraction={false}
                            ariaLabelledBy="settings-confirm-overwrite-label"
                          />
                        </div>
                        <div className="backup-preview-actions">
                          <button
                            type="button"
                            className="ya-btn ya-btn-ghost ya-btn-sm"
                            disabled={restoring}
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
                            disabled={!confirmOverwrite || restoring || importing || importingKmlGpx}
                            onClick={() => void handleRestore()}
                          >
                            {restoring ? '恢复中…' : '确认覆盖恢复'}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </section>

              <section className="settings-block v13-data-block">
                <h3 className="settings-block-title">从其他地图导入或导出</h3>
                <div className="am-card settings-group-card">
                  <div className="settings-ios-block v13-data-group">
                    <div>
                      <h4 className="settings-ios-title">奥维 / 两步路 / Google 地图（KML / GPX）</h4>
                      <p className="settings-ios-sub">把其他地图 App 里存过的标点一键迁进来，或导出带走。</p>
                    </div>
                    <div className="v13-data-actions">
                      <button
                        type="button"
                        className="ya-btn v13-settings-secondary"
                        disabled={importingKmlGpx || Boolean(exportingGeoFormat) || restoring}
                        onClick={() => kmlGpxInputRef.current?.click()}
                      >
                        {importingKmlGpx ? '导入中…' : '导入点位'}
                      </button>
                      <button
                        type="button"
                        className="ya-btn v13-settings-secondary"
                        disabled={Boolean(exportingGeoFormat) || importingKmlGpx || restoring}
                        onClick={() => void handleKmlGpxExport('kml')}
                      >
                        {exportingGeoFormat === 'kml' ? '导出中…' : '导出 KML'}
                      </button>
                      <button
                        type="button"
                        className="ya-btn v13-settings-secondary"
                        disabled={Boolean(exportingGeoFormat) || importingKmlGpx || restoring}
                        onClick={() => void handleKmlGpxExport('gpx')}
                      >
                        {exportingGeoFormat === 'gpx' ? '导出中…' : '导出 GPX'}
                      </button>
                      <input
                        ref={kmlGpxInputRef}
                        type="file"
                        accept=".kml,.gpx,application/vnd.google-earth.kml+xml,application/gpx+xml,application/xml,text/xml"
                        aria-label="选择 KML 或 GPX 文件"
                        hidden
                        onChange={(event) => void handleKmlGpxImport(event)}
                      />
                    </div>
                    <div className="v13-data-switch-row">
                      <span id="settings-include-centroids-label" className="v13-data-switch-label">
                        同时把轨迹或区域的中心点记为地点
                      </span>
                      <LiquidGlassSwitch
                        checked={includeCentroids}
                        onChange={(next) => setIncludeCentroids(next)}
                        size="mobile"
                        svgRefraction={false}
                        ariaLabelledBy="settings-include-centroids-label"
                      />
                    </div>
                    {kmlGpxFeedback && (
                      <div role="status" className={`backup-feedback ${kmlGpxFeedback.error ? 'error' : 'ok'}`}>
                        {kmlGpxFeedback.message}
                      </div>
                    )}
                  </div>
                  <div className="settings-ios-divider full-inset" />
                  <div className="settings-ios-block v13-data-group">
                    <div>
                      <h4 className="settings-ios-title">通用地理文件（GeoJSON）</h4>
                      <p className="settings-ios-sub">适合网页端或地图工具交换数据。</p>
                    </div>
                    <div className="v13-data-actions">
                      <button
                        type="button"
                        className="ya-btn v13-settings-secondary"
                        disabled={importing || exporting || restoring}
                        onClick={() => geoJsonInputRef.current?.click()}
                      >
                        {importing ? '导入中…' : '导入'}
                      </button>
                      <button
                        type="button"
                        className="ya-btn v13-settings-secondary"
                        disabled={exporting || importing || restoring}
                        onClick={() => void handleGeoJsonExport()}
                      >
                        {exporting ? '导出中…' : '导出'}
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
                </div>
              </section>
            </>
          )}

          {page === 'map' && (
            <>
              <section className="settings-block">
                <div className="settings-block-title">服务状态</div>
                <div className="am-card settings-group-card">
                  <div className="settings-ios-row">
                    <SettingsRowIcon tone="teal">
                      <Database size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">数据存储</div>
                    </div>
                    <span className="status-flag settings-ios-val">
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

                  <div className="settings-ios-divider" />

                  <div className="settings-ios-row">
                    <SettingsRowIcon tone="blue">
                      <Globe size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">当前底图</div>
                    </div>
                    <span className="status-flag settings-ios-val">
                      <span className={`ya-dot ${mapConfig?.sdk ? 'success' : 'frost'}`} />
                      <span>{mapConfig?.sdk ? '高德地图' : '默认地图'}</span>
                    </span>
                  </div>

                  <div className="settings-ios-divider" />

                  <div className="settings-ios-row">
                    <SettingsRowIcon tone="green">
                      <Search size={16} strokeWidth={1.9} />
                    </SettingsRowIcon>
                    <div className="settings-ios-main">
                      <div className="settings-ios-title">搜地点与算路</div>
                    </div>
                    <span className="status-flag settings-ios-val">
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
                  <div className="settings-block-title">高德地图服务</div>
                  <div className="am-card settings-group-card">
                    <button
                      type="button"
                      className="settings-ios-row settings-ios-action"
                      onClick={() => {
                        onClose();
                        onOpenKeyGuide();
                      }}
                    >
                      <SettingsRowIcon tone="orange">
                        <KeyRound size={16} strokeWidth={1.9} />
                      </SettingsRowIcon>
                      <div className="settings-ios-main">
                        <div className="settings-ios-title">高德地图 Key</div>
                        <div className="settings-ios-sub">
                          {mapConfig?.sdk ? '已配置，点击修改或查看指引' : '接入后支持卫星影像、实时路况与精确算路'}
                        </div>
                      </div>
                      <span className="settings-ios-val">{mapConfig?.sdk ? '已接入' : '去接入'}</span>
                      <ChevronRight size={15} strokeWidth={1.9} className="settings-ios-chev" aria-hidden="true" />
                    </button>
                  </div>
                </section>
              )}
            </>
          )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
