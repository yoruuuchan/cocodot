// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useMemo, useState } from 'react';
import { Download, ExternalLink, Share2 } from 'lucide-react';
import {
  buildLocationCardFileName,
  buildPlaceNameCardFileName,
  composePlaceNameCardModel,
  getLocationCardTitle,
  renderLocationCardBlob,
  renderPlaceNameCardBlob,
  type LocationCardData,
  type PlaceNameCardData,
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
import '../styles/v13-cards-polish.css';

interface LocationShareSheetProps {
  isMobile: boolean;
  /** Live-device location card payload. */
  data: LocationCardData | null;
  /**
   * Saved-place payload. When present the sheet renders the portrait single-place
   * name card instead of the live-location card.
   */
  place?: PlaceNameCardData | null;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

type CardPayload =
  | { kind: 'location'; data: LocationCardData }
  | { kind: 'place'; data: PlaceNameCardData };

interface RenderRequest {
  payload: CardPayload;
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
  place = null,
  onNotify,
  onClose,
}: LocationShareSheetProps) {
  // Memoised so the payload identity only changes when the open card really changes.
  const payload = useMemo<CardPayload | null>(
    () => (place ? { kind: 'place', data: place } : data ? { kind: 'location', data } : null),
    [place, data],
  );
  const isPlaceCard = payload?.kind === 'place';

  return (
    <ShareCardSheet
      open={payload !== null}
      isMobile={isMobile}
      title={isPlaceCard ? '分享地点名片卡' : '分享位置图片'}
      closeLabel={isPlaceCard ? '关闭地点名片卡预览' : '关闭位置卡片预览'}
      onClose={onClose}
    >
      {payload && <LocationShareContent payload={payload} onNotify={onNotify} />}
    </ShareCardSheet>
  );
}

function LocationShareContent({
  payload,
  onNotify,
}: {
  payload: CardPayload;
  onNotify?: LocationShareSheetProps['onNotify'];
}) {
  const [format, setFormat] = useState<RouteCardFormat>('png');
  const [cardTheme, setCardTheme] = useState<RouteCardTheme>(getActiveCardTheme);
  const [revealed, setRevealed] = useState<CardPayload | null>(null);
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const privacyId = useId();

  // Precise coordinates stay hidden until the switch is turned off (default on).
  const hideExactCoordinates = revealed !== payload;
  const isPlaceCard = payload.kind === 'place';
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const fileShareSupported = useMemo(() => canNativeShareFiles(mimeType), [mimeType]);
  const request = useMemo<RenderRequest>(
    () => ({ payload, format, theme: cardTheme, hideExactCoordinates }),
    [payload, format, cardTheme, hideExactCoordinates],
  );
  const currentPreview = preview?.request === request ? preview : null;
  const currentImage = currentPreview?.image;

  const title = isPlaceCard
    ? payload.data.name
    : getLocationCardTitle(payload.data, hideExactCoordinates);
  const placeModel = isPlaceCard
    ? composePlaceNameCardModel(payload.data, hideExactCoordinates)
    : null;
  const mapUrl = hideExactCoordinates ? null : payload.data.amapUrl;

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    const render = request.payload.kind === 'place'
      ? renderPlaceNameCardBlob(request.payload.data, request)
      : renderLocationCardBlob(request.payload.data, request);
    render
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

  const buildFileName = (): string =>
    request.payload.kind === 'place'
      ? buildPlaceNameCardFileName(request.payload.data, format)
      : buildLocationCardFileName(request.payload.data, format, hideExactCoordinates);

  const handleSave = async () => {
    if (!currentImage || busyAction) return;
    setBusyAction(true);
    try {
      const { message, tone } = await saveImageFile(currentImage.blob, buildFileName());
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
      const shareTitle = !isPlaceCard && hideExactCoordinates ? '我的当前位置' : title;
      const msg = await shareImageFile(currentImage.blob, buildFileName(), shareTitle);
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
            <span id={privacyId}>隐藏经纬度坐标</span>
            <p id={`${privacyId}-description`}>
              {isPlaceCard
                ? '只显示地点名、分类、区域和笔记'
                : '开启后保留位置名称、地址和记录时间，隐藏经纬度与定位精度。'}
            </p>
          </div>
          <LiquidGlassSwitch
            checked={hideExactCoordinates}
            onChange={(hidden) => setRevealed(hidden ? null : payload)}
            size="mobile"
            svgRefraction={false}
            disabled={busyAction}
            ariaLabelledBy={privacyId}
            ariaDescribedBy={`${privacyId}-description`}
          />
        </div>
        {!hideExactCoordinates && mapUrl && (
          <button
            type="button"
            className="ya-btn ya-btn-secondary ya-btn-sm v12-share-open-map"
            onClick={() => {
              void openExternalUrl(mapUrl).catch(() => onNotify?.('无法打开高德地图', 'error'));
            }}
          >
            <ExternalLink size={14} strokeWidth={1.9} />
            <span>在高德地图打开</span>
          </button>
        )}
        <div className={`am-share-card-preview${isPlaceCard ? ' is-portrait' : ''}`}>
          {currentPreview && !currentImage ? (
            <p className="form-error-banner" role="alert">
              {isPlaceCard ? '地点名片卡生成失败，请重试' : '位置卡片生成失败，请重试'}
            </p>
          ) : currentImage ? (
            <img
              src={currentImage.url}
              alt={`${title} ${isPlaceCard ? '地点名片卡' : '位置卡片'}预览`}
              className="am-share-card-image"
            />
          ) : (
            <div className="am-share-card-placeholder" role="status">
              <span className="ya-breathe" aria-hidden="true" />
              <span>{isPlaceCard ? '正在生成高清地点名片…' : '正在生成高清位置卡片…'}</span>
            </div>
          )}
        </div>
        {placeModel?.redacted && (
          <p className="v13-card-privacy-note">默认脱敏，不会写出经纬度或地图链接</p>
        )}
      </div>

      <div className="am-share-card-actions">
        <button
          type="button"
          className={`am-share-card-button ${fileShareSupported ? 'secondary' : 'primary'}`}
          disabled={!currentImage || busyAction}
          onClick={() => void handleSave()}
        >
          <Download size={16} strokeWidth={2.1} />
          <span>
            {fileShareSupported
              ? '保存图片'
              : `保存${isPlaceCard ? '名片卡' : '位置卡片'} (${format.toUpperCase()})`}
          </span>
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
