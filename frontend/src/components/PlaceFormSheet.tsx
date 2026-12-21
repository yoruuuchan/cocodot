// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Compass,
  Crosshair,
  GitMerge,
  ImagePlus,
  Info,
  Link2,
  ListChecks,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { api, getFriendlyErrorMessage } from '../api/client';
import {
  ACCESS_STATUS_DETAIL_LABELS,
  ACCESS_STATUS_ORDER,
  DEFAULT_CATEGORIES,
  PLACE_STATUS_LABELS,
  PLACE_STATUS_ORDER,
  type AccessStatus,
  type CoordinateInput,
  type LinkItem,
  type LinkParseResult,
  type MapConfig,
  type NearbyPlace,
  type PlaceCreatePayload,
  type PlaceDetail,
  type PlacePatchPayload,
  type PlaceStatus,
  type Poi,
} from '../api/types';
import { buildPhotoExifNotice, inspectPhotoExif } from '../hooks/useIncomingShare';
import {
  parseCoordinateText,
  type CoordinateInputSystem,
  type ParsedCoordinateFormat,
} from '../local/coordInputParser';
import { localExtractAndParseLink } from '../local/localStore';
import { sanitizeExternalUrl } from '../local/urlSafety';
import { formatCoordPair, formatDistance, wgs84ToGcj02Display } from '../utils/format';
import { glassHaptics } from '../utils/glassHaptics';
import { GLASS_SPRING } from '../utils/glassOptics';
import { GlassConfirmDialog } from './glass/GlassConfirmDialog';
import { supportsChromiumBackdropSvg } from './glass/liquidGlassOptics';
import type { MobileAddDraftPrefill } from './mobile/MobileAddPlaceSheet';
import { useDismissibleSheet } from './mobile/useDismissibleSheet';
import '../styles/v13-intake.css';
import '../styles/v13-citywalk.css';
import '../styles/v14-apple-sheets.css';

export const PRESET_SCENE_TAGS = [
  '雨天',
  '夜景',
  '日落',
  '室内',
  '废墟',
  '航拍',
  '高机位',
  '需徒步',
  '日出',
  '人少',
] as const;

export const MAX_PLACE_IMAGES = 5;
export const MAX_PLACE_TAGS = 50;
export const MAX_TAG_LENGTH = 64;
const MAX_PLACE_LINKS = 50;
const MAX_NOTE_LENGTH = 10_000;

const COORD_FORMAT_LABELS: Record<ParsedCoordinateFormat, string> = {
  dms: '度分秒',
  dm: '度分',
  degrees: '度数',
  decimal: '十进制度',
};

export function normalizeTagList(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const clean = raw.trim().slice(0, MAX_TAG_LENGTH);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_PLACE_TAGS) break;
  }
  return out;
}

export function toggleSceneTag(current: readonly string[], tag: string): string[] {
  const clean = tag.trim().slice(0, MAX_TAG_LENGTH);
  if (!clean) return [...current];
  if (current.includes(clean)) {
    return current.filter((item) => item !== clean);
  }
  if (current.length >= MAX_PLACE_TAGS) return [...current];
  return [...current, clean];
}

export function parseCustomTagsInput(raw: string): string[] {
  return normalizeTagList(raw.split(/[,，、;；\n]+/));
}

export function addCustomTags(current: readonly string[], raw: string): string[] {
  return normalizeTagList([...current, ...parseCustomTagsInput(raw)]);
}

export function applyPhotoDateToDraft(input: {
  accessStatus: AccessStatus;
  accessInfoDate: string;
  note: string;
  capturedAt: string | null | undefined;
}): { accessInfoDate: string; note: string } {
  const date = input.capturedAt?.trim();
  if (!date) {
    return { accessInfoDate: input.accessInfoDate, note: input.note };
  }
  if (input.accessStatus !== 'unknown' && !input.accessInfoDate.trim()) {
    return { accessInfoDate: date, note: input.note };
  }
  const existingNote = input.note.trim();
  if (existingNote.includes(date)) {
    return { accessInfoDate: input.accessInfoDate, note: input.note };
  }
  const stamped = `拍摄日期：${date}`;
  const nextNote = existingNote ? `${existingNote}\n${stamped}` : stamped;
  return { accessInfoDate: input.accessInfoDate, note: nextNote };
}

export interface DesktopLocalIntakePreview {
  parsed: LinkParseResult;
  coordinate: CoordinateInput | null;
  hasUrl: boolean;
  hasExtractableFields: boolean;
  detectedLabels: string[];
}

/**
 * Purely local share-text & link parser for Desktop quick intake.
 * Reuses localStore.localExtractAndParseLink + coordInputParser and NEVER performs any network fetch.
 */
export function parseDesktopIntakeLocally(rawText: string): DesktopLocalIntakePreview | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const parsed = localExtractAndParseLink(trimmed);
  const coordMatch = parseCoordinateText(trimmed);
  const coordinate: CoordinateInput | null = coordMatch
    ? {
        lng: coordMatch.lng,
        lat: coordMatch.lat,
        coordinateSystem: 'WGS84',
      }
    : null;
  const hasUrl = Boolean(parsed.url);
  const detectedLabels: string[] = [];
  if (parsed.suggestedName || parsed.title) detectedLabels.push('名称');
  if (parsed.suggestedAddress) detectedLabels.push('地址');
  if (coordinate) detectedLabels.push('坐标');
  if (parsed.suggestedCategory) detectedLabels.push('类型');
  if (parsed.suggestedTags.length > 0) detectedLabels.push(`标签 ${parsed.suggestedTags.length}`);
  if (parsed.suggestedNote) detectedLabels.push('备注');
  if (hasUrl) detectedLabels.push('链接');
  return {
    parsed,
    coordinate,
    hasUrl,
    hasExtractableFields: detectedLabels.length > 0,
    detectedLabels,
  };
}

export interface DesktopIntakeFormSnapshot {
  name: string;
  address: string;
  coordinate: CoordinateInput | null;
  category: string;
  tags: readonly string[];
  note: string;
  links: readonly LinkItem[];
}

export interface DesktopIntakeCandidate {
  name?: string | null;
  address?: string | null;
  coordinate?: CoordinateInput | null;
  category?: string | null;
  tags?: readonly string[] | null;
  note?: string | null;
  linkUrl?: string | null;
  linkTitle?: string | null;
}

export interface DesktopIntakeMergeResult {
  next: {
    name: string;
    address: string;
    coordinate: CoordinateInput | null;
    category: string;
    tags: string[];
    note: string;
    links: LinkItem[];
  };
  coordinateAdded: CoordinateInput | null;
  filledLabels: string[];
}

/**
 * Applies parsed intake fields into the form without clobbering any field
 * the user already filled manually.
 */
export function mergeIntakeFieldsIntoForm(
  current: DesktopIntakeFormSnapshot,
  candidate: DesktopIntakeCandidate,
): DesktopIntakeMergeResult {
  const filledLabels: string[] = [];

  let nextName = current.name;
  const incomingName = candidate.name?.trim();
  if (!current.name.trim() && incomingName) {
    nextName = incomingName.slice(0, 160);
    filledLabels.push('名称');
  }

  let nextAddress = current.address;
  const incomingAddr = candidate.address?.trim();
  if (!current.address.trim() && incomingAddr) {
    nextAddress = incomingAddr.slice(0, 500);
    filledLabels.push('地址');
  }

  let nextCoordinate = current.coordinate;
  let coordinateAdded: CoordinateInput | null = null;
  if (!current.coordinate && candidate.coordinate) {
    nextCoordinate = candidate.coordinate;
    coordinateAdded = candidate.coordinate;
    filledLabels.push('坐标');
  }

  let nextCategory = current.category;
  const incomingCategory = candidate.category?.trim();
  if (!current.category.trim() && incomingCategory) {
    nextCategory = incomingCategory.slice(0, 64);
    filledLabels.push('类型');
  }

  const baseTags = normalizeTagList(current.tags);
  const mergedTags = normalizeTagList([...baseTags, ...(candidate.tags ?? [])]);
  if (mergedTags.length > baseTags.length) {
    filledLabels.push('标签');
  }

  let nextNote = current.note;
  const incomingNote = candidate.note?.trim();
  if (!current.note.trim() && incomingNote) {
    nextNote = incomingNote.slice(0, MAX_NOTE_LENGTH);
    filledLabels.push('备注');
  }

  const nextLinks: LinkItem[] = [...current.links];
  const safeUrl = candidate.linkUrl ? sanitizeExternalUrl(candidate.linkUrl) : null;
  if (
    safeUrl &&
    nextLinks.length < MAX_PLACE_LINKS &&
    !nextLinks.some((item) => item.url === safeUrl)
  ) {
    nextLinks.push({
      url: safeUrl,
      title: candidate.linkTitle?.trim() || null,
    });
    filledLabels.push('链接');
  }

  return {
    next: {
      name: nextName,
      address: nextAddress,
      coordinate: nextCoordinate,
      category: nextCategory,
      tags: mergedTags,
      note: nextNote,
      links: nextLinks,
    },
    coordinateAdded,
    filledLabels,
  };
}

export interface DuplicateMergeDraft {
  note: string;
  transportNote?: string;
  links: readonly LinkItem[];
  tags: readonly string[];
}

export interface DuplicateMergePatchResult {
  patch: PlacePatchPayload;
  hasChanges: boolean;
  appendedNote: boolean;
  appendedTransportNote: boolean;
  addedLinks: number;
  addedTags: number;
}

function appendNoteNonDestructive(existing: string | null | undefined, incoming: string): string | null {
  const base = (existing ?? '').trim();
  const addition = incoming.trim();
  if (!addition) return base || null;
  if (!base) return addition.slice(0, MAX_NOTE_LENGTH);
  if (base === addition || base.includes(addition)) return base;
  const combined = `${base}\n\n${addition}`;
  return combined.length > MAX_NOTE_LENGTH ? combined.slice(0, MAX_NOTE_LENGTH) : combined;
}

