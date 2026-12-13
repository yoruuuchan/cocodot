// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, FileText, Image as ImageIcon, Share2 } from 'lucide-react';
import {
  getActiveCardTheme,
  redactRouteShareData,
  renderRouteCardBlob,
  type RouteCardFormat,
  type RouteCardTheme,
} from '../../utils/routeCardCanvas';
import {
  buildRouteExportFileName,
  formatRouteExportText,
  type RouteExportData,
} from '../../utils/routeExport';
import {
  canNativeShareFiles,
  canNativeShareText,
  copyTextToClipboard,
  saveImageFile,
  shareImageFile,
  shareTextNative,
} from '../../utils/sharing';
import { glassHaptics } from '../../utils/glassHaptics';
import { LiquidGlassSegmented } from '../glass/LiquidGlassSegmented';
import { LiquidGlassSwitch } from '../glass/LiquidGlassSwitch';
import { ShareCardImageOptions, ShareCardSheet } from '../ShareCardSheet';
import '../../styles/v12-settings-share.css';

interface RouteExportSheetProps {
  isMobile: boolean;
  data: RouteExportData | null;
  loading?: boolean;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

type ExportTab = 'image' | 'text';

interface RenderRequest {
  data: RouteExportData;
  format: RouteCardFormat;
  theme: RouteCardTheme;
  hideExactCoordinates: boolean;
}

interface ImagePreview {
  request: RenderRequest;
  image: { blob: Blob; url: string } | null;
}

export function RouteExportSheet({ isMobile, data, loading, onNotify, onClose }: RouteExportSheetProps) {
  return (
    <ShareCardSheet
      open={data !== null || Boolean(loading)}
      isMobile={isMobile}
      title="导出路线"
      closeLabel="关闭导出窗口"
      className="am-route-share-sheet"
      onClose={onClose}
    >
      {data ? (
        <RouteExportContent data={data} onNotify={onNotify} />
      ) : (
        <div className="am-share-card-body">
          <div className="am-share-card-placeholder" role="status">
            <span className="ya-breathe" aria-hidden="true" />
            <span>正在读取路线…</span>
          </div>
        </div>
      )}
    </ShareCardSheet>
  );
}

function RouteExportContent({
  data,
  onNotify,
}: {
  data: RouteExportData;
  onNotify: RouteExportSheetProps['onNotify'];
}) {
  const [tab, setTab] = useState<ExportTab>('image');
  const [format, setFormat] = useState<RouteCardFormat>('png');
  const [cardTheme, setCardTheme] = useState<RouteCardTheme>(getActiveCardTheme);
  const [revealedRoute, setRevealedRoute] = useState<RouteExportData | null>(null);
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  const privacyId = useId();

  const hideExactCoordinates = revealedRoute !== data;
  const shareData = useMemo(
    () => hideExactCoordinates ? redactRouteShareData(data) : data,
    [data, hideExactCoordinates],
  );
  const formattedText = useMemo(() => formatRouteExportText(shareData), [shareData]);
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const fileShareSupported = useMemo(() => canNativeShareFiles(mimeType), [mimeType]);
  const textShareSupported = useMemo(canNativeShareText, []);
  const request = useMemo(
    () => ({ data, format, theme: cardTheme, hideExactCoordinates }),
    [data, format, cardTheme, hideExactCoordinates],
  );
  const currentPreview = preview?.request === request ? preview : null;
  const currentImage = currentPreview?.image;

  useEffect(() => {
    return () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    renderRouteCardBlob(request.data, request)
      .then(({ blob }) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview({ request, image: { blob, url } });
      })
      .catch(() => {
        if (!cancelled) setPreview({ request, image: null });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [request]);

  const handleCopyText = async () => {
    setBusyAction(true);
    try {
      const ok = await copyTextToClipboard(formattedText);
      if (!ok) {
        glassHaptics.reject();
        onNotify?.('无法写入剪贴板，可选中文字手动复制', 'error');
        return;
      }
      setCopied(true);
      glassHaptics.confirm();
      onNotify?.('已复制行程文字', 'ok');
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } finally {
      setBusyAction(false);
    }
  };

  const handleNativeShareText = async () => {
    setBusyAction(true);
    try {
      const message = await shareTextNative(
        shareData.title,
        formattedText,
        buildRouteExportFileName(shareData, 'txt'),
      );
      if (message) {
        glassHaptics.confirm();
        onNotify?.(message, 'ok');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveImage = async () => {
    if (!currentImage || busyAction) return;
    setBusyAction(true);
    try {
      const { message, tone } = await saveImageFile(currentImage.blob, buildRouteExportFileName(shareData, format));
      if (tone === 'ok') glassHaptics.confirm();
      onNotify?.(message, tone);
    } catch {
      glassHaptics.reject();
      onNotify?.('保存图片失败，请重试', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleShareImage = async () => {
    if (!currentImage || busyAction) return;
    setBusyAction(true);
    try {
      const fileName = buildRouteExportFileName(shareData, format);
      const message = await shareImageFile(currentImage.blob, fileName, shareData.title);
      if (message) {
        glassHaptics.confirm();
        onNotify?.(message, 'ok');
      }
    } catch {
      glassHaptics.reject();
      onNotify?.('图片分享失败，请改用保存图片', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <>
      <div className="am-route-share-tabs">
        <LiquidGlassSegmented<ExportTab>
          ariaLabel="导出格式"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'image',
              label: <><ImageIcon size={15} strokeWidth={2} /><span>行程图片</span></>,
            },
            {
              value: 'text',
              label: <><FileText size={15} strokeWidth={2} /><span>文字清单</span></>,
            },
          ]}
        />
      </div>

      <div className="v12-share-privacy v12-route-privacy">
        <div>
          <span id={privacyId}>隐藏精确坐标（发公域）</span>
          <p id={`${privacyId}-description`}>保留路线名与站点名</p>
        </div>
        <LiquidGlassSwitch
          checked={hideExactCoordinates}
          onChange={(hidden) => {
            setRevealedRoute(hidden ? null : data);
            setCopied(false);
          }}
          size="mobile"
          svgRefraction={false}
          disabled={busyAction}
          ariaLabelledBy={privacyId}
          ariaDescribedBy={`${privacyId}-description`}
        />
      </div>

      <div className="am-share-card-body" key={tab}>
        {tab === 'image' ? (
          <>
            <ShareCardImageOptions
              theme={cardTheme}
              format={format}
              onThemeChange={setCardTheme}
              onFormatChange={setFormat}
            />
            <div className="am-share-card-preview">
              {currentPreview && !currentImage ? (
                <p className="form-error-banner" role="alert">行程卡片生成失败，请重试</p>
              ) : currentImage ? (
                <img
                  className="am-share-card-image"
                  src={currentImage.url}
                  alt={`${shareData.title} 行程卡片预览`}
                />
              ) : (
                <div className="am-share-card-placeholder" role="status">
                  <span className="ya-breathe" aria-hidden="true" />
                  <span>正在生成行程卡片…</span>
                </div>
              )}
            </div>
          </>
        ) : (
          <pre className="am-route-share-text">{formattedText}</pre>
        )}
      </div>

      <div className="am-share-card-actions">
        {tab === 'image' ? (
          <>
            <button
              type="button"
              className={`am-share-card-button ${fileShareSupported ? 'secondary' : 'primary'}`}
              disabled={!currentImage || busyAction}
              onClick={() => void handleSaveImage()}
            >
              <Download size={16} strokeWidth={2.1} />
              <span>{fileShareSupported ? '保存图片' : `保存行程卡片 (${format.toUpperCase()})`}</span>
            </button>
            {fileShareSupported && (
              <button
                type="button"
                className="am-share-card-button primary"
                disabled={!currentImage || busyAction}
                onClick={() => void handleShareImage()}
              >
                <Share2 size={16} strokeWidth={2.1} />
                <span>分享图片</span>
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              className="am-share-card-button primary"
              disabled={busyAction}
              onClick={() => void handleCopyText()}
            >
              {copied ? <Check size={16} strokeWidth={2.2} /> : <Copy size={16} strokeWidth={2.1} />}
              <span>{copied ? '已复制' : '复制文字'}</span>
            </button>
            {textShareSupported && (
              <button
                type="button"
                className="am-share-card-button secondary"
                disabled={busyAction}
                onClick={() => void handleNativeShareText()}
              >
                <Share2 size={16} strokeWidth={2.1} />
                <span>系统分享</span>
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
