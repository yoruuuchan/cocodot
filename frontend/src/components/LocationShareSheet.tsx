import { useEffect, useId, useMemo, useState } from 'react';
import { Download, ExternalLink, Share2 } from 'lucide-react';
import {
  buildLocationCardFileName,
  getLocationCardTitle,
  renderLocationCardBlob,
  type LocationCardData,
} from '../utils/locationCardCanvas';
import {
  getActiveCardTheme,
  type RouteCardFormat,
  type RouteCardTheme,
} from '../utils/routeCardCanvas';
import { canNativeShareFiles, saveImageFile, shareImageFile } from '../utils/sharing';
import { glassHaptics } from '../utils/glassHaptics';
import { openExternalUrl } from '../utils/nativeBridge';
import { LiquidGlassSwitch } from './glass/LiquidGlassSwitch';
import { ShareCardImageOptions, ShareCardSheet } from './ShareCardSheet';
import '../styles/v12-settings-share.css';

interface LocationShareSheetProps {
  isMobile: boolean;
  data: LocationCardData | null;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

interface RenderRequest {
  data: LocationCardData;
  format: RouteCardFormat;
  theme: RouteCardTheme;
  hideExactCoordinates: boolean;
}

interface ImagePreview {
  request: RenderRequest;
  image: { blob: Blob; url: string } | null;
}

export function LocationShareSheet({
  isMobile,
  data,
  onNotify,
  onClose,
}: LocationShareSheetProps) {
  return (
    <ShareCardSheet
      open={data !== null}
      isMobile={isMobile}
      title="分享位置图片"
      closeLabel="关闭位置卡片预览"
      onClose={onClose}
    >
      {data && <LocationShareContent data={data} onNotify={onNotify} />}
    </ShareCardSheet>
  );
}

function LocationShareContent({ data, onNotify }: {
  data: LocationCardData;
  onNotify: LocationShareSheetProps['onNotify'];
}) {
  const [format, setFormat] = useState<RouteCardFormat>('png');
  const [cardTheme, setCardTheme] = useState<RouteCardTheme>(getActiveCardTheme);
  const [revealedLocation, setRevealedLocation] = useState<LocationCardData | null>(null);
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const privacyId = useId();

  const hideExactCoordinates = revealedLocation !== data;
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const fileShareSupported = useMemo(() => canNativeShareFiles(mimeType), [mimeType]);
  const request = useMemo(
    () => ({ data, format, theme: cardTheme, hideExactCoordinates }),
    [data, format, cardTheme, hideExactCoordinates],
  );
  const currentPreview = preview?.request === request ? preview : null;
  const currentImage = currentPreview?.image;
  const title = getLocationCardTitle(data, hideExactCoordinates);

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    renderLocationCardBlob(request.data, request)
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

  const handleSave = async () => {
    if (!currentImage || busyAction) return;
    setBusyAction(true);
    try {
      const fileName = buildLocationCardFileName(data, format, hideExactCoordinates);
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
      const fileName = buildLocationCardFileName(data, format, hideExactCoordinates);
      const msg = await shareImageFile(currentImage.blob, fileName, title);
      if (msg) {
        glassHaptics.confirm();
        onNotify?.(msg, 'ok');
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
        <ShareCardImageOptions
          theme={cardTheme}
          format={format}
          onThemeChange={setCardTheme}
          onFormatChange={setFormat}
        />
        <div className="v12-share-privacy">
          <div>
            <span id={privacyId}>隐藏精确坐标（发公域）</span>
            <p id={`${privacyId}-description`}>仅保留区县等区域信息</p>
          </div>
          <LiquidGlassSwitch
            checked={hideExactCoordinates}
            onChange={(hidden) => setRevealedLocation(hidden ? null : data)}
            size="mobile"
            svgRefraction={false}
            disabled={busyAction}
            ariaLabelledBy={privacyId}
            ariaDescribedBy={`${privacyId}-description`}
          />
        </div>
        {!hideExactCoordinates && (
          <button
            type="button"
            className="ya-btn ya-btn-secondary ya-btn-sm v12-share-open-map"
            onClick={() => {
              void openExternalUrl(data.amapUrl).catch(() => onNotify?.('无法打开高德地图', 'error'));
            }}
          >
            <ExternalLink size={14} strokeWidth={1.9} />
            <span>在高德地图打开</span>
          </button>
        )}
        <div className="am-share-card-preview">
          {currentPreview && !currentImage ? (
            <p className="form-error-banner" role="alert">位置卡片生成失败，请重试</p>
          ) : currentImage ? (
            <img src={currentImage.url} alt={`${title} 位置卡片预览`} className="am-share-card-image" />
          ) : (
            <div className="am-share-card-placeholder" role="status">
              <span className="ya-breathe" aria-hidden="true" />
              <span>正在生成高清位置卡片…</span>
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
          <span>{fileShareSupported ? '保存图片' : `保存位置卡片 (${format.toUpperCase()})`}</span>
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