/**
 * Build a strictly additive PATCH payload for LOOP-01 duplicate merge.
 * Never overwrites existing notes, links, or tags.
 */
export function buildDuplicateMergePatch(
  existing: Pick<PlaceDetail, 'note' | 'transportNote' | 'links' | 'tags'>,
  draft: DuplicateMergeDraft,
): DuplicateMergePatchResult {
  const patch: PlacePatchPayload = {};
  let hasChanges = false;

  const mergedNote = appendNoteNonDestructive(existing.note, draft.note);
  const appendedNote = mergedNote !== ((existing.note ?? '').trim() || null);
  if (appendedNote) {
    patch.note = mergedNote;
    hasChanges = true;
  }

  const mergedTransport = appendNoteNonDestructive(
    existing.transportNote,
    draft.transportNote ?? '',
  );
  const appendedTransportNote = mergedTransport !== ((existing.transportNote ?? '').trim() || null);
  if (appendedTransportNote) {
    patch.transportNote = mergedTransport;
    hasChanges = true;
  }

  const existingLinks = existing.links ?? [];
  const seenUrls = new Set(existingLinks.map((lk) => lk.url.trim()));
  const mergedLinks: LinkItem[] = [...existingLinks];
  let addedLinks = 0;
  for (const candidate of draft.links) {
    if (mergedLinks.length >= MAX_PLACE_LINKS) break;
    const safeUrl = sanitizeExternalUrl(candidate.url);
    if (!safeUrl || seenUrls.has(safeUrl)) continue;
    seenUrls.add(safeUrl);
    mergedLinks.push({
      url: safeUrl,
      title: candidate.title?.trim() || null,
    });
    addedLinks += 1;
  }
  if (addedLinks > 0) {
    patch.links = mergedLinks;
    hasChanges = true;
  }

  const existingTags = normalizeTagList(existing.tags ?? []);
  const existingTagSet = new Set(existingTags);
  const mergedTags = [...existingTags];
  let addedTags = 0;
  for (const tag of normalizeTagList(draft.tags)) {
    if (mergedTags.length >= MAX_PLACE_TAGS) break;
    if (existingTagSet.has(tag)) continue;
    existingTagSet.add(tag);
    mergedTags.push(tag);
    addedTags += 1;
  }
  if (addedTags > 0) {
    patch.tags = mergedTags;
    hasChanges = true;
  }

  return {
    patch,
    hasChanges,
    appendedNote,
    appendedTransportNote,
    addedLinks,
    addedTags,
  };
}

export interface DuplicateMergeExecutionResult {
  place: PlaceDetail;
  summary: string;
  uploadedCount: number;
  failedCount: number;
  overflowCount: number;
  hasTextChanges: boolean;
}

export async function mergeDraftIntoExistingPlace(
  targetPlaceId: string,
  draft: DuplicateMergeDraft,
  files: readonly File[],
  client: Pick<typeof api, 'getPlace' | 'updatePlace' | 'uploadPlaceImage'> = api,
): Promise<DuplicateMergeExecutionResult> {
  const existing = await client.getPlace(targetPlaceId);
  const { patch, hasChanges } = buildDuplicateMergePatch(existing, draft);

  if (hasChanges) {
    await client.updatePlace(existing.id, patch);
  }

  const existingImages = existing.images?.length ?? 0;
  const remainingSlots = Math.max(0, MAX_PLACE_IMAGES - existingImages);
  const toUpload = files.slice(0, remainingSlots);
  const overflowCount = Math.max(0, files.length - toUpload.length);

  let uploadedCount = 0;
  let failedCount = 0;
  for (const file of toUpload) {
    try {
      await client.uploadPlaceImage(existing.id, file);
      uploadedCount += 1;
    } catch {
      failedCount += 1;
    }
  }

  const refreshed = await client.getPlace(existing.id);

  let summary: string;
  if (files.length === 0) {
    summary = hasChanges
      ? `已将补充内容合并到「${refreshed.name}」`
      : `「${refreshed.name}」已包含相同信息，未作改动`;
  } else if (failedCount > 0 && overflowCount > 0) {
    summary = `已合并补充到「${refreshed.name}」；图片成功 ${uploadedCount} 张、失败 ${failedCount} 张，另有 ${overflowCount} 张因已达 ${MAX_PLACE_IMAGES} 张上限未上传`;
  } else if (failedCount > 0) {
    summary = `已合并补充到「${refreshed.name}」；图片成功 ${uploadedCount} 张，失败 ${failedCount} 张`;
  } else if (overflowCount > 0 && uploadedCount > 0) {
    summary = `已合并补充到「${refreshed.name}」；追加上传 ${uploadedCount} 张参考图，另有 ${overflowCount} 张因每地最多 ${MAX_PLACE_IMAGES} 张上限未上传`;
  } else if (overflowCount > 0) {
    summary = `已合并补充到「${refreshed.name}」；该地点已有 ${MAX_PLACE_IMAGES} 张参考图，${overflowCount} 张新图片未上传`;
  } else {
    summary = `已合并补充到「${refreshed.name}」，并追加 ${uploadedCount} 张参考图`;
  }

  return {
    place: refreshed,
    summary,
    uploadedCount,
    failedCount,
    overflowCount,
    hasTextChanges: hasChanges,
  };
}

function isValidAccessInfoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = match[3] ? Number(match[3]) : 1;
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return false;
  if (match[3]) {
    if (day < 1 || day > 31) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }
  return true;
}

function getTodayDateString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getCurrentMonthString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, idx) => item === right[idx]);
}

export interface PlaceFormInitialCoord {
  coordinate: CoordinateInput;
  amapDisplay?: { lng: number; lat: number };
  triggerReverseGeocode?: boolean;
}

interface PendingImage {
  id: string;
  file: File;
  previewUrl: string;
  status: 'queued' | 'uploading' | 'done' | 'error';
  error?: string;
}

interface PlaceFormSheetProps {
  mode: 'create' | 'edit';
  editingPlace: PlaceDetail | null;
  isMobile: boolean;
  mapConfig: MapConfig | null;
  availableCategories: string[];
  availableTags?: string[];
  pickedCoordinate: PlaceFormInitialCoord | null;
  initialPrefill?: MobileAddDraftPrefill | null;
  pickMode: boolean;
  onStartPickMode: () => void;
  onStopPickMode: () => void;
  onPreviewPoiCoord: (amapLng: number, amapLat: number) => void;
  onInspectExistingPlace: (placeId: string) => void;
  onDeletePlace: (place: PlaceDetail) => Promise<void>;
  onSaved: (
    place: PlaceDetail,
    options: { imageSummary?: string; isNew: boolean },
  ) => void;
  onOpenBatchGuideImport?: () => void;
  onClose: () => void;
}

const EDIT_HEADER_BLUR_HEIGHT = 140;
const EDIT_HEADER_BLUR_MASK = `data:image/svg+xml,${encodeURIComponent(`
  <svg xmlns="http://www.w3.org/2000/svg" width="2" height="${EDIT_HEADER_BLUR_HEIGHT}">
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="100%">
      <stop offset="0%" stop-color="white"/>
      <stop offset="30%" stop-color="white"/>
      <stop offset="70%" stop-color="white" stop-opacity="0"/>
    </linearGradient>
    <rect width="2" height="${EDIT_HEADER_BLUR_HEIGHT}" fill="url(#fade)"/>
  </svg>
`)}`;

function EditHeaderBlur() {
  const filterId = `edit-header-blur-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  // Mix into the original backdrop before the filter bounds can clip the blur.
  return (
    <>
      <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
        <filter
          id={filterId}
          x="0"
          y="0"
          width="100vw"
          height={EDIT_HEADER_BLUR_HEIGHT}
          filterUnits="userSpaceOnUse"
          primitiveUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur in="SourceGraphic" stdDeviation="12" edgeMode="duplicate" result="blurred" />
          <feColorMatrix in="blurred" type="saturate" values="1.45" result="frost" />
          <feImage
            href={EDIT_HEADER_BLUR_MASK}
            x="0"
            y="0"
            width="100vw"
            height={EDIT_HEADER_BLUR_HEIGHT}
            preserveAspectRatio="none"
            result="fadeMask"
          />
          <feComposite in="frost" in2="fadeMask" operator="in" result="faded" />
          <feMerge>
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="faded" />
          </feMerge>
        </filter>
      </svg>
      <span
        className="am-form-mobile-frost"
        style={{ height: EDIT_HEADER_BLUR_HEIGHT, backdropFilter: `url(#${filterId})` }}
        aria-hidden="true"
      />
    </>
  );
}

