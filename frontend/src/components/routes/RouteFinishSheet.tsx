// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useMemo, useState } from 'react';
import { Download, Share2 } from 'lucide-react';
import {
  buildRouteFinishCardFileName,
  composeRouteFinishCardModel,
  getActiveCardTheme,
  renderRouteFinishCardBlob,
  type RouteCardFormat,
  type RouteCardTheme,
} from '../../utils/routeCardCanvas';
import type { RouteExportData } from '../../utils/routeExport';
import { canNativeShareFiles, saveImageFile, shareImageFile } from '../../utils/sharing';
import { glassHaptics } from '../../utils/glassHaptics';
import { LiquidGlassSwitch } from '../glass/LiquidGlassSwitch';
import { ShareCardImageOptions, ShareCardSheet } from '../ShareCardSheet';
import '../../styles/v12-settings-share.css';
import '../../styles/v13-cards-polish.css';

interface RouteFinishSheetProps {
  isMobile: boolean;
  open: boolean;
  /** Share-safe itinerary payload of the completed route. */
  data: RouteExportData | null;
  /** Completion timestamp printed on the card; defaults to now. */
  finishedAt?: Date;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

interface RenderRequest {
  data: RouteExportData;
  format: RouteCardFormat;
  theme: RouteCardTheme;
  hideExactCoordinates: boolean;
  finishedAt: Date;
}

interface ImagePreview {
  request: RenderRequest;
  image: { blob: Blob; url: string } | null;
}

/**
 * LOOP-03 completion memorial card. Reuses the route card canvas palette and the
 * native MediaStore save/share pipeline; precise coordinates stay hidden by default.
 */
export function RouteFinishSheet({
  isMobile,
  open,
  data,
  finishedAt,
  onNotify,
  onClose,
}: RouteFinishSheetProps) {
  // One stable completion timestamp, so parent re-renders never re-date the card.
  const completionDate = useMemo(() => finishedAt ?? new Date(), [finishedAt]);
  return (
    <ShareCardSheet
      open={open && data !== null}
      isMobile={isMobile}
      title="完赛纪念卡"
      closeLabel="关闭完赛纪念卡"
      className="am-route-finish-sheet"
      onClose={onClose}
    >
      {data && (
        <RouteFinishContent data={data} finishedAt={completionDate} onNotify={onNotify} />
      )}
    </ShareCardSheet>
  );
}

function RouteFinishContent({
  data,
  finishedAt,
  onNotify,
}: {
  data: RouteExportData;
  finishedAt: Date;
  onNotify?: RouteFinishSheetProps['onNotify'];
}) {
  const [format, setFormat] = useState<RouteCardFormat>('png');
  const [cardTheme, setCardTheme] = useState<RouteCardTheme>(getActiveCardTheme);
  const [revealed, setRevealed] = useState<RouteExportData | null>(null);
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const privacyId = useId();

  // Precise coordinates stay hidden until the switch is turned off (default on).
  const hideExactCoordinates = revealed !== data;
  const model = useMemo(
    () => composeRouteFinishCardModel(data, { hideExactCoordinates, finishedAt }),
    [data, hideExactCoordinates, finishedAt],
  );
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const fileShareSupported = useMemo(() => canNativeShareFiles(mimeType), [mimeType]);
  const request = useMemo<RenderRequest>(
    () => ({ data, format, theme: cardTheme, hideExactCoordinates, finishedAt }),
    [data, format, cardTheme, hideExactCoordinates, finishedAt],
  );
  const currentPreview = preview?.request === request ? preview : null;
  const currentImage = currentPreview?.image;

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    renderRouteFinishCardBlob(request.data, request)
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

  const fileName = buildRouteFinishCardFileName(data, format);

  const handleSave = async () => {
    if (!currentImage || busyAction) return;
    setBusyAction(true);
    try {
      const { message, tone } = await saveImageFile(currentImage.blob, fileName);
      if (tone === 'ok') glassHaptics.confirm();
      onNotify?.(message, tone);
    } catch {
      glassHaptics.reject();
      onNotify?.('保存图片失败，请重试', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleShare = async () => {
    if (!currentImage || busyAction) return;
    setBusyAction(true);
    try {
      const message = await shareImageFile(currentImage.blob, fileName, model.title);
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
      <div className="am-share-card-body">
        <p className="v13-finish-copy">
          全程 {model.stopCountLabel} 都已打卡。这张纪念卡只保留路线名、站点名与用时距离；
          经纬度和地图链接默认不写出。
        </p>
        <div className="v12-share-privacy">
          <div>
            <span id={privacyId}>隐藏精确坐标（发公域）</span>
            <p id={`${privacyId}-description`}>保留路线名与站点名</p>
          </div>
          <LiquidGlassSwitch
            checked={hideExactCoordinates}
            onChange={(hidden) => setRevealed(hidden ? null : data)}
            size="mobile"
            svgRefraction={false}
            disabled={busyAction}
            ariaLabelledBy={privacyId}
            ariaDescribedBy={`${privacyId}-description`}
          />
        </div>
        <ShareCardImageOptions
          theme={cardTheme}
          format={format}
          onThemeChange={setCardTheme}
          onFormatChange={setFormat}
        />
        <div className="am-share-card-preview is-portrait">
          {currentPreview && !currentImage ? (
            <p className="form-error-banner" role="alert">完赛纪念卡生成失败，请重试</p>
          ) : currentImage ? (
            <img
              className="am-share-card-image"
              src={currentImage.url}
              alt={`${model.title} 完赛纪念卡预览`}
            />
          ) : (
            <div className="am-share-card-placeholder" role="status">
              <span className="ya-breathe" aria-hidden="true" />
              <span>正在生成完赛纪念卡…</span>
            </div>
          )}
        </div>
      </div>

      <div className="am-share-card-actions">
        <button
          type="button"
          className={`am-share-card-button ${fileShareSupported ? 'secondary' : 'primary'}`}
          disabled={!currentImage || busyAction}
          onClick={() => void handleSave()}
        >
          <Download size={16} strokeWidth={2.1} />
          <span>{fileShareSupported ? '保存图片' : `保存纪念卡 (${format.toUpperCase()})`}</span>
        </button>
        {fileShareSupported && (
          <button
            type="button"
            className="am-share-card-button primary"
            disabled={!currentImage || busyAction}
            onClick={() => void handleShare()}
          >
            <Share2 size={16} strokeWidth={2.1} />
            <span>分享图片</span>
          </button>
        )}
      </div>
    </>
  );
}
