// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeftRight,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
  ImagePlus,
  KeyRound,
  Link2,
  ListChecks,
  MapPin,
  PenLine,
  RefreshCw,
  Search,
  X,
  Zap,
} from 'lucide-react';
import { api, getFriendlyErrorMessage } from '../../api/client';
import type {
  CoordinateInput,
  LinkParseResult,
  PlaceDetail,
  Poi,
  Wgs84,
} from '../../api/types';
import {
  buildPhotoExifNotice,
  inspectPhotoExif,
  LINK_OR_SHARE_TEXT_RE,
  NO_GPS_PHOTO_NOTICE,
  type NormalizedIncomingShare,
} from '../../hooks/useIncomingShare';
import { isNativeApp, resolveGatewayBaseUrl } from '../../local/amapKeys';
import {
  parseCoordinateText,
  type CoordinateInputSystem,
  type ParsedCoordinateFormat,
} from '../../local/coordInputParser';
import type { PhotoExif } from '../../local/exifParser';
import { localStore } from '../../local/localStore';
import { sanitizeExternalUrl } from '../../local/urlSafety';
import { formatCoordPair, wgs84ToGcj02Display } from '../../utils/format';
import { glassHaptics } from '../../utils/glassHaptics';
import { GLASS_SPRING } from '../../utils/glassOptics';
import { getPreciseLocation } from '../../utils/location';
import { readClipboardText } from '../../utils/nativeBridge';
import { useDismissibleSheet } from './useDismissibleSheet';
import '../../styles/v12-settings-share.css';
import '../../styles/v13-intake.css';
import '../../styles/v14-apple-sheets.css';

export interface MobileAddDraftPrefill {
  providerId?: string;
  name?: string;
  address?: string;
  province?: string;
  city?: string;
  district?: string;
  adcode?: string;
  category?: string;
  tags?: string[];
  note?: string;
  linkUrl?: string;
  linkTitle?: string;
  coordinate?: CoordinateInput;
  amapDisplay?: { lng: number; lat: number };
  triggerReverseGeocode?: boolean;
  initialFiles?: File[];
  capturedDate?: string;
  photoNotice?: string;
  sourceRawText?: string;
  highlightOnlineParse?: boolean;
}

interface MobileAddPlaceSheetProps {
  open: boolean;
  canSearchPoi: boolean;
  onClose: () => void;
  onProceedToForm: (prefill?: MobileAddDraftPrefill) => void;
  onSelectPoi: (poi: Poi) => void;
  onPickOnMap: () => void;
  onMarkMyLocation: () => Promise<void>;
  onOpenKeyGuide?: () => void;
  onOpenBatchGuideImport?: () => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
  incomingShare?: NormalizedIncomingShare | null;
  onConsumeIncomingShare?: () => void;
  onQuickSaved?: (place: PlaceDetail, options?: { imageSummary?: string }) => void;
  onNotify?: (text: string, tone?: 'ok' | 'info' | 'error') => void;
}

interface PhotoIntakePreview {
  file: File;
  previewUrl: string;
  exif: PhotoExif | null;
  notice: string;
}

interface QuickPinPhoto {
  file: File;
  previewUrl: string;
}

export interface QuickFieldPinInput {
  name?: string;
  coordinate: CoordinateInput;
  note?: string | null;
  photoFile?: File | null;
}

export interface QuickFieldPinResult {
  place: PlaceDetail;
  imageSummary?: string;
}

const MANUAL_PASTE_HINT = '可长按输入框粘贴';

const COORD_FORMAT_LABELS: Record<ParsedCoordinateFormat, string> = {
  dms: '度分秒',
  dm: '度分',
  degrees: '度数',
  decimal: '十进制度',
};

export function buildQuickPinDefaultName(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `户外速记 ${hh}:${mm}`;
}

export async function submitQuickFieldPin(
  input: QuickFieldPinInput,
  client: Pick<typeof api, 'createPlace' | 'uploadPlaceImage' | 'getPlace'> = api,
): Promise<QuickFieldPinResult> {
  const cleanName = input.name?.trim() || buildQuickPinDefaultName();
  const cleanNote = input.note?.trim() || null;

  const created = await client.createPlace({
    name: cleanName,
    coordinate: input.coordinate,
    note: cleanNote,
  });

  if (!input.photoFile) {
    return { place: created };
  }

  try {
    await client.uploadPlaceImage(created.id, input.photoFile);
    const refreshed = await client.getPlace(created.id);
    return {
      place: refreshed,
      imageSummary: `已速记「${refreshed.name}」并附带 1 张照片`,
    };
  } catch (err) {
    const reason = getFriendlyErrorMessage(err, '照片上传失败');
    return {
      place: created,
      imageSummary: `已速记「${created.name}」，但照片未上传（${reason}）`,
    };
  }
}

