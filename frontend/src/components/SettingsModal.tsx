import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FolderOpen,
  KeyRound,
  LogOut,
  Map as MapIcon,
  MessageSquareWarning,
  RotateCcw,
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
import type { BackupSummary, MapConfig, RouteMode } from '../api/types';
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
import { shareOrDownloadBlob } from '../utils/sharing';
import { LiquidGlassSegmented } from './glass/LiquidGlassSegmented';
import { LiquidGlassSwitch, type LiquidGlassSwitchHandle } from './glass/LiquidGlassSwitch';
import type { LibrarySection } from './LibraryPanel';

interface SettingsModalProps {
  mapConfig: MapConfig | null;
  onRestored: () => Promise<void>;
  onOpenLibrary?: (section: LibrarySection) => void;
  onGeoJsonImported: () => Promise<void>;
  onResetDemo?: () => Promise<void>;
  onOpenKeyGuide?: () => void;
  onOpenFeedback?: () => void;
  onNotify?: (text: string, tone?: 'ok' | 'info' | 'error') => void;
  onLogout: () => Promise<void>;
  onClose: () => void;
}

type SettingsPage = 'root' | 'data' | 'map';

export function SettingsModal({
  mapConfig,
  onRestored,
  onOpenLibrary,
  onGeoJsonImported,
  onResetDemo,
  onOpenKeyGuide,
  onOpenFeedback,
  onNotify,
  onLogout,
  onClose,
}: SettingsModalProps) {
  const runtimeMode = getStorageRuntimeMode();
  const localFirst = isLocalFirstMode();
  const { prefs, updatePreferences } = useAppPreferences();
  const [page, setPage] = useState<SettingsPage>('root');
  const [appIcon, setAppIcon] = useState<AppIconId>(() => loadStoredAppIcon());
  const [switchingIcon, setSwitchingIcon] = useState(false);
  const hapticsEnabled = useGlassHapticsEnabled();
  const hapticsTitleId = useId();
  const hapticsSwitchRef = useRef<LiquidGlassSwitchHandle | null>(null);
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

  const headerTitle =
    page === 'data' ? '数据与备份' : page === 'map' ? '地图与服务' : '设置';

  return (
    <div className="modal-scrim center" onClick={onClose}>
      <div className="settings-modal ya-surface" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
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
            <h2 className="settings-title">{headerTitle}</h2>
          </div>
          <button type="button" className="ya-icon-btn" onClick={onClose} aria-label="关闭设置">
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        <div className="settings-scroll">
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
                    <div id={hapticsTitleId} className="backup-row-title">
                      触感反馈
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

                  <div className="backup-divider" />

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

                  <div className="settings-pref-row">
                    <div className="backup-row-title">导航应用</div>
                    <LiquidGlassSegmented<NavAppPreference>
                      className="compact"
                      ariaLabel="默认外部导航"
                      svgRefraction={false}
                      value={prefs.navApp}
                      onChange={(next) => updatePreferences({ navApp: next })}
                      options={[
                        { value: 'amap', label: '高德' },
                        { value: 'baidu', label: '百度' },
                        { value: 'apple', label: '苹果' },
                      ]}
                    />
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
                </div>
              </section>

              {/* Support & Account */}
              {(onOpenFeedback || !localFirst) && (
                <section className="settings-block">
                  <div className="settings-block-title">{localFirst ? '支持' : '支持与账号'}</div>
                  <div className="backup-well ya-sunken settings-nav-list">
                    {onOpenFeedback && (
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
                    )}
                    {!localFirst && onOpenFeedback && <div className="settings-nav-divider" />}
                    {!localFirst && (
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
                    )}
                  </div>
                </section>
              )}
            </>
          )}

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