export function PlaceFormSheet({
  mode,
  editingPlace,
  isMobile,
  mapConfig,
  availableCategories,
  availableTags = [],
  pickedCoordinate,
  initialPrefill,
  pickMode,
  onStartPickMode,
  onStopPickMode,
  onPreviewPoiCoord,
  onInspectExistingPlace,
  onDeletePlace,
  onSaved,
  onOpenBatchGuideImport,
  onClose,
}: PlaceFormSheetProps) {
  const canSearchPoi = Boolean(mapConfig?.placeSearchAvailable);
  const initialHasCoord = Boolean(
    editingPlace || pickedCoordinate || initialPrefill?.coordinate,
  );
  const [locateTab, setLocateTab] = useState<'poi' | 'pin'>(
    mode === 'edit' || initialHasCoord || !canSearchPoi ? 'pin' : 'poi',
  );
  const effectiveLocateTab: 'poi' | 'pin' = canSearchPoi ? locateTab : 'pin';

  const initialAccessStatus: AccessStatus = editingPlace?.accessStatus ?? 'unknown';
  const initialDateMerged = useMemo(
    () =>
      mode === 'create'
        ? applyPhotoDateToDraft({
            accessStatus: initialAccessStatus,
            accessInfoDate: '',
            note: initialPrefill?.note ?? '',
            capturedAt: initialPrefill?.capturedDate,
          })
        : {
            accessInfoDate: editingPlace?.accessInfoDate ?? '',
            note: editingPlace?.note ?? '',
          },
    // Run once for initial defaults on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Core fields
  const [name, setName] = useState(editingPlace?.name ?? initialPrefill?.name ?? '');
  const [coordinate, setCoordinate] = useState<CoordinateInput | null>(
    editingPlace
      ? editingPlace.coordinate
      : pickedCoordinate?.coordinate ?? initialPrefill?.coordinate ?? null,
  );
  const [address, setAddress] = useState(editingPlace?.address ?? initialPrefill?.address ?? '');
  const [province, setProvince] = useState<string | null>(
    editingPlace?.province ?? initialPrefill?.province ?? null,
  );
  const [city, setCity] = useState<string | null>(
    editingPlace?.city ?? initialPrefill?.city ?? null,
  );
  const [district, setDistrict] = useState<string | null>(
    editingPlace?.district ?? initialPrefill?.district ?? null,
  );
  const [adcode, setAdcode] = useState<string | null>(
    editingPlace?.adcode ?? initialPrefill?.adcode ?? null,
  );
  const [category, setCategory] = useState(editingPlace?.category ?? initialPrefill?.category ?? '');
  const [customCategoryMode, setCustomCategoryMode] = useState(false);
  const [tags, setTags] = useState<string[]>(() =>
    normalizeTagList(editingPlace?.tags ?? initialPrefill?.tags ?? []),
  );
  const [tagsExpanded, setTagsExpanded] = useState<boolean>(() =>
    Boolean((editingPlace?.tags?.length ?? 0) > 0 || (initialPrefill?.tags?.length ?? 0) > 0),
  );
  const [customTagInput, setCustomTagInput] = useState('');
  const [status, setStatus] = useState<PlaceStatus>(editingPlace?.status ?? 'want_to_go');
  const [accessStatus, setAccessStatus] = useState<AccessStatus>(initialAccessStatus);
  const [accessInfoDate, setAccessInfoDate] = useState(initialDateMerged.accessInfoDate);
  const [capturedPhotoDate, setCapturedPhotoDate] = useState<string | null>(
    mode === 'create' ? initialPrefill?.capturedDate ?? null : null,
  );
  const [note, setNote] = useState(initialDateMerged.note);
  const [transportNote, setTransportNote] = useState(editingPlace?.transportNote ?? '');
  const [links, setLinks] = useState<LinkItem[]>(
    editingPlace?.links ??
      (initialPrefill?.linkUrl
        ? [{ url: initialPrefill.linkUrl, title: initialPrefill.linkTitle ?? null }]
        : []),
  );

  // Pure-local coordinate & photo EXIF intake (NEED-01)
  const [coordInputText, setCoordInputText] = useState('');
  const [coordSystem, setCoordSystem] = useState<CoordinateInputSystem>('WGS84');
  const [coordSwap, setCoordSwap] = useState(false);
  const [readingExifPhoto, setReadingExifPhoto] = useState(false);
  const [photoIntakeNotice, setPhotoIntakeNotice] = useState<{
    text: string;
    tone: 'ok' | 'info' | 'warn';
  } | null>(() =>
    mode === 'create' && initialPrefill?.photoNotice
      ? {
          text: initialPrefill.photoNotice,
          tone: initialPrefill.coordinate ? 'ok' : 'info',
        }
      : null,
  );
  const exifPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const parsedCoordInput = useMemo(() => {
    const raw = coordInputText.trim();
    if (!raw) return null;
    return parseCoordinateText(raw, { sourceSystem: coordSystem, swap: coordSwap });
  }, [coordInputText, coordSystem, coordSwap]);

  // Desktop quick link / share snippet intake (pure local parse + explicit online parse click)
  const [quickIntakeText, setQuickIntakeText] = useState(
    mode === 'create' && !isMobile ? initialPrefill?.sourceRawText ?? '' : '',
  );
  const [quickOnlineParsing, setQuickOnlineParsing] = useState(false);
  const [quickIntakeNotice, setQuickIntakeNotice] = useState<{
    text: string;
    tone: 'ok' | 'info' | 'error';
  } | null>(null);
  const quickIntakeAbortRef = useRef<AbortController | null>(null);

  const quickIntakeLocal = useMemo(
    () => (mode === 'create' && !isMobile ? parseDesktopIntakeLocally(quickIntakeText) : null),
    [mode, isMobile, quickIntakeText],
  );

  // Share text extraction (strictly explicit user click, never auto-fetch)
  const [shareText, setShareText] = useState(
    mode === 'create' ? initialPrefill?.sourceRawText ?? '' : '',
  );
  const [highlightLinkExtract, setHighlightLinkExtract] = useState(
    Boolean(mode === 'create' && initialPrefill?.highlightOnlineParse),
  );
  const [extracting, setExtracting] = useState(false);
  const [extractFallback, setExtractFallback] = useState<string | null>(null);
  const [extractMessage, setExtractMessage] = useState<string | null>(null);
  const [manualUrl, setManualUrl] = useState('');
  const [manualTitle, setManualTitle] = useState('');
  const [showManualLink, setShowManualLink] = useState(false);

  // POI search state
  const [poiQuery, setPoiQuery] = useState('');
  const [poiRegion, setPoiRegion] = useState('');
  const [poiResults, setPoiResults] = useState<Poi[]>([]);
  const [poiPage, setPoiPage] = useState(1);
  const [poiHasMore, setPoiHasMore] = useState(false);
  const [poiLoading, setPoiLoading] = useState(false);
  const [poiError, setPoiError] = useState<string | null>(null);
  const [selectedPoiId, setSelectedPoiId] = useState<string | null>(null);
  const poiAbortRef = useRef<AbortController | null>(null);

  // Reverse geocode independent state
  const [regeoStatus, setRegeoStatus] = useState<'idle' | 'loading' | 'ok' | 'empty' | 'error'>(
    'idle',
  );
  const [regeoMessage, setRegeoMessage] = useState<string | null>(null);
  const regeoAbortRef = useRef<AbortController | null>(null);

  // Duplicates check & LOOP-01 merge state
  const [duplicates, setDuplicates] = useState<NearbyPlace[]>([]);
  const [duplicatesRadius, setDuplicatesRadius] = useState<number>(
    mapConfig?.duplicateRadiusMeters ?? 250,
  );
  const [duplicatesDismissed, setDuplicatesDismissed] = useState(false);
  const [mergingTargetId, setMergingTargetId] = useState<string | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const dupAbortRef = useRef<AbortController | null>(null);

  // Queued images for create mode (uploaded independently after place is saved)
  const [pendingImages, setPendingImages] = useState<PendingImage[]>(() => {
    if (mode !== 'create' || !initialPrefill?.initialFiles?.length) return [];
    return initialPrefill.initialFiles.slice(0, MAX_PLACE_IMAGES).map((file, idx) => ({
      id: `prefill-${Date.now()}-${idx}`,
      file,
      previewUrl: URL.createObjectURL(file),
      status: 'queued',
    }));
  });
  const pendingImagesRef = useRef<PendingImage[]>(pendingImages);
  pendingImagesRef.current = pendingImages;
  const uploadingIdsRef = useRef<Set<string>>(new Set());
  const [savedPlaceId, setSavedPlaceId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Submit state
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion();
  const dismiss = useDismissibleSheet({
    enabled: isMobile && !pickMode && !deleting,
    onClose,
    scrollRef: scrollContainerRef,
  });

  // Cleanup preview blob: URLs via live ref on unmount (CD-24)
  useEffect(() => {
    const uploadingIds = uploadingIdsRef.current;
    return () => {
      poiAbortRef.current?.abort();
      regeoAbortRef.current?.abort();
      dupAbortRef.current?.abort();
      quickIntakeAbortRef.current?.abort();
      uploadingIds.clear();
      pendingImagesRef.current.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    };
  }, []);

  const runReverseGeocode = async (coord: CoordinateInput, userTriggered = false) => {
    if (mapConfig && !mapConfig.reverseGeocodeAvailable) {
      if (userTriggered) {
        setRegeoStatus('error');
        setRegeoMessage('当前未接入高德地址反查，可手动填地址或留空直接保存');
      } else {
        setRegeoStatus('idle');
        setRegeoMessage(null);
      }
      return;
    }
    regeoAbortRef.current?.abort();
    const controller = new AbortController();
    regeoAbortRef.current = controller;
    setRegeoStatus('loading');
    setRegeoMessage('正在反查地址…');
    try {
      const res = await api.reverseGeocode(coord, controller.signal);
      if (controller.signal.aborted) return;
      if (res.address || res.city || res.district) {
        setAddress(res.address ?? '');
        setProvince(res.province);
        setCity(res.city);
        setDistrict(res.district);
        setAdcode(res.adcode);
        setRegeoStatus('ok');
        setRegeoMessage('已自动带出地址，可按需修改');
      } else {
        setRegeoStatus('empty');
        setRegeoMessage('该位置未查到标准地址，照常可直接保存');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setRegeoStatus('error');
      setRegeoMessage(`地址反查失败（${getFriendlyErrorMessage(err)}），不影响保存`);
    }
  };

  const runDuplicatesCheck = async (coord: CoordinateInput) => {
    if (mode !== 'create') return;
    dupAbortRef.current?.abort();
    const controller = new AbortController();
    dupAbortRef.current = controller;
    setDuplicatesDismissed(false);
    setMergeError(null);
    try {
      const res = await api.findDuplicates(coord, { limit: 5 }, controller.signal);
      if (controller.signal.aborted) return;
      setDuplicates(res.items);
      setDuplicatesRadius(res.radiusMeters);
    } catch {
      // Duplicate preview failure never blocks creation
    }
  };

  const applyCoordinateToForm = (
    nextCoord: CoordinateInput,
    options: {
      amapDisplay?: { lng: number; lat: number };
      triggerReverseGeocode?: boolean;
    } = {},
  ) => {
    setCoordinate(nextCoord);
    setFormError(null);
    setSelectedPoiId(null);
    setLocateTab('pin');
    const display =
      options.amapDisplay ??
      (nextCoord.coordinateSystem === 'WGS84'
        ? (() => {
            const [lng, lat] = wgs84ToGcj02Display(nextCoord.lng, nextCoord.lat);
            return { lng, lat };
          })()
        : { lng: nextCoord.lng, lat: nextCoord.lat });
    onPreviewPoiCoord(display.lng, display.lat);
    if (options.triggerReverseGeocode !== false) {
      void runReverseGeocode(nextCoord);
    }
    if (mode === 'create') {
      void runDuplicatesCheck(nextCoord);
    }
  };

  // Trigger map preview, reverse geocode, and duplicate check when mounted with prefilled coordinate.
  const prefillCoordAppliedRef = useRef(false);
  useEffect(() => {
    if (prefillCoordAppliedRef.current) return;
    if (mode !== 'create' || pickedCoordinate || !initialPrefill?.coordinate) return;
    prefillCoordAppliedRef.current = true;
    applyCoordinateToForm(initialPrefill.coordinate, {
      amapDisplay: initialPrefill.amapDisplay,
      triggerReverseGeocode: initialPrefill.triggerReverseGeocode !== false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external map pin picks into form
  const lastPickedRef = useRef<PlaceFormInitialCoord | null>(null);
  useEffect(() => {
    if (!pickedCoordinate || pickedCoordinate === lastPickedRef.current) return;
    lastPickedRef.current = pickedCoordinate;
    setCoordinate(pickedCoordinate.coordinate);
    setFormError(null);
    setSelectedPoiId(null);
    setLocateTab('pin');
    if (pickedCoordinate.triggerReverseGeocode !== false) {
      void runReverseGeocode(pickedCoordinate.coordinate);
    }
    if (mode === 'create') {
      void runDuplicatesCheck(pickedCoordinate.coordinate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedCoordinate, mode]);

  const handleApplyParsedCoord = () => {
    if (!parsedCoordInput) return;
    const coord: CoordinateInput = {
      lng: parsedCoordInput.lng,
      lat: parsedCoordInput.lat,
      coordinateSystem: 'WGS84',
    };
    glassHaptics.confirm();
    applyCoordinateToForm(coord, { triggerReverseGeocode: true });
    setCoordInputText('');
    setCoordSystem('WGS84');
    setCoordSwap(false);
  };

  const handleLocateFromPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReadingExifPhoto(true);
    try {
      // Inspect raw original bytes BEFORE any compression or canvas resize.
      const exif = await inspectPhotoExif(file);
      const noticeText = buildPhotoExifNotice(exif);

      if (exif?.capturedAt) {
        setCapturedPhotoDate(exif.capturedAt);
        const applied = applyPhotoDateToDraft({
          accessStatus,
          accessInfoDate,
          note,
          capturedAt: exif.capturedAt,
        });
        setAccessInfoDate(applied.accessInfoDate);
        setNote(applied.note);
      }

      let coverLimitNote = '';
      if (mode === 'create') {
        if (pendingImagesRef.current.length < MAX_PLACE_IMAGES) {
          const coverItem: PendingImage = {
            id: `exif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            file,
            previewUrl: URL.createObjectURL(file),
            status: 'queued',
          };
          // Prepend so the chosen photo becomes the cover image.
          setPendingImages((prev) =>
            prev.length < MAX_PLACE_IMAGES ? [coverItem, ...prev] : prev,
          );
        } else {
          coverLimitNote = `（待上传列表已满 ${MAX_PLACE_IMAGES} 张，未重复添加封面）`;
        }
      }

      if (exif?.gps) {
        glassHaptics.confirm();
        applyCoordinateToForm(exif.gps, { triggerReverseGeocode: true });
        setPhotoIntakeNotice({ text: `${noticeText}${coverLimitNote}`, tone: 'ok' });
      } else {
        glassHaptics.selection();
        setPhotoIntakeNotice({ text: `${noticeText}${coverLimitNote}`, tone: 'info' });
      }
    } finally {
      setReadingExifPhoto(false);
    }
  };

  // POI search executor
  const handlePoiSearch = async (nextPage = 1) => {
    const trimmed = poiQuery.trim();
    if (!trimmed) return;
    poiAbortRef.current?.abort();
    const controller = new AbortController();
    poiAbortRef.current = controller;
    setPoiLoading(true);
    setPoiError(null);
    try {
      const res = await api.searchPoi(
        {
          q: trimmed,
          region: poiRegion.trim() || undefined,
          page: nextPage,
          pageSize: 10,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setPoiResults((prev) => (nextPage === 1 ? res.items : [...prev, ...res.items]));
      setPoiPage(res.page);
      setPoiHasMore(res.hasMore);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPoiError(getFriendlyErrorMessage(err, '高德 POI 搜索失败，可改用地图落针'));
    } finally {
      setPoiLoading(false);
    }
  };

  const handleSelectPoi = (poi: Poi) => {
    setSelectedPoiId(poi.providerId);
    if (!name.trim() || mode === 'create') {
      setName(poi.name);
    }
    setCoordinate(poi.coordinate);
    setFormError(null);
    setAddress(poi.address ?? '');
    setProvince(poi.province);
    setCity(poi.city);
    setDistrict(poi.district);
    setAdcode(poi.adcode);
    setRegeoStatus('ok');
    setRegeoMessage('已从高德 POI 填入地址和坐标');
    onPreviewPoiCoord(poi.amapCoordinate.lng, poi.amapCoordinate.lat);
    if (mode === 'create') {
      void runDuplicatesCheck(poi.coordinate);
    }
  };

  const handleMergeIntoExisting = async (dup: NearbyPlace) => {
    if (mergingTargetId || saving || confirmDelete) return;
    setMergingTargetId(dup.id);
    setMergeError(null);
    setFormError(null);
    try {
      const queuedFiles = pendingImages
        .filter((img) => img.status !== 'done')
        .map((img) => img.file);
      const result = await mergeDraftIntoExistingPlace(
        dup.id,
        {
          note,
          transportNote,
          links,
          tags,
        },
        queuedFiles,
      );
      glassHaptics.confirm();
      onSaved(result.place, { isNew: false, imageSummary: result.summary });
      onClose();
    } catch (err) {
      glassHaptics.reject();
      setMergeError(getFriendlyErrorMessage(err, `合并到「${dup.name}」失败，请稍后重试`));
    } finally {
      setMergingTargetId(null);
    }
  };

  const applyIntakeCandidateToForm = (
    candidate: DesktopIntakeCandidate,
    sourceLabel: 'local' | 'online',
    options: { aiEnhanced?: boolean } = {},
  ) => {
    const merged = mergeIntakeFieldsIntoForm(
      {
        name,
        address,
        coordinate,
        category,
        tags,
        note,
        links,
      },
      candidate,
    );

    setName(merged.next.name);
    setAddress(merged.next.address);
    setCategory(merged.next.category);
    setTags(merged.next.tags);
    if (merged.next.tags.length > 0) setTagsExpanded(true);
    setNote(merged.next.note);
    setLinks(merged.next.links);
    if (merged.coordinateAdded) {
      applyCoordinateToForm(merged.coordinateAdded, {
        triggerReverseGeocode: !merged.next.address.trim(),
      });
    }

    if (sourceLabel === 'online') {
      if (options.aiEnhanced === false) {
        setQuickIntakeNotice({
          text:
            merged.filledLabels.length > 0
              ? `未能联网获取网页详情，已按本地结果填入：${merged.filledLabels.join('、')}`
              : '未能联网获取网页详情，已保留本地提取结果',
          tone: 'info',
        });
      } else if (merged.filledLabels.length > 0) {
        setQuickIntakeNotice({
          text: `联网识别完成，已补充：${merged.filledLabels.join('、')}`,
          tone: 'ok',
        });
      } else {
        setQuickIntakeNotice({
          text: '联网识别完成，表单对应项已有内容，未覆盖',
          tone: 'info',
        });
      }
      return;
    }

    if (merged.filledLabels.length > 0) {
      setQuickIntakeNotice({
        text: `已本地填入：${merged.filledLabels.join('、')}`,
        tone: 'ok',
      });
    } else {
      setQuickIntakeNotice({
        text: '表单对应项已有内容，未覆盖',
        tone: 'info',
      });
    }
  };

  const handleApplyLocalIntake = () => {
    if (!quickIntakeLocal || !quickIntakeLocal.hasExtractableFields) return;
    glassHaptics.confirm();
    applyIntakeCandidateToForm(
      {
        name: quickIntakeLocal.parsed.suggestedName || quickIntakeLocal.parsed.title,
        address: quickIntakeLocal.parsed.suggestedAddress,
        coordinate: quickIntakeLocal.coordinate,
        category: quickIntakeLocal.parsed.suggestedCategory,
        tags: quickIntakeLocal.parsed.suggestedTags,
        note: quickIntakeLocal.parsed.suggestedNote,
        linkUrl: quickIntakeLocal.parsed.url,
        linkTitle: quickIntakeLocal.parsed.title,
      },
      'local',
    );
  };

  const handleCancelOnlineIntake = () => {
    quickIntakeAbortRef.current?.abort();
    quickIntakeAbortRef.current = null;
    setQuickOnlineParsing(false);
    setQuickIntakeNotice({ text: '已取消联网识别', tone: 'info' });
  };

  const handleRunOnlineIntake = async () => {
    const trimmed = quickIntakeText.trim();
    if (!trimmed || quickOnlineParsing) return;
    quickIntakeAbortRef.current?.abort();
    const controller = new AbortController();
    quickIntakeAbortRef.current = controller;
    setQuickOnlineParsing(true);
    setQuickIntakeNotice(null);
    setHighlightLinkExtract(false);
    try {
      const result = await api.parseLink(trimmed, controller.signal);
      if (controller.signal.aborted) return;
      const fallbackCoord = quickIntakeLocal?.coordinate ?? null;
      glassHaptics.confirm();
      applyIntakeCandidateToForm(
        {
          name: result.suggestedName || result.title,
          address: result.suggestedAddress,
          coordinate: fallbackCoord,
          category: result.suggestedCategory,
          tags: result.suggestedTags,
          note: result.suggestedNote,
          linkUrl: result.url,
          linkTitle: result.title,
        },
        'online',
        { aiEnhanced: result.aiEnhanced },
      );
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      glassHaptics.reject();
      setQuickIntakeNotice({
        text: `联网识别失败（${getFriendlyErrorMessage(err, '请检查网络后重试')}），本地提取结果不受影响`,
        tone: 'error',
      });
    } finally {
      if (quickIntakeAbortRef.current === controller) {
        quickIntakeAbortRef.current = null;
        setQuickOnlineParsing(false);
      }
    }
  };

  const handleExtractShareText = async () => {
    const trimmed = shareText.trim();
    if (!trimmed || extracting) return;
    setExtracting(true);
    setExtractFallback(null);
    setExtractMessage(null);
    setHighlightLinkExtract(false);
    try {
      const res = await api.extractLink(trimmed);
      if (res.link) {
        setLinks((prev) => {
          if (prev.some((l) => l.url === res.link?.url)) return prev;
          return [...prev, res.link!];
        });
        setShareText('');
        glassHaptics.confirm();
        setExtractMessage(
          res.link.title ? `已提取链接：${res.link.title}` : '已提取链接并加入列表',
        );
      } else {
        setExtractFallback(res.fallbackNote ?? trimmed);
        glassHaptics.reject();
        setExtractMessage('没有识别到链接');
      }
    } catch (err) {
      setExtractFallback(trimmed);
      glassHaptics.reject();
      setExtractMessage(`链接提取失败（${getFriendlyErrorMessage(err)}），可将原文放入备注`);
    } finally {
      setExtracting(false);
    }
  };

  const handlePutFallbackIntoNote = () => {
    if (!extractFallback) return;
    setNote((prev) => (prev.trim() ? `${prev.trim()}\n${extractFallback}` : extractFallback));
    setShareText('');
    setExtractFallback(null);
    setExtractMessage('已将整段分享文案放入地点备注');
  };

  const handleAddManualLink = () => {
    const url = manualUrl.trim();
    if (!url) return;
    const safeUrl = sanitizeExternalUrl(url);
    if (!safeUrl) {
      setExtractMessage('请输入合法的 http:// 或 https:// 网址');
      return;
    }
    setLinks((prev) => [...prev, { url: safeUrl, title: manualTitle.trim() || null }]);
    setManualUrl('');
    setManualTitle('');
    setShowManualLink(false);
    setExtractMessage(null);
  };

  const handleAddCustomTags = () => {
    if (!customTagInput.trim()) return;
    glassHaptics.selection();
    setTags((prev) => addCustomTags(prev, customTagInput));
    setCustomTagInput('');
  };

  const handleQueueImages = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    const slots = Math.max(0, MAX_PLACE_IMAGES - pendingImages.length);
    const chosen = files.slice(0, slots);
    const nextItems: PendingImage[] = chosen.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      status: 'queued',
    }));
    setPendingImages((prev) => [...prev, ...nextItems]);
  };

  const uploadSinglePending = async (placeId: string, itemId: string, file: File) => {
    if (uploadingIdsRef.current.has(itemId)) return false;
    uploadingIdsRef.current.add(itemId);
    setPendingImages((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, status: 'uploading', error: undefined } : it)),
    );
    try {
      await api.uploadPlaceImage(placeId, file);
      setPendingImages((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, status: 'done' } : it)),
      );
      return true;
    } catch (err) {
      const friendly = getFriendlyErrorMessage(err, '图片上传失败');
      setFormError(friendly);
      setPendingImages((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? { ...it, status: 'error', error: friendly }
            : it,
        ),
      );
      return false;
    } finally {
      uploadingIdsRef.current.delete(itemId);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || confirmDelete || mergingTargetId) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      glassHaptics.reject();
      setFormError('请先填写地点名称');
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (!coordinate) {
      glassHaptics.reject();
      setFormError(
        canSearchPoi ? '请先搜索地点或通过地图落针确定位置' : '请先在地图上点选落针确定位置',
      );
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const cleanDate = accessInfoDate.trim();
    if (accessStatus !== 'unknown' && cleanDate && !isValidAccessInfoDate(cleanDate)) {
      glassHaptics.reject();
      setFormError('情报时间请填写有效公历日期（YYYY-MM 或 YYYY-MM-DD，如 2026-12）');
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSaving(true);
    setFormError(null);

    try {
      const normalizedTags = normalizeTagList(tags);

      if (mode === 'create') {
        // Step 1: Save place immediately (name + coordinate + optional fields)
        const payload: PlaceCreatePayload = {
          name: trimmedName,
          coordinate,
          address: address.trim() || null,
          province: province || null,
          city: city || null,
          district: district || null,
          adcode: adcode || null,
          category: category.trim() || null,
          additionalCategories: [],
          tags: normalizedTags,
          status,
          accessStatus,
          accessInfoDate: accessStatus === 'unknown' ? null : cleanDate || null,
          note: note.trim() || null,
          transportNote: transportNote.trim() || null,
          links,
        };

        const created = await api.createPlace(payload);
        setSavedPlaceId(created.id);

        // Step 2: Independently upload queued images with per-image feedback
        const queued = pendingImages.filter((img) => img.status !== 'done');
        if (queued.length > 0) {
          let okCount = 0;
          let failCount = 0;
          for (const item of queued) {
            const ok = await uploadSinglePending(created.id, item.id, item.file);
            if (ok) okCount += 1;
            else failCount += 1;
          }
          const refreshed = await api.getPlace(created.id);
          if (failCount > 0) {
            glassHaptics.confirm();
            // Keep sheet open briefly so user sees failed image feedback & retry button,
            // while immediately reflecting the saved place on map.
            onSaved(refreshed, {
              isNew: true,
              imageSummary: `地点已保存；图片成功 ${okCount} 张，失败 ${failCount} 张`,
            });
            setSaving(false);
            return;
          }
          glassHaptics.confirm();
          onSaved(refreshed, {
            isNew: true,
            imageSummary: `地点已保存，并上传 ${okCount} 张参考图`,
          });
          onClose();
        } else {
          glassHaptics.confirm();
          onSaved(created, { isNew: true });
          onClose();
        }
      } else if (editingPlace) {
        const patch: PlacePatchPayload = {};
        if (trimmedName !== editingPlace.name) patch.name = trimmedName;
        if (
          coordinate.lng !== editingPlace.coordinate.lng ||
          coordinate.lat !== editingPlace.coordinate.lat ||
          coordinate.coordinateSystem !== editingPlace.coordinate.coordinateSystem
        ) {
          patch.coordinate = coordinate;
        }
        const nextAddr = address.trim() || null;
        if (nextAddr !== editingPlace.address) patch.address = nextAddr;
        if (province !== editingPlace.province) patch.province = province;
        if (city !== editingPlace.city) patch.city = city;
        if (district !== editingPlace.district) patch.district = district;
        if (adcode !== editingPlace.adcode) patch.adcode = adcode;
        const nextCat = category.trim() || null;
        if (nextCat !== editingPlace.category) patch.category = nextCat;
        if (!arraysEqual(normalizedTags, editingPlace.tags ?? [])) {
          patch.tags = normalizedTags;
        }
        if (status !== editingPlace.status) patch.status = status;
        if (accessStatus !== editingPlace.accessStatus) patch.accessStatus = accessStatus;
        const nextDate = accessStatus === 'unknown' ? null : cleanDate || null;
        if (nextDate !== editingPlace.accessInfoDate) patch.accessInfoDate = nextDate;
        const nextNote = note.trim() || null;
        if (nextNote !== editingPlace.note) patch.note = nextNote;
        const nextTransport = transportNote.trim() || null;
        if (nextTransport !== editingPlace.transportNote) patch.transportNote = nextTransport;
        patch.links = links;

        const updated = await api.updatePlace(editingPlace.id, patch);
        glassHaptics.confirm();
        onSaved(updated, { isNew: false });
        onClose();
      }
    } catch (err) {
      glassHaptics.reject();
      setFormError(getFriendlyErrorMessage(err, '保存地点失败，请稍后重试'));
    } finally {
      setSaving(false);
    }
  };

  async function handleConfirmDelete() {
    if (!editingPlace || deleting || saving) return;
    setDeleting(true);
    try {
      await onDeletePlace(editingPlace);
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  const mergedCategories = Array.from(
    new Set([...DEFAULT_CATEGORIES, ...availableCategories]),
  );
  const selectableTags = useMemo(
    () => normalizeTagList([...PRESET_SCENE_TAGS, ...availableTags, ...tags]),
    [availableTags, tags],
  );

  // On mobile, minimize sheet while actively picking a pin on the map
  if (isMobile && pickMode) {
    return null;
  }

  const hasFadingHeader = isMobile && mode === 'edit';
  const hasSvgHeaderBlur = hasFadingHeader && supportsChromiumBackdropSvg();
  const saveDisabled = saving || confirmDelete || Boolean(savedPlaceId) || Boolean(mergingTargetId);
  const mobileHeader = isMobile && (
    <>
      <button
        className="v14-sheet-grabber am-form-grabber"
        aria-label={mode === 'create' ? '收起添加地点' : '收起编辑地点'}
        {...dismiss.grabberProps}
      >
        <span className="am-grabber-bar" aria-hidden="true" />
      </button>
      <div className="am-form-mobile-head v14-sheet-drag-header" {...dismiss.headerProps}>
        <button
          type="button"
          className="am-circle-close"
          data-glass-tier="dew"
          onClick={onClose}
          disabled={deleting}
          aria-label="返回"
        >
          <ChevronLeft size={19} strokeWidth={2.2} />
        </button>
        <h2 className="am-form-mobile-title">{mode === 'create' ? '添加地点' : '编辑地点'}</h2>
        <button
          type="submit"
          className="am-circle-confirm"
          disabled={saveDisabled}
          aria-label={mode === 'create' ? '保存地点' : '保存修改'}
          title={mode === 'create' ? '保存地点' : '保存修改'}
        >
          {saving ? <span className="ya-breathe" /> : <Check size={19} strokeWidth={2.5} />}
        </button>
      </div>
    </>
  );

  const formInner = (
    <>
      <form className={`form-body${hasFadingHeader ? ' has-fading-header' : ''}`} onSubmit={handleSubmit}>
        {isMobile ? (
          hasFadingHeader ? (
            <div className={`am-form-mobile-top${hasSvgHeaderBlur ? ' has-svg-blur' : ''}`}>
              {hasSvgHeaderBlur && <EditHeaderBlur />}
              {mobileHeader}
            </div>
          ) : mobileHeader
        ) : (
          <div className="form-head">
            <div>
              <h2 className="form-title">{mode === 'create' ? '添加地点' : '编辑地点'}</h2>
            </div>
            <button type="button" className="ya-icon-btn" onClick={onClose} aria-label="关闭表单">
              <X size={18} strokeWidth={1.75} />
            </button>
          </div>
        )}

        <div className="form-scroll" ref={scrollContainerRef}>
          {mode === 'create' && onOpenBatchGuideImport && (
            <button
              type="button"
              className="v13-cw-entry-btn"
              onClick={() => {
                glassHaptics.selection();
                onOpenBatchGuideImport();
              }}
            >
              <span className="v13-cw-entry-ico" aria-hidden="true">
                <ListChecks size={17} strokeWidth={2} />
              </span>
              <span className="v13-cw-entry-copy">
                <span className="v13-cw-entry-title">整篇攻略批量拆店 · 地点清单</span>
                <span className="v13-cw-entry-sub">导入 AI 整理的地点，或继续核对待确认清单</span>
              </span>
            </button>
          )}
          {mode === 'create' && !isMobile && (
            <section className="v13-desktop-intake" aria-label="粘贴链接或分享文案智能识别">
              <div className="v13-desktop-intake-head">
                <span className="v13-desktop-intake-title">
                  <Link2 size={14} strokeWidth={2} aria-hidden="true" />
                  <span>粘贴链接 / 分享文案</span>
                </span>
                <span className="v13-desktop-intake-privacy">仅本地提取，联网需手动点击</span>
              </div>
              <textarea
                className="ya-textarea v13-desktop-intake-input"
                placeholder="粘贴小红书、大众点评或高德分享文案 / 网址…"
                aria-label="粘贴链接或分享文案"
                value={quickIntakeText}
                onChange={(e) => {
                  quickIntakeAbortRef.current?.abort();
                  quickIntakeAbortRef.current = null;
                  setQuickOnlineParsing(false);
                  setQuickIntakeText(e.target.value);
                  setQuickIntakeNotice(null);
                  setHighlightLinkExtract(false);
                }}
              />
              {quickIntakeLocal && (
                <div className="v13-desktop-intake-preview">
                  {quickIntakeLocal.hasExtractableFields ? (
                    <div className="v13-desktop-intake-summary">
                      <span className="v13-desktop-intake-summary-label">本地识别到：</span>
                      <span className="v13-desktop-intake-pills">
                        {quickIntakeLocal.detectedLabels.map((label) => (
                          <span key={label} className="v13-desktop-intake-pill">
                            {label}
                          </span>
                        ))}
                      </span>
                    </div>
                  ) : (
                    <div className="v13-desktop-intake-summary">
                      未从文本中提取到地点字段，可手动填写下方表单
                    </div>
                  )}

                  <div className="v13-desktop-intake-actions">
                    {quickIntakeLocal.hasExtractableFields && (
                      <button
                        type="button"
                        className="ya-btn ya-btn-secondary ya-btn-sm"
                        disabled={quickOnlineParsing}
                        onClick={handleApplyLocalIntake}
                      >
                        <Check size={13} strokeWidth={2.2} />
                        <span>填入表单</span>
                      </button>
                    )}
                    {quickIntakeLocal.hasUrl && !quickOnlineParsing && (
                      <button
                        type="button"
                        className={`ya-btn ya-btn-secondary ya-btn-sm${highlightLinkExtract ? ' v13-online-highlight' : ''}`}
                        onClick={() => void handleRunOnlineIntake()}
                      >
                        <Sparkles size={13} strokeWidth={1.9} />
                        <span>联网识别</span>
                      </button>
                    )}
                    {quickOnlineParsing && (
                      <>
                        <span className="v13-desktop-intake-loading" role="status">
                          <span className="ya-breathe" />
                          <span>正在联网识别…</span>
                        </span>
                        <button
                          type="button"
                          className="ya-btn ya-btn-ghost ya-btn-sm"
                          onClick={handleCancelOnlineIntake}
                        >
                          取消
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
              {quickIntakeNotice && (
                <div
                  className={`field-feedback ${quickIntakeNotice.tone === 'error' ? 'error' : quickIntakeNotice.tone === 'ok' ? 'ok' : ''}`}
                  role={quickIntakeNotice.tone === 'error' ? 'alert' : 'status'}
                >
                  {quickIntakeNotice.text}
                </div>
              )}
            </section>
          )}
          {isMobile && formError && (
            <div className="form-error-banner" role="alert">
              <span className="ya-dot error" />
              <span>{formError}</span>
            </div>
          )}
          {/* 1. Location picker (show POI search tab only when Amap search is available; otherwise pin-only) */}
          <div className="form-section">
            {canSearchPoi ? (
              <div className="form-seg ya-sunken">
                <button
                  type="button"
                  className={`form-seg-btn ${effectiveLocateTab === 'poi' ? 'active' : ''}`}
                  onClick={() => {
                    setLocateTab('poi');
                    if (pickMode) onStopPickMode();
                  }}
                >
                  <Search size={14} strokeWidth={1.85} />
                  <span>搜索地点</span>
                </button>
                <button
                  type="button"
                  className={`form-seg-btn ${effectiveLocateTab === 'pin' ? 'active' : ''}`}
                  onClick={() => setLocateTab('pin')}
                >
                  <MapPin size={14} strokeWidth={1.85} />
                  <span>地图落针</span>
                </button>
              </div>
            ) : (
              <div className="form-label">地点位置</div>
            )}

            {effectiveLocateTab === 'poi' ? (
              <div className="poi-box">
                <div className="poi-search-row">
                  <input
                    type="text"
                    className="ya-input"
                    placeholder="搜索地点，如 白象居、废弃工厂…"
                    value={poiQuery}
                    onChange={(e) => setPoiQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handlePoiSearch(1);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="ya-btn ya-btn-secondary"
                    onClick={() => void handlePoiSearch(1)}
                    disabled={poiLoading || !poiQuery.trim()}
                  >
                    {poiLoading ? <span className="ya-breathe" /> : '搜索'}
                  </button>
                </div>

                <div className="poi-region-row">
                  <input
                    type="text"
                    className="ya-input poi-region-input"
                    placeholder="优先城市/区域（可选，如 重庆）"
                    value={poiRegion}
                    onChange={(e) => setPoiRegion(e.target.value)}
                  />
                </div>

                {poiError && <div className="field-feedback error">{poiError}</div>}

                {poiResults.length > 0 && (
                  <div className="poi-results ya-sunken">
                    {poiResults.map((poi) => {
                      const active = selectedPoiId === poi.providerId;
                      return (
                        <button
                          key={poi.providerId}
                          type="button"
                          className={`poi-item ${active ? 'selected' : ''}`}
                          onClick={() => handleSelectPoi(poi)}
                        >
                          <div className="poi-item-main">
                            <span className="poi-item-name">{poi.name}</span>
                            <span className="poi-item-addr">
                              {poi.address ||
                                [poi.city, poi.district].filter(Boolean).join(' ') ||
                                '无详细地址'}
                            </span>
                          </div>
                          {active && <Check size={15} strokeWidth={2.2} className="poi-check" />}
                        </button>
                      );
                    })}
                    {poiHasMore && (
                      <button
                        type="button"
                        className="poi-more-btn"
                        onClick={() => void handlePoiSearch(poiPage + 1)}
                        disabled={poiLoading}
                      >
                        {poiLoading ? (
                          <>
                            <span className="ya-breathe" />
                            <span>加载中…</span>
                          </>
                        ) : (
                          '加载更多结果'
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="pin-box ya-sunken">
                <div className="pin-box-row">
                  <div className="pin-box-text">
                    {coordinate ? (
                      <>
                        <div className="pin-coord-title">已选坐标</div>
                        <div className="ya-mono pin-coord-val">
                          {formatCoordPair(coordinate.lng, coordinate.lat)} ({coordinate.coordinateSystem})
                        </div>
                      </>
                    ) : (
                      <div className="pin-coord-empty">未选位置</div>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`ya-btn ${pickMode ? 'ya-btn-primary' : 'ya-btn-secondary'} ya-btn-sm`}
                    onClick={pickMode ? onStopPickMode : onStartPickMode}
                  >
                    <Crosshair size={14} strokeWidth={1.85} />
                    <span>{pickMode ? '选点中' : coordinate ? '重新选点' : '地图选点'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Pure-local coordinate parser + Photo EXIF locator (NEED-01) */}
            <div className="v13-form-intake-tools">
              <div className="v13-form-coord-row">
                <input
                  type="text"
                  className="ya-input"
                  placeholder="粘贴坐标（如 29.5572, 106.5771 或度分秒）"
                  aria-label="粘贴坐标文本"
                  value={coordInputText}
                  onChange={(e) => {
                    setCoordInputText(e.target.value);
                    setCoordSystem('WGS84');
                    setCoordSwap(false);
                  }}
                />
                <button
                  type="button"
                  className="ya-btn ya-btn-secondary ya-btn-sm v13-form-photo-btn"
                  disabled={readingExifPhoto}
                  onClick={() => exifPhotoInputRef.current?.click()}
                >
                  {readingExifPhoto ? (
                    <span className="ya-breathe" />
                  ) : (
                    <ImagePlus size={14} strokeWidth={1.85} />
                  )}
                  <span>从照片识别位置</span>
                </button>
                <input
                  ref={exifPhotoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
                  aria-label="选择照片识别位置"
                  hidden
                  onChange={(e) => void handleLocateFromPhoto(e)}
                />
              </div>

              {parsedCoordInput && (
                <div className="v13-coord-card in-form" role="region" aria-label="本地坐标识别确认">
                  <div className="v13-coord-head">
                    <span className="v13-coord-badge">
                      <Compass size={14} strokeWidth={2} />
                      <span>本地识别到坐标</span>
                    </span>
                    <span className="v13-coord-format">
                      {COORD_FORMAT_LABELS[parsedCoordInput.format]}
                    </span>
                  </div>
                  <div className="v13-coord-value ya-mono">
                    {formatCoordPair(parsedCoordInput.lng, parsedCoordInput.lat)} (WGS-84)
                  </div>
                  {parsedCoordInput.notes.length > 0 && (
                    <p className="v13-coord-note">
                      {parsedCoordInput.notes[parsedCoordInput.notes.length - 1]}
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
                      onClick={handleApplyParsedCoord}
                    >
                      <MapPin size={14} strokeWidth={2} />
                      <span>一键落针</span>
                    </button>
                  </div>
                </div>
              )}

              {photoIntakeNotice && (
                <div
                  className={`v13-photo-notice-banner ${photoIntakeNotice.tone}`}
                  role="status"
                >
                  <Info size={15} strokeWidth={2} />
                  <span>{photoIntakeNotice.text}</span>
                </div>
              )}
            </div>

            {/* Selected coordinate & independent reverse-geocode feedback */}
            {coordinate && (regeoStatus !== 'idle' || mapConfig?.reverseGeocodeAvailable) && (
              <div className="regeo-bar">
                <div className={`regeo-status ${regeoStatus}`}>
                  {regeoStatus === 'loading' && <span className="ya-breathe" />}
                  <span>
                    {regeoMessage ||
                      `坐标 ${formatCoordPair(coordinate.lng, coordinate.lat)}`}
                  </span>
                </div>
                {mapConfig?.reverseGeocodeAvailable && (
                  <button
                    type="button"
                    className="regeo-retry-btn"
                    onClick={() => void runReverseGeocode(coordinate, true)}
                    disabled={regeoStatus === 'loading'}
                    title="重新反查地址"
                  >
                    <RefreshCw size={12} strokeWidth={2} />
                    <span>反查地址</span>
                  </button>
                )}
              </div>
            )}

            {/* Nearby duplicate warning with LOOP-01 additive merge action */}
            {mode === 'create' && duplicates.length > 0 && !duplicatesDismissed && (
              <div className="dup-warning">
                <div className="dup-head">
                  <AlertTriangle size={15} strokeWidth={2} />
                  <span>附近 {duplicatesRadius} 米内已有收藏</span>
                </div>
                <div className="dup-list">
                  {duplicates.map((dup) => {
                    const isMergingThis = mergingTargetId === dup.id;
                    return (
                      <div key={dup.id} className="v13-dup-row">
                        <div className="v13-dup-row-info">
                          <span>
                            {dup.name}（{formatDistance(dup.distanceMeters)}）
                          </span>
                        </div>
                        <div className="v13-dup-row-actions">
                          <button
                            type="button"
                            className="v13-dup-merge-btn"
                            disabled={Boolean(mergingTargetId) || saving}
                            onClick={() => void handleMergeIntoExisting(dup)}
                          >
                            {isMergingThis ? (
                              <span className="ya-breathe" />
                            ) : (
                              <GitMerge size={12} strokeWidth={2} />
                            )}
                            <span>{isMergingThis ? '合并中…' : '合并补充到已有地点'}</span>
                          </button>
                          <button
                            type="button"
                            className="dup-link"
                            disabled={Boolean(mergingTargetId)}
                            onClick={() => onInspectExistingPlace(dup.id)}
                          >
                            查看已有地点
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {mergeError && (
                  <p className="v13-dup-feedback" role="alert">
                    {mergeError}
                  </p>
                )}
                <button
                  type="button"
                  className="ya-btn ya-btn-ghost ya-btn-sm"
                  disabled={Boolean(mergingTargetId)}
                  onClick={() => setDuplicatesDismissed(true)}
                >
                  仍然创建新地点
                </button>
              </div>
            )}
          </div>

          {/* 2. Required Name + Optional Address */}
          <div className="form-section">
            <label className="form-label" htmlFor="place-name">
              地点名称 <span className="req-dot">*</span>
            </label>
            <input
              id="place-name"
              type="text"
              className="ya-input"
              placeholder="输入名称"
              maxLength={160}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (formError) setFormError(null);
              }}
            />

            <label className="form-label" htmlFor="place-addr" style={{ marginTop: 12 }}>
              地址
            </label>
            <input
              id="place-addr"
              type="text"
              className="ya-input"
              placeholder="街道或地标"
              maxLength={500}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>

          {/* 3. Status + Access Status + Conditional Access Info Date */}
          <div className="form-section">
            <div className="form-label">个人状态</div>
            <div className="chip-row">
              {PLACE_STATUS_ORDER.map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`ya-chip ${status === st ? 'selected' : ''}`}
                  onClick={() => setStatus(st)}
                >
                  {PLACE_STATUS_LABELS[st]}
                </button>
              ))}
            </div>

            <div className="form-label" style={{ marginTop: 14 }}>
              通行状态
            </div>
            <div className="chip-row">
              {ACCESS_STATUS_ORDER.map((acc) => (
                <button
                  key={acc}
                  type="button"
                  className={`ya-chip ${accessStatus === acc ? 'selected' : ''}`}
                  onClick={() => {
                    setAccessStatus(acc);
                    if (acc === 'unknown') setAccessInfoDate('');
                  }}
                >
                  {acc === 'unknown' ? '不确定' : ACCESS_STATUS_DETAIL_LABELS[acc]}
                </button>
              ))}
            </div>

            {/* Only visible when accessStatus is allowed / blocked (PRD §10) */}
            {accessStatus !== 'unknown' && (
              <div className="conditional-date">
                <div className="access-date-head">
                  <label className="form-label" htmlFor="place-access-date">
                    情报时间
                  </label>
                  <div className="access-date-quick-pills">
                    {capturedPhotoDate && (
                      <button
                        type="button"
                        className="access-date-pill"
                        onClick={() => {
                          setAccessInfoDate(capturedPhotoDate);
                          if (formError) setFormError(null);
                        }}
                      >
                        拍摄日 {capturedPhotoDate}
                      </button>
                    )}
                    <button
                      type="button"
                      className="access-date-pill"
                      onClick={() => {
                        setAccessInfoDate(getTodayDateString());
                        if (formError) setFormError(null);
                      }}
                    >
                      今天
                    </button>
                    <button
                      type="button"
                      className="access-date-pill"
                      onClick={() => {
                        setAccessInfoDate(getCurrentMonthString());
                        if (formError) setFormError(null);
                      }}
                    >
                      本月
                    </button>
                  </div>
                </div>
                <input
                  id="place-access-date"
                  type="text"
                  className="ya-input"
                  placeholder="如 2026-12 或 2026-12-12"
                  value={accessInfoDate}
                  onChange={(e) => {
                    setAccessInfoDate(e.target.value);
                    if (formError) setFormError(null);
                  }}
                />
              </div>
            )}
          </div>

          {/* 4. Category (presets + inline custom) */}
          <div className="form-section">
            <div className="form-label-row">
              <span className="form-label">类型</span>
              <button
                type="button"
                className="text-act-btn"
                onClick={() => setCustomCategoryMode((v) => !v)}
              >
                {customCategoryMode ? '从已有类型选择' : '+ 自定义类型'}
              </button>
            </div>
            {customCategoryMode ? (
              <input
                type="text"
                className="ya-input"
                placeholder="输入新类型名称，如 废弃铁路"
                maxLength={64}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
            ) : (
              <div className="chip-row">
                {mergedCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`ya-chip ${category === cat ? 'selected' : ''}`}
                    onClick={() => setCategory((prev) => (prev === cat ? '' : cat))}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 4b. Collapsible lightweight scene tags (NEED-09) */}
          <div className="form-section">
            <div className="v13-tags-header">
              <div className="v13-tags-title-group">
                <span className="form-label" style={{ marginBottom: 0 }}>
                  场景标签
                </span>
                {tags.length > 0 && (
                  <span className="v13-tags-count ya-mono">已选 {tags.length}</span>
                )}
              </div>
              <button
                type="button"
                className="text-act-btn"
                aria-expanded={tagsExpanded}
                onClick={() => setTagsExpanded((v) => !v)}
              >
                {tagsExpanded ? (
                  <>
                    <span>收起</span>
                    <ChevronUp size={13} strokeWidth={2} style={{ marginLeft: 3, verticalAlign: -2 }} />
                  </>
                ) : (
                  <>
                    <span>展开选择</span>
                    <ChevronDown size={13} strokeWidth={2} style={{ marginLeft: 3, verticalAlign: -2 }} />
                  </>
                )}
              </button>
            </div>

            {!tagsExpanded && tags.length > 0 && (
              <div className="v13-tags-collapsed-preview">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="v13-tag-pill-selected"
                    onClick={() => {
                      glassHaptics.selection();
                      setTags((prev) => toggleSceneTag(prev, tag));
                    }}
                    title="点击移除标签"
                  >
                    <Tag size={11} strokeWidth={2} />
                    <span>{tag}</span>
                    <X size={11} strokeWidth={2.2} />
                  </button>
                ))}
              </div>
            )}

            {tagsExpanded && (
              <div className="v13-tags-panel">
                <div className="chip-row" role="group" aria-label="预设场景标签">
                  {selectableTags.map((tag) => {
                    const active = tags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={active}
                        className={`ya-chip ${active ? 'selected' : ''}`}
                        onClick={() => {
                          glassHaptics.selection();
                          setTags((prev) => toggleSceneTag(prev, tag));
                        }}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
                <div className="v13-tag-custom-row">
                  <input
                    type="text"
                    className="ya-input"
                    placeholder="输入自定义标签（支持逗号分隔，回车添加）"
                    maxLength={MAX_TAG_LENGTH * 2}
                    value={customTagInput}
                    onChange={(e) => setCustomTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleAddCustomTags();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="ya-btn ya-btn-secondary ya-btn-sm"
                    disabled={!customTagInput.trim() || tags.length >= MAX_PLACE_TAGS}
                    onClick={handleAddCustomTags}
                  >
                    添加
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 5. Notes (Place note + Transport note) */}
          <div className="form-section">
            <label className="form-label" htmlFor="place-note">
              地点备注
            </label>
            <textarea
              id="place-note"
              className="ya-textarea"
              placeholder="门口情况、怎么绕进去、最佳光线时间…"
              maxLength={10000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />

            <label className="form-label" htmlFor="place-transport" style={{ marginTop: 12 }}>
              交通说明
            </label>
            <textarea
              id="place-transport"
              className="ya-textarea"
              style={{ minHeight: 58 }}
              placeholder="地铁、公交或停车信息"
              maxLength={10000}
              value={transportNote}
              onChange={(e) => setTransportNote(e.target.value)}
            />
          </div>

          {/* 6. External links + share text extractor */}
          <div className="form-section">
            <div className="form-label-row">
              <span className="form-label">外部链接</span>
              <button
                type="button"
                className="text-act-btn"
                onClick={() => setShowManualLink((v) => !v)}
              >
                {showManualLink ? '收起' : '+ 手动添加'}
              </button>
            </div>

            <div className="share-extract-box">
              <textarea
                className="ya-textarea"
                style={{ minHeight: 56 }}
                placeholder="粘贴链接或分享文案"
                value={shareText}
                onChange={(e) => {
                  setShareText(e.target.value);
                  setExtractFallback(null);
                  setExtractMessage(null);
                  setHighlightLinkExtract(false);
                }}
              />
              <div className="share-extract-actions">
                <button
                  type="button"
                  className={`ya-btn ya-btn-secondary ya-btn-sm${highlightLinkExtract ? ' v13-online-highlight' : ''}`}
                  onClick={() => void handleExtractShareText()}
                  disabled={extracting || !shareText.trim()}
                >
                  {extracting ? (
                    <span className="ya-breathe" />
                  ) : (
                    <Sparkles size={13} strokeWidth={1.85} />
                  )}
                  <span>{extracting ? '识别中…' : '识别链接'}</span>
                </button>
                {extractFallback && (
                  <button
                    type="button"
                    className="ya-btn ya-btn-primary ya-btn-sm"
                    onClick={handlePutFallbackIntoNote}
                  >
                    把整段文字放入备注
                  </button>
                )}
              </div>
              {highlightLinkExtract && (
                <div className="field-feedback">
                  已填入分享文案，点击「识别链接」后才会提取链接
                </div>
              )}
              {extractMessage && (
                <div className={`field-feedback ${extractFallback ? 'warn' : 'ok'}`}>
                  {extractMessage}
                </div>
              )}
            </div>

            {showManualLink && (
              <div className="manual-link-box ya-sunken">
                <input
                  type="url"
                  className="ya-input"
                  placeholder="https://..."
                  value={manualUrl}
                  onChange={(e) => setManualUrl(e.target.value)}
                />
                <input
                  type="text"
                  className="ya-input"
                  placeholder="标题（可选）"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                />
                <button
                  type="button"
                  className="ya-btn ya-btn-secondary ya-btn-sm"
                  onClick={handleAddManualLink}
                >
                  加入链接列表
                </button>
              </div>
            )}

            {links.length > 0 && (
              <div className="form-links-list">
                {links.map((lk, idx) => (
                  <div key={`${lk.url}-${idx}`} className="form-link-item ya-sunken">
                    <Link2 size={14} strokeWidth={1.75} />
                    <div className="form-link-text">
                      <div className="form-link-title">{lk.title || lk.url}</div>
                      {lk.title && <div className="form-link-url">{lk.url}</div>}
                    </div>
                    <button
                      type="button"
                      className="ya-icon-btn"
                      onClick={() => setLinks((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="删除链接"
                    >
                      <Trash2 size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 7. Queued reference images (create mode) */}
          {mode === 'create' && (
            <div className="form-section">
              <div className="form-label-row">
                <span className="form-label">参考图</span>
                <span className="form-count ya-mono">
                  {pendingImages.length} / {MAX_PLACE_IMAGES}
                </span>
              </div>
              <div className="pending-images-grid">
                {pendingImages.map((img) => (
                  <div key={img.id} className={`pending-img-card ${img.status}`}>
                    <img src={img.previewUrl} alt="待上传参考图" />
                    <button
                      type="button"
                      className="pending-img-del"
                      onClick={() => {
                        URL.revokeObjectURL(img.previewUrl);
                        setPendingImages((prev) => prev.filter((x) => x.id !== img.id));
                      }}
                      aria-label="移除图片"
                    >
                      <X size={12} strokeWidth={2.2} />
                    </button>
                    {img.status === 'uploading' && (
                      <span className="pending-img-badge">上传中…</span>
                    )}
                    {img.status === 'done' && (
                      <span className="pending-img-badge ok">已上传</span>
                    )}
                    {img.status === 'error' && (
                      <div className="pending-img-error">
                        <span>{img.error || '失败'}</span>
                        {savedPlaceId && (
                          <button
                            type="button"
                            disabled={saving || uploadingIdsRef.current.has(img.id)}
                            onClick={() => void uploadSinglePending(savedPlaceId, img.id, img.file)}
                          >
                            重试
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {pendingImages.length < MAX_PLACE_IMAGES && (
                  <button
                    type="button"
                    className="pending-img-add ya-sunken"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus size={18} strokeWidth={1.75} />
                    <span>选图</span>
                  </button>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
                multiple
                hidden
                onChange={handleQueueImages}
              />
            </div>
          )}
          {/* Scrollable end-of-form save button on mobile (zero permanent sticky bottom bar) */}
          {isMobile && (
            <div className="am-form-inline-submit">
              <button
                type="submit"
                className="am-detail-primary-cta"
                disabled={saveDisabled}
              >
                {saving ? (
                  <>
                    <span className="ya-breathe" />
                    <span>保存中…</span>
                  </>
                ) : savedPlaceId ? (
                  <span>地点已保存</span>
                ) : (
                  <span>{mode === 'create' ? '保存地点' : '保存修改'}</span>
                )}
              </button>
            </div>
          )}
          {hasFadingHeader && editingPlace && (
            <button
              type="button"
              className="am-form-delete-place"
              onClick={() => setConfirmDelete(true)}
              disabled={saving || deleting}
            >
              <Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />
              删除地点
            </button>
          )}
        </div>

        {!isMobile && (
          <div className="form-footer">
            {formError && (
              <div className="form-error-banner" role="alert">
                <span className="ya-dot error" />
                <span>{formError}</span>
              </div>
            )}
            <div className="form-footer-btns">
              <button type="button" className="ya-btn ya-btn-secondary" onClick={onClose}>
                {savedPlaceId ? '完成' : '取消'}
              </button>
              <button
                type="submit"
                className="ya-btn ya-btn-primary form-submit-btn"
                disabled={saveDisabled}
              >
                {saving ? (
                  <>
                    <span className="ya-breathe" />
                    <span>保存中…</span>
                  </>
                ) : savedPlaceId ? (
                  <span>地点已保存</span>
                ) : (
                  <>
                    <Plus size={16} strokeWidth={2} />
                    <span>{mode === 'create' ? '保存地点' : '保存修改'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </form>
      {editingPlace && (
        <GlassConfirmDialog
          open={confirmDelete}
          title={`删除「${editingPlace.name}」？`}
          description="地点会从地图和待规划移除，删除后可在提示栏撤销。"
          confirmLabel="确认删除"
          busy={deleting}
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </>
  );

  if (isMobile) {
    return (
      <motion.div
        className="form-panel mobile v14-apple-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'create' ? '添加地点' : '编辑地点'}
        style={dismiss.sheetStyle}
        transformTemplate={dismiss.sheetTransformTemplate}
        initial={reduceMotion ? { opacity: 0 } : { y: 64, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={reduceMotion ? { opacity: 0 } : { y: 56, opacity: 0 }}
        transition={GLASS_SPRING}
      >
        {formInner}
      </motion.div>
    );
  }

  return (
    <aside
      className="form-panel desktop"
      aria-label={mode === 'create' ? '添加地点' : '编辑地点'}
    >
      {formInner}
    </aside>
  );
}