function formatPoiSubtitle(poi: Poi): string {
  const address = poi.address?.trim() || '';
  const areaParts: string[] = [];
  for (const raw of [poi.city, poi.district]) {
    const part = raw?.trim();
    if (!part) continue;
    if (areaParts.includes(part)) continue;
    if (address && address.includes(part)) continue;
    areaParts.push(part);
  }
  const parts = address ? [...areaParts, address] : areaParts;
  if (parts.length > 0) return parts.join(' · ');
  return poi.province?.trim() || '查看地图位置';
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

async function extractLocalDraft(text: string): Promise<MobileAddDraftPrefill> {
  const { link, fallbackNote } = await localStore.extractLink(text);
  const name = link?.title || text.match(/[「【《]([^」】》]{2,40})[」】》]/)?.[1]?.trim();
  const context = text.replace(/https?:\/\/[^\s"'<>）)】]+/gi, '').trim();
  return {
    name,
    linkUrl: link?.url,
    linkTitle: link?.title || undefined,
    note: (fallbackNote || (context !== name ? context : '')).slice(0, 300) || undefined,
  };
}

export function MobileAddPlaceSheet({
  open,
  canSearchPoi,
  onClose,
  onProceedToForm,
  onSelectPoi,
  onPickOnMap,
  onMarkMyLocation,
  onOpenKeyGuide,
  onOpenBatchGuideImport,
  registerBackHandler,
  incomingShare,
  onConsumeIncomingShare,
  onQuickSaved,
  onNotify,
}: MobileAddPlaceSheetProps) {
  const [view, setView] = useState<'main' | 'search' | 'quick'>('main');
  const [viewDir, setViewDir] = useState<1 | -1>(1);
  const sheetRef = useRef<HTMLElement | null>(null);
  const [inputText, setInputText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [localDraft, setLocalDraft] = useState<{ text: string; draft: MobileAddDraftPrefill } | null>(null);
  const [onlineDraft, setOnlineDraft] = useState<MobileAddDraftPrefill | null>(null);
  const [parseError, setParseError] = useState('');
  const [inlineHint, setInlineHint] = useState('');
  const [markingLocation, setMarkingLocation] = useState(false);
  const [shareHighlightOnline, setShareHighlightOnline] = useState(false);

  // Pure-local coordinate parser options
  const [coordSystem, setCoordSystem] = useState<CoordinateInputSystem>('WGS84');
  const [coordSwap, setCoordSwap] = useState(false);

  // Photo EXIF intake state
  const [photoIntake, setPhotoIntake] = useState<PhotoIntakePreview | null>(null);
  const [photoReading, setPhotoReading] = useState(false);
  const photoIntakeRef = useRef<PhotoIntakePreview | null>(null);
  photoIntakeRef.current = photoIntake;

  // Quick Field Pin (NEED-02) state
  const [quickName, setQuickName] = useState('');
  const [quickNote, setQuickNote] = useState('');
  const [quickCoord, setQuickCoord] = useState<Wgs84 | null>(null);
  const [quickAccuracy, setQuickAccuracy] = useState<number | null>(null);
  const [quickLocating, setQuickLocating] = useState(false);
  const [quickLocateError, setQuickLocateError] = useState('');
  const [quickCoordSource, setQuickCoordSource] = useState<'gps' | 'photo' | null>(null);
  const [quickPhoto, setQuickPhoto] = useState<QuickPinPhoto | null>(null);
  const [quickSaving, setQuickSaving] = useState(false);
  const [quickSaveError, setQuickSaveError] = useState('');
  const quickPhotoRef = useRef<QuickPinPhoto | null>(null);
  quickPhotoRef.current = quickPhoto;
  const quickLocateRevision = useRef(0);

  // POI search subview state
  const [poiQuery, setPoiQuery] = useState('');
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const [poiResults, setPoiResults] = useState<Poi[]>([]);
  const [poiPage, setPoiPage] = useState(1);
  const [poiHasMore, setPoiHasMore] = useState(false);
  const [poiLoading, setPoiLoading] = useState(false);
  const [poiLoadingMore, setPoiLoadingMore] = useState(false);
  const [poiError, setPoiError] = useState('');
  const [poiSearched, setPoiSearched] = useState(false);

  const reduceMotion = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const poiInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const quickPhotoInputRef = useRef<HTMLInputElement>(null);
  const onlineRequest = useRef<AbortController | null>(null);
  const poiRequest = useRef<AbortController | null>(null);
  const inputRevision = useRef(0);
  const lastConsumedShareId = useRef<string | null>(null);
  const onlineHintId = useId();

  const trimmed = inputText.trim();
  const looksLikeLinkOrShare = LINK_OR_SHARE_TEXT_RE.test(trimmed);
  const parsedCoord = useMemo(
    () => (trimmed ? parseCoordinateText(trimmed, { sourceSystem: coordSystem, swap: coordSwap }) : null),
    [trimmed, coordSystem, coordSwap],
  );
  const localPreview = localDraft?.text === trimmed ? localDraft.draft : null;
  const parsed = onlineDraft ?? (localPreview?.linkUrl || localPreview?.name ? localPreview : null);
  const canPaste = isNativeApp() ||
    (typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function');

  const clearPhotoIntake = useCallback(() => {
    setPhotoIntake((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }, []);

  const clearQuickPhoto = useCallback(() => {
    setQuickPhoto((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }, []);

  const cancelOnlineParse = useCallback(() => {
    onlineRequest.current?.abort();
    onlineRequest.current = null;
    setParsing(false);
  }, []);

  const resetPoiSearch = useCallback(() => {
    poiRequest.current?.abort();
    poiRequest.current = null;
    setPoiQuery('');
    setLastSearchedQuery('');
    setPoiResults([]);
    setPoiPage(1);
    setPoiHasMore(false);
    setPoiLoading(false);
    setPoiLoadingMore(false);
    setPoiError('');
    setPoiSearched(false);
  }, []);

  const resetQuickPin = useCallback(() => {
    quickLocateRevision.current += 1;
    setQuickName('');
    setQuickNote('');
    setQuickCoord(null);
    setQuickAccuracy(null);
    setQuickLocating(false);
    setQuickLocateError('');
    setQuickCoordSource(null);
    setQuickSaving(false);
    setQuickSaveError('');
    clearQuickPhoto();
  }, [clearQuickPhoto]);

  const updateInput = useCallback((text: string) => {
    inputRevision.current += 1;
    cancelOnlineParse();
    setInputText(text);
    setOnlineDraft(null);
    setParseError('');
    setInlineHint('');
    setCoordSystem('WGS84');
    setCoordSwap(false);
    if (!text.trim()) {
      setShareHighlightOnline(false);
    }
  }, [cancelOnlineParse]);

  const returnToMainView = useCallback(() => {
    poiRequest.current?.abort();
    poiRequest.current = null;
    quickLocateRevision.current += 1;
    setPoiLoading(false);
    setPoiLoadingMore(false);
    setQuickLocating(false);
    setViewDir(-1);
    setView('main');
  }, []);

  const locateQuickPin = useCallback(async () => {
    const rev = ++quickLocateRevision.current;
    setQuickLocating(true);
    setQuickLocateError('');
    try {
      const result = await getPreciseLocation();
      if (quickLocateRevision.current !== rev) return;
      setQuickCoord(result.coordinate);
      setQuickAccuracy(result.accuracy);
      setQuickCoordSource('gps');
      glassHaptics.snap();
    } catch (err) {
      if (quickLocateRevision.current !== rev) return;
      glassHaptics.reject();
      setQuickLocateError(
        getFriendlyErrorMessage(err, '获取当前位置失败，可重试或在地图上落针'),
      );
    } finally {
      if (quickLocateRevision.current === rev) {
        setQuickLocating(false);
      }
    }
  }, []);

  const openQuickPinView = useCallback(() => {
    glassHaptics.selection();
    setQuickSaveError('');
    setViewDir(1);
    setView('quick');
    void locateQuickPin();
  }, [locateQuickPin]);

  useEffect(() => {
    if (!open) {
      updateInput('');
      clearPhotoIntake();
      resetPoiSearch();
      resetQuickPin();
      setShareHighlightOnline(false);
      setView('main');
      lastConsumedShareId.current = null;
    }
    return () => {
      onlineRequest.current?.abort();
      poiRequest.current?.abort();
      inputRevision.current += 1;
      quickLocateRevision.current += 1;
    };
  }, [open, updateInput, clearPhotoIntake, resetPoiSearch, resetQuickPin]);

  useEffect(() => {
    return () => {
      if (photoIntakeRef.current) URL.revokeObjectURL(photoIntakeRef.current.previewUrl);
      if (quickPhotoRef.current) URL.revokeObjectURL(quickPhotoRef.current.previewUrl);
    };
  }, []);

  // Apply incoming Android ACTION_SEND share without ever triggering silent network fetch.
  useEffect(() => {
    if (!open || !incomingShare || lastConsumedShareId.current === incomingShare.id) return;
    lastConsumedShareId.current = incomingShare.id;
    setView('main');
    if (incomingShare.kind === 'text') {
      updateInput(incomingShare.rawText);
      setShareHighlightOnline(incomingShare.highlightOnlineParse);
    } else {
      clearPhotoIntake();
      setPhotoIntake({
        file: incomingShare.file,
        previewUrl: URL.createObjectURL(incomingShare.file),
        exif: incomingShare.exif,
        notice: incomingShare.notice,
      });
    }
  }, [open, incomingShare, updateInput, clearPhotoIntake]);

  useEffect(() => {
    if (!registerBackHandler) return;
    if (open && (view === 'search' || view === 'quick')) {
      registerBackHandler(() => {
        returnToMainView();
        return true;
      });
    } else {
      registerBackHandler(null);
    }
    return () => registerBackHandler(null);
  }, [open, view, registerBackHandler, returnToMainView]);

  useEffect(() => {
    if (!open || view !== 'search' || !canSearchPoi) return;
    const frame = window.requestAnimationFrame(() => {
      poiInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, view, canSearchPoi]);

  useEffect(() => {
    if (!open || !looksLikeLinkOrShare) return;
    let cancelled = false;
    void extractLocalDraft(trimmed).then((draft) => {
      if (!cancelled) setLocalDraft({ text: trimmed, draft });
    });
    return () => { cancelled = true; };
  }, [open, trimmed, looksLikeLinkOrShare]);

  const runOnlineParse = async () => {
    if (!trimmed || onlineRequest.current) return;
    const controller = new AbortController();
    onlineRequest.current = controller;
    setParsing(true);
    setParseError('');
    setInlineHint('');
    try {
      const response = await fetch(`${resolveGatewayBaseUrl()}/api/v1/links/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ text: trimmed }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result: LinkParseResult = await response.json();
      if (controller.signal.aborted) return;
      setOnlineDraft({
        name: result.suggestedName || result.title || undefined,
        address: result.suggestedAddress || undefined,
        category: result.suggestedCategory || undefined,
        tags: result.suggestedTags?.length ? result.suggestedTags : undefined,
        note: result.suggestedNote || undefined,
        linkUrl: result.url ? sanitizeExternalUrl(result.url) || undefined : undefined,
        linkTitle: result.title || undefined,
      });
      setShareHighlightOnline(false);
      glassHaptics.confirm();
    } catch {
      if (controller.signal.aborted) return;
      glassHaptics.reject();
      setParseError('联网识别失败。可继续填写，或检查网络后重试');
    } finally {
      if (onlineRequest.current === controller) {
        onlineRequest.current = null;
        setParsing(false);
      }
    }
  };

  const handleClipboardPaste = async () => {
    const revision = ++inputRevision.current;
    setInlineHint('');
    try {
      const clipboard = await readClipboardText();
      if (inputRevision.current !== revision) return;
      const text = clipboard?.trim();
      if (text) updateInput(text);
      else setInlineHint(MANUAL_PASTE_HINT);
    } catch {
      if (inputRevision.current === revision) setInlineHint(MANUAL_PASTE_HINT);
    }
  };

  const handleClose = () => {
    updateInput('');
    clearPhotoIntake();
    resetPoiSearch();
    resetQuickPin();
    setShareHighlightOnline(false);
    setView('main');
    onConsumeIncomingShare?.();
    onClose();
  };

  const handlePhotoSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoReading(true);
    try {
      const exif = await inspectPhotoExif(file);
      const notice = buildPhotoExifNotice(exif);
      clearPhotoIntake();
      setPhotoIntake({
        file,
        previewUrl: URL.createObjectURL(file),
        exif,
        notice,
      });
      if (exif?.gps) glassHaptics.confirm();
      else glassHaptics.selection();
    } finally {
      setPhotoReading(false);
    }
  };

  const handleProceedWithPhoto = () => {
    if (!photoIntake) return;
    const gps = photoIntake.exif?.gps ?? null;
    const display = gps ? wgs84ToGcj02Display(gps.lng, gps.lat) : null;
    const draft: MobileAddDraftPrefill = {
      providerId: `photo:${photoIntake.file.name}:${photoIntake.file.lastModified}`,
      initialFiles: [photoIntake.file],
      capturedDate: photoIntake.exif?.capturedAt ?? undefined,
      photoNotice: photoIntake.notice,
      ...(gps && display
        ? {
            coordinate: gps,
            amapDisplay: { lng: display[0], lat: display[1] },
            triggerReverseGeocode: true,
          }
        : {}),
    };
    glassHaptics.confirm();
    onProceedToForm(draft);
    handleClose();
  };

  const handleProceedWithParsedCoord = async () => {
    if (!parsedCoord) return;
    cancelOnlineParse();
    const coord: Wgs84 = {
      lng: parsedCoord.lng,
      lat: parsedCoord.lat,
      coordinateSystem: 'WGS84',
    };
    const [amapLng, amapLat] = wgs84ToGcj02Display(coord.lng, coord.lat);
    const extraDraft = looksLikeLinkOrShare ? onlineDraft ?? localPreview : onlineDraft;
    const draft: MobileAddDraftPrefill = {
      ...extraDraft,
      providerId: `coord:${coord.lng.toFixed(6)},${coord.lat.toFixed(6)}`,
      coordinate: coord,
      amapDisplay: { lng: amapLng, lat: amapLat },
      triggerReverseGeocode: true,
    };
    glassHaptics.confirm();
    onProceedToForm(draft);
    handleClose();
  };

  const handleQuickPhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    clearQuickPhoto();
    setQuickPhoto({ file, previewUrl: URL.createObjectURL(file) });

    // If live GPS hasn't resolved yet, check photo EXIF before any compression as a helpful fallback.
    if (!quickCoord) {
      const exif = await inspectPhotoExif(file);
      if (exif?.gps) {
        setQuickCoord(exif.gps);
        setQuickAccuracy(null);
        setQuickCoordSource('photo');
        setQuickLocateError('');
        glassHaptics.snap();
      }
    }
  };

  const handleQuickSave = async () => {
    if (!quickCoord || quickSaving) return;
    setQuickSaving(true);
    setQuickSaveError('');
    try {
      const result = await submitQuickFieldPin({
        name: quickName.trim() || buildQuickPinDefaultName(),
        coordinate: quickCoord,
        note: quickNote.trim() || null,
        photoFile: quickPhoto?.file ?? null,
      });
      glassHaptics.confirm();
      if (onQuickSaved) {
        onQuickSaved(result.place, { imageSummary: result.imageSummary });
      } else {
        onNotify?.(
          result.imageSummary || `已速记「${result.place.name}」`,
          result.imageSummary?.includes('未上传') ? 'info' : 'ok',
        );
      }
      handleClose();
    } catch (err) {
      glassHaptics.reject();
      setQuickSaveError(getFriendlyErrorMessage(err, '速记保存失败，请重试'));
    } finally {
      setQuickSaving(false);
    }
  };

  const runPoiSearch = async (nextPage = 1, explicitQuery?: string) => {
    const query = (explicitQuery ?? (nextPage === 1 ? poiQuery : lastSearchedQuery)).trim();
    if (!query || !canSearchPoi) return;
    poiRequest.current?.abort();
    const controller = new AbortController();
    poiRequest.current = controller;
    if (nextPage === 1) {
      setPoiLoading(true);
      setPoiLoadingMore(false);
      setLastSearchedQuery(query);
    } else {
      setPoiLoadingMore(true);
    }
    setPoiError('');
    try {
      const res = await api.searchPoi({ q: query, page: nextPage, pageSize: 10 }, controller.signal);
      if (controller.signal.aborted) return;
      setPoiSearched(true);
      setPoiPage(res.page);
      setPoiHasMore(res.hasMore);
      setPoiResults((prev) => {
        if (nextPage === 1) return res.items;
        const seen = new Set(prev.map((item) => item.providerId));
        return [...prev, ...res.items.filter((item) => !seen.has(item.providerId))];
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      glassHaptics.reject();
      setPoiError(getFriendlyErrorMessage(err, '高德地点搜索失败，请检查网络后重试'));
    } finally {
      if (poiRequest.current === controller) {
        poiRequest.current = null;
        setPoiLoading(false);
        setPoiLoadingMore(false);
      }
    }
  };

  const handleSelectPoiItem = (poi: Poi) => {
    glassHaptics.confirm();
    onSelectPoi(poi);
    handleClose();
  };

  const handleConfirm = async () => {
    if (parsedCoord && !onlineDraft && !looksLikeLinkOrShare) {
      await handleProceedWithParsedCoord();
      return;
    }
    cancelOnlineParse();
    const revision = inputRevision.current;
    const draft = trimmed
      ? onlineDraft ?? localPreview ?? (looksLikeLinkOrShare ? await extractLocalDraft(trimmed) : { name: trimmed })
      : photoIntake
        ? {
            initialFiles: [photoIntake.file],
            capturedDate: photoIntake.exif?.capturedAt ?? undefined,
            photoNotice: photoIntake.notice,
            ...(photoIntake.exif?.gps
              ? {
                  coordinate: photoIntake.exif.gps,
                  triggerReverseGeocode: true,
                }
              : {}),
          }
        : undefined;
    if (inputRevision.current !== revision) return;
    onProceedToForm(draft);
    handleClose();
  };

  const isSearchView = view === 'search';
  const isQuickView = view === 'quick';
  const showOnlineParseBar = Boolean(trimmed) && (!parsedCoord || looksLikeLinkOrShare);
  const quickDefaultNamePreview = buildQuickPinDefaultName();

  const dismiss = useDismissibleSheet({
    enabled: open,
    onClose: handleClose,
    scrollRef: sheetRef,
  });

  const subviewVariants = {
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
  const subviewTransition = reduceMotion
    ? { duration: 0.01 }
    : {
        x: { type: 'spring' as const, stiffness: 420, damping: 36, mass: 0.9 },
        opacity: { duration: 0.16 },
      };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-scrim bottom v14-dismissible-scrim"
          style={dismiss.scrimStyle}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={handleClose}
        >
          <motion.section
            ref={sheetRef}
            className={`am-add-sheet v12-add-sheet am-motion-sheet${isSearchView && canSearchPoi ? ' v12-add-sheet-search' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label={isSearchView ? '搜索添加' : isQuickView ? '闪电速记' : '添加地点'}
            style={dismiss.sheetStyle}
            transformTemplate={dismiss.sheetTransformTemplate}
            initial={reduceMotion ? { opacity: 0 } : { y: 64, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { y: 56, opacity: 0 }}
            transition={GLASS_SPRING}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="v14-sheet-grabber"
              aria-label="收起添加地点"
              {...dismiss.grabberProps}
            >
              <span className="am-grabber-bar" aria-hidden="true" />
            </button>
            <div className="am-add-head v14-sheet-drag-header" {...dismiss.headerProps}>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={isSearchView || isQuickView ? returnToMainView : handleClose}
                aria-label={isSearchView || isQuickView ? '返回添加地点' : '返回'}
              >
                <ChevronLeft size={19} strokeWidth={2.2} />
              </button>
              <h3>{isSearchView ? '搜索添加' : isQuickView ? '闪电速记' : '添加地点'}</h3>
              {isSearchView || isQuickView ? (
                <span className="v12-add-head-spacer" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  className={`am-circle-confirm${trimmed || photoIntake ? '' : ' v12-add-confirm-empty'}`}
                  onClick={() => void handleConfirm()}
                  aria-label="继续填写地点"
                  title="进入完整地点表单"
                >
                  <Check size={19} strokeWidth={2.5} />
                </button>
              )}
            </div>

            <div className="v14-add-nav-stage">
              <AnimatePresence mode="popLayout" initial={false} custom={viewDir}>
                <motion.div
                  key={view}
                  className="v14-add-nav-page"
                  custom={viewDir}
                  variants={subviewVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={subviewTransition}
                >

            {isSearchView ? (
              !canSearchPoi ? (
                <div className="am-add-scroll">
                  <div className="am-card v12-poi-empty-card">
                    <span className="am-action-icon-circle v12-poi-empty-ico" aria-hidden="true">
                      <KeyRound size={20} strokeWidth={1.9} />
                    </span>
                    <div className="v12-poi-empty-title">
                      配置高德地图 Key 后，即可按地名在线搜索添加
                    </div>
                    <p className="v12-poi-empty-sub">
                      直接复用高德 Web 端 JS Key，无需额外申请第二个 Key
                    </p>
                    {onOpenKeyGuide && (
                      <button
                        type="button"
                        className="ya-btn ya-btn-primary am-full-btn"
                        onClick={() => {
                          handleClose();
                          onOpenKeyGuide();
                        }}
                      >
                        <KeyRound size={15} strokeWidth={1.9} />
                        <span>去配置高德 Key</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="am-add-input-box">
                    <div className="v12-poi-search-row">
                      <div className="am-add-search-pill v12-poi-search-pill">
                        <Search size={16} strokeWidth={2} className="am-search-ico" aria-hidden="true" />
                        <input
                          ref={poiInputRef}
                          type="search"
                          enterKeyHint="search"
                          className="am-add-search-input"
                          placeholder="输入地名、地标或地址，如 解放碑"
                          aria-label="搜索高德地点"
                          value={poiQuery}
                          onChange={(e) => setPoiQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              void runPoiSearch(1);
                            }
                          }}
                        />
                        {poiQuery && (
                          <button
                            type="button"
                            className="am-input-clear"
                            onClick={() => {
                              poiRequest.current?.abort();
                              poiRequest.current = null;
                              setPoiQuery('');
                              setPoiError('');
                              setPoiLoading(false);
                              setPoiLoadingMore(false);
                              poiInputRef.current?.focus();
                            }}
                            aria-label="清空搜索词"
                          >
                            <X size={13} strokeWidth={2.2} />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className="ya-btn ya-btn-primary v12-poi-search-btn"
                        disabled={!poiQuery.trim() || poiLoading}
                        onClick={() => void runPoiSearch(1)}
                      >
                        {poiLoading ? <span className="ya-breathe" /> : '搜索'}
                      </button>
                    </div>
                  </div>

                  <div className="am-add-scroll v12-poi-scroll">
                    {poiLoading && (
                      <div
                        className="am-card v14-poi-skeleton-list"
                        role="status"
                        aria-label="正在搜索高德地点"
                      >
                        {[0, 1, 2, 3].map((idx) => (
                          <div key={idx} className="v14-poi-skeleton-row" aria-hidden="true">
                            <span className="v14-skel-circle" />
                            <span className="v14-skel-lines">
                              <span className="v14-skel-line is-title" />
                              <span className="v14-skel-line is-sub" />
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {!poiLoading && poiError && (
                      <div className="am-card v12-poi-error-card" role="alert">
                        <div className="v12-poi-error-head">
                          <AlertCircle size={16} strokeWidth={2} />
                          <span>{poiError}</span>
                        </div>
                        <button
                          type="button"
                          className="ya-btn ya-btn-secondary ya-btn-sm"
                          onClick={() => void runPoiSearch(1, poiQuery.trim() || lastSearchedQuery)}
                        >
                          <RefreshCw size={14} strokeWidth={1.9} />
                          <span>重试</span>
                        </button>
                      </div>
                    )}

                    {!poiLoading && !poiError && !poiSearched && (
                      <p className="v12-poi-initial-hint">
                        输入地名或地标后点击「搜索」，选中即可自动填入坐标与地址
                      </p>
                    )}

                    {!poiLoading && !poiError && poiSearched && poiResults.length === 0 && (
                      <div className="am-card v12-poi-empty-card" role="status">
                        <div className="v12-poi-empty-title">
                          未找到相关地点，试试换个关键词或地图选点
                        </div>
                        <button
                          type="button"
                          className="ya-btn ya-btn-secondary ya-btn-sm"
                          onClick={() => {
                            handleClose();
                            onPickOnMap();
                          }}
                        >
                          <MapPin size={14} strokeWidth={1.9} />
                          <span>地图选点</span>
                        </button>
                      </div>
                    )}

                    {!poiLoading && poiResults.length > 0 && (
                      <>
                        <div className="am-card am-grouped-list v12-poi-results-list">
                          {poiResults.map((poi) => (
                            <div key={poi.providerId} className="am-list-row-wrap">
                              <button
                                type="button"
                                className="am-list-row v12-poi-row"
                                onClick={() => handleSelectPoiItem(poi)}
                              >
                                <span className="am-action-icon-circle v12-poi-row-ico" aria-hidden="true">
                                  <MapPin size={17} strokeWidth={1.9} />
                                </span>
                                <span className="am-list-main v12-poi-row-main">
                                  <span className="am-list-title v12-poi-name">{poi.name}</span>
                                  <span className="v12-poi-sub">{formatPoiSubtitle(poi)}</span>
                                </span>
                                <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                              </button>
                            </div>
                          ))}
                        </div>

                        {poiHasMore && (
                          <button
                            type="button"
                            className="ya-btn ya-btn-secondary v12-poi-more-btn"
                            disabled={poiLoadingMore}
                            onClick={() => void runPoiSearch(poiPage + 1)}
                          >
                            {poiLoadingMore ? (
                              <>
                                <span className="ya-breathe" />
                                <span>加载中…</span>
                              </>
                            ) : (
                              '加载更多'
                            )}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </>
              )
            ) : isQuickView ? (
              <div className="am-add-scroll v13-quick-body">
                {/* GPS status card */}
                <div className="am-card v13-quick-gps-card">
                  <div className="v13-quick-gps-row">
                    <div className="v13-quick-gps-main">
                      {quickLocating ? (
                        <>
                          <span className="ya-breathe" />
                          <span>正在获取当前定位…</span>
                        </>
                      ) : quickCoord ? (
                        <>
                          <span className="ya-dot success" />
                          <span>
                            {quickCoordSource === 'photo'
                              ? '已采用照片定位'
                              : quickAccuracy
                                ? `已定位 · 约 ${Math.round(quickAccuracy)} m`
                                : '已获取当前定位'}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="ya-dot warning" />
                          <span>未获取到定位</span>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      className="ya-btn ya-btn-ghost ya-btn-sm"
                      disabled={quickLocating || quickSaving}
                      onClick={() => void locateQuickPin()}
                    >
                      <RefreshCw size={13} strokeWidth={1.9} />
                      <span>重试</span>
                    </button>
                  </div>

                  {quickCoord && (
                    <div className="v13-quick-gps-coord ya-mono">
                      {formatCoordPair(quickCoord.lng, quickCoord.lat)} (WGS-84)
                    </div>
                  )}

                  {quickLocateError && (
                    <>
                      <p className="v13-coord-note" role="alert">
                        {quickLocateError}
                      </p>
                      <div className="v13-quick-gps-actions">
                        <button
                          type="button"
                          className="ya-btn ya-btn-secondary ya-btn-sm"
                          onClick={() => {
                            handleClose();
                            onPickOnMap();
                          }}
                        >
                          <MapPin size={14} strokeWidth={1.9} />
                          <span>去地图落针</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Single-hand quick pin inputs */}
                <div className="am-card v13-quick-form-card">
                  <div className="v13-quick-field">
                    <div className="v13-quick-label-row">
                      <label className="v13-quick-label" htmlFor="v13-quick-name">
                        地点名
                      </label>
                      <button
                        type="button"
                        className="v13-quick-default-pill"
                        onClick={() => {
                          glassHaptics.selection();
                          setQuickName(buildQuickPinDefaultName());
                        }}
                      >
                        填入「{quickDefaultNamePreview}」
                      </button>
                    </div>
                    <input
                      id="v13-quick-name"
                      type="text"
                      className="ya-input"
                      maxLength={160}
                      placeholder={`留空将记为「${quickDefaultNamePreview}」`}
                      value={quickName}
                      onChange={(e) => setQuickName(e.target.value)}
                    />
                  </div>

                  <div className="v13-quick-field">
                    <label className="v13-quick-label" htmlFor="v13-quick-note">
                      一句话备注（可选）
                    </label>
                    <input
                      id="v13-quick-note"
                      type="text"
                      className="ya-input"
                      maxLength={500}
                      placeholder="入口位置、光线或注意事项…"
                      value={quickNote}
                      onChange={(e) => setQuickNote(e.target.value)}
                    />
                  </div>

                  <div className="v13-quick-field">
                    <span className="v13-quick-label">随手拍一张图（可选）</span>
                    <div className="v13-quick-photo-row">
                      {quickPhoto ? (
                        <div className="v13-quick-photo-chip">
                          <img src={quickPhoto.previewUrl} alt="随手拍预览" />
                          <span className="v13-quick-photo-name">{quickPhoto.file.name}</span>
                          <button
                            type="button"
                            className="am-input-clear"
                            onClick={clearQuickPhoto}
                            aria-label="移除随手拍照片"
                          >
                            <X size={13} strokeWidth={2.2} />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="ya-btn ya-btn-secondary ya-btn-sm"
                          onClick={() => quickPhotoInputRef.current?.click()}
                        >
                          <Camera size={14} strokeWidth={1.9} />
                          <span>拍照或选图</span>
                        </button>
                      )}
                      <input
                        ref={quickPhotoInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
                        hidden
                        onChange={(e) => void handleQuickPhotoChange(e)}
                      />
                    </div>
                  </div>
                </div>

                {quickSaveError && (
                  <p className="form-error-banner" role="alert">
                    {quickSaveError}
                  </p>
                )}

                <button
                  type="button"
                  className="ya-btn ya-btn-primary v13-quick-submit-btn"
                  disabled={!quickCoord || quickSaving}
                  onClick={() => void handleQuickSave()}
                >
                  {quickSaving ? (
                    <>
                      <span className="ya-breathe" />
                      <span>正在入库…</span>
                    </>
                  ) : (
                    <>
                      <Zap size={16} strokeWidth={2} />
                      <span>一键速记入库</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <>
                {/* Paste coordinate, social link or share text capsule */}
                <div className="am-add-input-box">
                  <div className="am-add-search-pill">
                    <Link2 size={16} strokeWidth={2} className="am-search-ico" />
                    <input
                      ref={inputRef}
                      type="text"
                      className="am-add-search-input"
                      placeholder="粘贴坐标、链接或分享文案"
                      aria-label="坐标、链接或分享文案"
                      value={inputText}
                      onChange={(e) => updateInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          void handleConfirm();
                        }
                      }}
                    />
                    {inputText ? (
                      <button
                        type="button"
                        className="am-input-clear"
                        onClick={() => {
                          updateInput('');
                          inputRef.current?.focus();
                        }}
                        aria-label="清空输入"
                      >
                        <X size={13} strokeWidth={2.2} />
                      </button>
                    ) : canPaste ? (
                      <button
                        type="button"
                        className="am-inline-paste-btn"
                        onClick={() => void handleClipboardPaste()}
                      >
                        粘贴
                      </button>
                    ) : null}
                  </div>

                  {(inlineHint || (!canPaste && !inputText)) && (
                    <p className="am-add-inline-hint" role="status">{inlineHint || MANUAL_PASTE_HINT}</p>
                  )}
                </div>

                <div className="am-add-scroll">
                  {/* Pure-local coordinate recognition card (NEED-01, zero network calls) */}
                  {parsedCoord && (
                    <div className="v13-coord-card" role="region" aria-label="本地坐标识别结果">
                      <div className="v13-coord-head">
                        <span className="v13-coord-badge">
                          <Compass size={14} strokeWidth={2} />
                          <span>本地识别到坐标</span>
                        </span>
                        <span className="v13-coord-format">
                          {COORD_FORMAT_LABELS[parsedCoord.format]}
                        </span>
                      </div>
                      <div className="v13-coord-value ya-mono">
                        {formatCoordPair(parsedCoord.lng, parsedCoord.lat)} (WGS-84)
                      </div>
                      {parsedCoord.notes.length > 0 && (
                        <p className="v13-coord-note">
                          {parsedCoord.notes[parsedCoord.notes.length - 1]}
                        </p>
                      )}
                      <div className="v13-coord-toggles">
                        <button
                          type="button"
                          className={`v13-pill-toggle${coordSystem === 'WGS84' ? ' active' : ''}`}
                          aria-pressed={coordSystem === 'WGS84'}
                          onClick={() => {
                            glassHaptics.selection();
                            setCoordSystem('WGS84');
                          }}
                        >
                          WGS-84 输入
                        </button>
                        <button
                          type="button"
                          className={`v13-pill-toggle${coordSystem === 'GCJ02' ? ' active' : ''}`}
                          aria-pressed={coordSystem === 'GCJ02'}
                          onClick={() => {
                            glassHaptics.selection();
                            setCoordSystem('GCJ02');
                          }}
                        >
                          GCJ-02 输入
                        </button>
                        <button
                          type="button"
                          className={`v13-pill-toggle${coordSwap ? ' active' : ''}`}
                          aria-pressed={coordSwap}
                          onClick={() => {
                            glassHaptics.selection();
                            setCoordSwap((prev) => !prev);
                          }}
                        >
                          <ArrowLeftRight size={12} strokeWidth={2} />
                          <span>对调经纬度</span>
                        </button>
                      </div>
                      <div className="v13-coord-actions">
                        <button
                          type="button"
                          className="ya-btn ya-btn-primary ya-btn-sm"
                          onClick={() => void handleProceedWithParsedCoord()}
                        >
                          <MapPin size={14} strokeWidth={2} />
                          <span>一键落针建卡</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Photo EXIF intake confirmation card (gracefully handles stripped GPS) */}
                  {photoIntake && (
                    <div className="am-card v13-photo-card" role="region" aria-label="照片位置识别结果">
                      <div className="v13-photo-card-top">
                        <img
                          className="v13-photo-thumb"
                          src={photoIntake.previewUrl}
                          alt="所选照片预览"
                        />
                        <div className="v13-photo-meta">
                          <div className="v13-photo-title">
                            {photoIntake.exif?.gps ? '已从照片读取到位置' : '已保留照片为参考图'}
                          </div>
                          {photoIntake.exif?.gps ? (
                            <div className="v13-photo-sub ya-mono">
                              {formatCoordPair(photoIntake.exif.gps.lng, photoIntake.exif.gps.lat)} (WGS-84)
                            </div>
                          ) : (
                            <div className="v13-photo-sub">{NO_GPS_PHOTO_NOTICE}</div>
                          )}
                          {(photoIntake.exif?.capturedAt || photoIntake.exif?.model) && (
                            <div className="v13-photo-sub">
                              {[
                                photoIntake.exif.capturedAt
                                  ? `拍摄日期 ${photoIntake.exif.capturedAt}`
                                  : null,
                                photoIntake.exif.model,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          className="am-input-clear"
                          onClick={clearPhotoIntake}
                          aria-label="移除所选照片"
                        >
                          <X size={13} strokeWidth={2.2} />
                        </button>
                      </div>
                      <div className="v13-photo-card-actions">
                        <button
                          type="button"
                          className="ya-btn ya-btn-primary ya-btn-sm"
                          onClick={handleProceedWithPhoto}
                        >
                          <MapPin size={14} strokeWidth={2} />
                          <span>
                            {photoIntake.exif?.gps ? '一键落针建卡' : '进入表单选点（保留参考图）'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Explicit online parse button — NEVER auto-invoked on paste or incoming share */}
                  {showOnlineParseBar && (
                    <div className="v12-add-online">
                      <button
                        type="button"
                        className={`ya-btn ya-btn-secondary ya-btn-sm${shareHighlightOnline && !parsing ? ' v13-online-highlight' : ''}`}
                        aria-describedby={parsing ? undefined : onlineHintId}
                        onClick={parsing ? cancelOnlineParse : () => void runOnlineParse()}
                      >
                        {parsing ? '取消识别' : '联网识别'}
                      </button>
                      <span id={onlineHintId} role="status">
                        {parsing
                          ? '正在联网识别…'
                          : shareHighlightOnline
                            ? '已填入分享内容，需你点击「联网识别」后才发送至服务器解析'
                            : '点击后将把文本发往服务器解析'}
                      </span>
                    </div>
                  )}
                  {parseError && (
                    <p className="form-error-banner" role="alert">
                      {parseError}
                    </p>
                  )}

                  {parsed && (
                    <div className="am-card am-parsed-card">
                      <div className="am-parsed-head">
                        <span className="am-parsed-badge">
                          <Link2 size={13} strokeWidth={2} />
                          <span>{onlineDraft ? '联网识别结果' : '本地提取结果'}</span>
                        </span>
                        {parsed.category && (
                          <span className="ya-badge primary">{parsed.category}</span>
                        )}
                      </div>
                      <div className="am-parsed-title">
                        {parsed.name || '未识别到地名'}
                      </div>
                      {parsed.address && (
                        <div className="am-parsed-sub">地址：{parsed.address}</div>
                      )}
                      {parsed.linkUrl && <div className="am-parsed-url">{parsed.linkUrl}</div>}
                      <button
                        type="button"
                        className="ya-btn ya-btn-primary am-full-btn"
                        onClick={() => void handleConfirm()}
                      >
                        继续填写
                      </button>
                    </div>
                  )}

                  {/* Quick Field Pin one-handed shortcut (NEED-02) */}
                  <button
                    type="button"
                    className="v13-quick-entry-card"
                    onClick={openQuickPinView}
                  >
                    <span className="v13-quick-entry-ico" aria-hidden="true">
                      <Zap size={19} strokeWidth={2} />
                    </span>
                    <span className="v13-quick-entry-body">
                      <span className="v13-quick-entry-title">闪电速记</span>
                      <span className="v13-quick-entry-sub">自动定位，填名或带图 1 秒入库</span>
                    </span>
                    <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                  </button>

                  {/* Directly actionable search/photo/map/manual creation methods */}
                  <div className="am-card am-grouped-list">
                    {onOpenBatchGuideImport && (
                      <div className="am-list-row-wrap">
                        <button
                          type="button"
                          className="am-list-row"
                          onClick={() => {
                            glassHaptics.selection();
                            handleClose();
                            onOpenBatchGuideImport();
                          }}
                        >
                          <span className="am-action-icon-circle">
                            <ListChecks size={18} strokeWidth={1.9} />
                          </span>
                          <span className="am-list-main">
                            <span className="am-list-title">整篇攻略批量拆店 · 地点清单</span>
                          </span>
                          <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                        </button>
                      </div>
                    )}

                    <div className="am-list-row-wrap">
                      <button
                        type="button"
                        className="am-list-row"
                        disabled={photoReading}
                        onClick={() => photoInputRef.current?.click()}
                      >
                        <span className="am-action-icon-circle">
                          {photoReading ? (
                            <span className="ya-breathe" />
                          ) : (
                            <ImagePlus size={18} strokeWidth={1.9} />
                          )}
                        </span>
                        <span className="am-list-main">
                          <span className="am-list-title">
                            {photoReading ? '正在读取照片信息…' : '从照片识别位置'}
                          </span>
                        </span>
                        <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                      </button>
                      <input
                        ref={photoInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
                        aria-label="从照片识别位置"
                        hidden
                        onChange={(e) => void handlePhotoSelect(e)}
                      />
                    </div>

                    <div className="am-list-row-wrap">
                      <button
                        type="button"
                        className="am-list-row"
                        onClick={() => {
                          glassHaptics.selection();
                          setViewDir(1);
                          setView('search');
                        }}
                      >
                        <span className="am-action-icon-circle">
                          <Search size={18} strokeWidth={1.9} />
                        </span>
                        <span className="am-list-main">
                          <span className="am-list-title">搜索添加</span>
                        </span>
                        <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                      </button>
                    </div>

                    <div className="am-list-row-wrap">
                      <button
                        type="button"
                        className="am-list-row"
                        onClick={() => {
                          handleClose();
                          onPickOnMap();
                        }}
                      >
                        <span className="am-action-icon-circle">
                          <MapPin size={18} strokeWidth={1.9} />
                        </span>
                        <span className="am-list-main">
                          <span className="am-list-title">地图选点</span>
                        </span>
                        <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                      </button>
                    </div>

                    <div className="am-list-row-wrap">
                      <button
                        type="button"
                        className="am-list-row"
                        disabled={markingLocation}
                        onClick={() => {
                          setMarkingLocation(true);
                          void onMarkMyLocation().finally(() => setMarkingLocation(false));
                        }}
                      >
                        <span className="am-action-icon-circle">
                          {markingLocation ? (
                            <span className="ya-breathe" />
                          ) : (
                            <Crosshair size={18} strokeWidth={1.9} />
                          )}
                        </span>
                        <span className="am-list-main">
                          <span className="am-list-title">
                            {markingLocation ? '正在定位…' : '当前位置'}
                          </span>
                        </span>
                        <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                      </button>
                    </div>

                    <div className="am-list-row-wrap">
                      <button
                        type="button"
                        className="am-list-row"
                        onClick={() => void handleConfirm()}
                      >
                        <span className="am-action-icon-circle">
                          <PenLine size={18} strokeWidth={1.9} />
                        </span>
                        <span className="am-list-main">
                          <span className="am-list-title">手动填写</span>
                        </span>
                        <ChevronRight size={16} strokeWidth={2} className="am-muted-chevron" />
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
