// SPDX-License-Identifier: AGPL-3.0-only
import { APP_NAME, type RouteMode } from '../api/types';
import { formatRouteExportLeg, type RouteExportData, type RouteExportPoint } from './routeExport';

export type RouteCardTheme = 'akari' | 'yoru';
export type RouteCardFormat = 'png' | 'jpg';

export function redactCoordinateText(text: string): string {
  return text
    .replace(/\b(?:https?|iosamap|androidamap|amapuri):\/\/[^\s<>"'）】]+/gi, ' ')
    .replace(/(^|[^\d.])[-+]?\d{1,3}\.\d+°?(?:\s*[,，、/]\s*|\s+)[-+]?\d{1,3}\.\d+°?(?![\d.])/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function redactRouteShareData(data: RouteExportData): RouteExportData {
  const redactPoint = (point: RouteExportPoint): RouteExportPoint => ({
    ...point,
    name: redactCoordinateText(point.name) || '地点',
    coordinate: null,
    amapUrl: null,
    incomingLeg: point.incomingLeg && {
      ...point.incomingLeg,
      transitLines: point.incomingLeg.transitLines.map(redactCoordinateText).filter(Boolean),
    },
  });
  return {
    ...data,
    title: redactCoordinateText(data.title) || '路线行程',
    origin: data.origin ? redactPoint(data.origin) : null,
    destination: data.destination ? redactPoint(data.destination) : null,
    stops: data.stops.map(redactPoint),
    nodes: data.nodes.map(redactPoint),
  };
}

interface CardPalette {
  bgBase: string;
  bgSurface: string;
  bgElevated: string;
  bgSunken: string;
  ink1: string;
  ink2: string;
  ink3: string;
  line1: string;
  line2: string;
  primary100: string;
  primary500: string;
  primary700: string;
  frost100: string;
  frost500: string;
  frost700: string;
  warning100: string;
  warning700: string;
  neoHi: string;
  neoLo: string;
  neoLoSoft: string;
  washPrimary: string;
  washEmber: string;
  nodeShadow: string;
}

const PALETTES: Record<RouteCardTheme, CardPalette> = {
  akari: {
    bgBase: '#e8ecf3',
    bgSurface: '#eff2f8',
    bgElevated: '#f6f8fc',
    bgSunken: '#dee3ec',
    ink1: '#0e1525',
    ink2: '#394560',
    ink3: '#6b7793',
    line1: 'rgba(14, 21, 37, 0.06)',
    line2: 'rgba(14, 21, 37, 0.12)',
    primary100: '#dce3fe',
    primary500: '#4f6ce8',
    primary700: '#2e44b0',
    frost100: '#dbf2f0',
    frost500: '#1ea8a0',
    frost700: '#188078',
    warning100: '#ffe7dc',
    warning700: '#9e3e20',
    neoHi: 'rgba(255, 255, 255, 0.94)',
    neoLo: 'rgba(143, 158, 191, 0.42)',
    neoLoSoft: 'rgba(143, 158, 191, 0.28)',
    washPrimary: 'rgba(79, 108, 232, 0.09)',
    washEmber: 'rgba(240, 106, 32, 0.06)',
    nodeShadow: 'rgba(20, 28, 51, 0.12)',
  },
  yoru: {
    bgBase: '#0b1020',
    bgSurface: '#131a2e',
    bgElevated: '#1b2340',
    bgSunken: '#080d1b',
    ink1: '#e6eaf6',
    ink2: '#a8b2cc',
    ink3: '#6b7691',
    line1: 'rgba(255, 255, 255, 0.06)',
    line2: 'rgba(255, 255, 255, 0.13)',
    primary100: '#1f2a55',
    primary500: '#7a95fa',
    primary700: '#b4c3fc',
    frost100: '#0a2624',
    frost500: '#38c8c0',
    frost700: '#78e0d8',
    warning100: '#3b241f',
    warning700: '#ffbba4',
    neoHi: 'rgba(255, 255, 255, 0.055)',
    neoLo: 'rgba(0, 0, 0, 0.58)',
    neoLoSoft: 'rgba(0, 0, 0, 0.38)',
    washPrimary: 'rgba(122, 149, 250, 0.13)',
    washEmber: 'rgba(240, 120, 48, 0.075)',
    nodeShadow: 'rgba(0, 0, 0, 0.45)',
  },
};

const FONT_UI = '"Geist", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const FONT_MONO = '"Geist Mono", "Noto Sans SC", ui-monospace, Menlo, Consolas, monospace';

const LOGICAL_WIDTH = 540;
const OUTER_PAD = 24;
const CARD_PAD_X = 24;
const CARD_PAD_TOP = 24;
const CARD_PAD_BOTTOM = 22;
const CARD_WIDTH = LOGICAL_WIDTH - OUTER_PAD * 2;
const CONTENT_X = OUTER_PAD + CARD_PAD_X;
const CONTENT_W = CARD_WIDTH - CARD_PAD_X * 2;
const WELL_PAD_X = 18;
const WELL_PAD_Y = 16;
const RAIL_NODE_R = 13.5;
const RAIL_COL_W = 40;
const NODE_TEXT_MAX_W = CONTENT_W - WELL_PAD_X * 2 - RAIL_COL_W;
const MAX_CANVAS_PIXELS = 14_000_000;

const NO_LINE_START_PUNCT = new Set(['）', ')', '】', ']', '》', '」', '』', '，', ',', '。', '.', '、', '：', ':', '；', ';', '！', '!', '？', '?']);

export function getActiveCardTheme(): RouteCardTheme {
  if (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'yoru') {
    return 'yoru';
  }
  return 'akari';
}

function collectCardText(data: RouteExportData): string {
  const parts: string[] = [
    data.title,
    data.modeLabel,
    APP_NAME,
    '起点终点返回最后一站共预计总交通时间距离已知路段合计已算段路线估算按当前站序导出',
    '0123456789km分钟小时/·',
  ];
  if (data.summary) {
    parts.push(data.summary.durationText, data.summary.distanceText, data.summary.sourceLabel ?? '');
  }
  for (const node of data.nodes) {
    parts.push(node.name);
    if (node.incomingLeg) {
      parts.push(formatRouteExportLeg(node.incomingLeg));
    }
  }
  return Array.from(new Set(parts.join(''))).join('');
}

async function ensureCardFontsLoaded(data: RouteExportData, extra = ''): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  const sample = collectCardText(data) + extra;
  await Promise.allSettled([
    document.fonts.load('400 14px "Geist"', sample),
    document.fonts.load('500 15px "Geist"', sample),
    document.fonts.load('600 16px "Geist"', sample),
    document.fonts.load('700 24px "Geist"', sample),
    document.fonts.load('500 12px "Geist Mono"', sample),
    document.fonts.load('600 18px "Geist Mono"', sample),
    document.fonts.load('400 14px "Noto Sans SC"', sample),
    document.fonts.load('500 15px "Noto Sans SC"', sample),
    document.fonts.load('700 24px "Noto Sans SC"', sample),
  ]);
  await document.fonts.ready;
}

function setFont(
  ctx: CanvasRenderingContext2D,
  weight: 400 | 500 | 600 | 700,
  size: number,
  family: 'ui' | 'mono' = 'ui',
): void {
  ctx.font = `${weight} ${size}px ${family === 'mono' ? FONT_MONO : FONT_UI}`;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawRaisedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  palette: CardPalette,
): void {
  // Upper-left light neumorphic highlight
  ctx.save();
  ctx.shadowColor = palette.neoHi;
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = -5;
  ctx.shadowOffsetY = -5;
  ctx.fillStyle = fill;
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.restore();

  // Lower-right tinted cool/dark shadow
  ctx.save();
  ctx.shadowColor = palette.neoLo;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetX = 6;
  ctx.shadowOffsetY = 7;
  ctx.fillStyle = fill;
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.restore();

  // Clean surface fill on top
  ctx.save();
  ctx.fillStyle = fill;
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

function drawInsetRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  palette: CardPalette,
): void {
  ctx.save();
  ctx.fillStyle = fill;
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.clip();

  const pad = 36;
  // Inner top-left dark recess shadow
  ctx.save();
  ctx.shadowColor = palette.neoLoSoft;
  ctx.shadowBlur = 8;
  ctx.shadowOffsetX = 3;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.rect(x - pad, y - pad, w + pad * 2, h + pad * 2);
  const radius = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.fill('evenodd');
  ctx.restore();

  // Inner bottom-right soft highlight
  ctx.save();
  ctx.shadowColor = palette.neoHi;
  ctx.shadowBlur = 7;
  ctx.shadowOffsetX = -3;
  ctx.shadowOffsetY = -3;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.rect(x - pad, y - pad, w + pad * 2, h + pad * 2);
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.fill('evenodd');
  ctx.restore();

  ctx.restore();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidth: number,
): string[] {
  const paragraphs = rawText.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const chars = Array.from(para);
    let current = '';
    let i = 0;

    while (i < chars.length) {
      const ch = chars[i];
      // Group ASCII word runs so Latin words wrap cleanly at spaces when possible
      if (/[A-Za-z0-9._-]/.test(ch)) {
        let word = ch;
        let j = i + 1;
        while (j < chars.length && /[A-Za-z0-9._-]/.test(chars[j])) {
          word += chars[j];
          j += 1;
        }
        const candidate = current + word;
        if (ctx.measureText(candidate).width <= maxWidth) {
          current = candidate;
          i = j;
          continue;
        }
        if (current.trim().length > 0 && ctx.measureText(word).width <= maxWidth) {
          lines.push(current.trimEnd());
          current = word;
          i = j;
          continue;
        }
        // Single long ASCII token: fall back to character-level wrap
      }

      const next = current + ch;
      if (ctx.measureText(next).width <= maxWidth || current.length === 0) {
        current = next;
        i += 1;
      } else if (NO_LINE_START_PUNCT.has(ch) && current.length > 1) {
        // Pull the preceding character onto the next line with closing punctuation
        const prevChars = Array.from(current);
        const carry = prevChars.pop()!;
        lines.push(prevChars.join('').trimEnd());
        current = carry + ch;
        i += 1;
      } else {
        lines.push(current.trimEnd());
        current = ch === ' ' ? '' : ch;
        i += 1;
      }
    }

    if (current.length > 0) {
      lines.push(current.trimEnd());
    }
  }

  return lines.length > 0 ? lines : [''];
}

function drawModeIcon(
  ctx: CanvasRenderingContext2D,
  mode: RouteMode,
  x: number,
  y: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (mode === 'walking') {
    // Minimal walking glyph
    ctx.beginPath();
    ctx.arc(x + 6.5, y + 2.5, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + 6.5, y + 4.5);
    ctx.lineTo(x + 5.5, y + 8.5);
    ctx.lineTo(x + 3.5, y + 12);
    ctx.moveTo(x + 5.8, y + 8.2);
    ctx.lineTo(x + 8.5, y + 11.8);
    ctx.moveTo(x + 4, y + 6.2);
    ctx.lineTo(x + 8.8, y + 6.8);
    ctx.stroke();
  } else if (mode === 'driving') {
    // Compact car silhouette
    ctx.beginPath();
    ctx.moveTo(x + 2, y + 6.5);
    ctx.lineTo(x + 3.6, y + 3.2);
    ctx.lineTo(x + 9.4, y + 3.2);
    ctx.lineTo(x + 11, y + 6.5);
    ctx.closePath();
    ctx.stroke();
    roundedRectPath(ctx, x + 1.2, y + 6.4, 10.6, 3.8, 1.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 3.6, y + 10.6, 1.2, 0, Math.PI * 2);
    ctx.arc(x + 9.4, y + 10.6, 1.2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Transit train front
    roundedRectPath(ctx, x + 2.2, y + 1.6, 8.6, 8.6, 2.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 2.5, y + 6.2);
    ctx.lineTo(x + 10.5, y + 6.2);
    ctx.moveTo(x + 4.2, y + 10.4);
    ctx.lineTo(x + 2.8, y + 12.2);
    ctx.moveTo(x + 8.8, y + 10.4);
    ctx.lineTo(x + 10.2, y + 12.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 4.5, y + 8.2, 0.85, 0, Math.PI * 2);
    ctx.arc(x + 8.5, y + 8.2, 0.85, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

interface PillSpec {
  label: string;
  bg: string;
  fg: string;
  modeIcon?: RouteMode;
  mono?: boolean;
  inset?: boolean;
  width: number;
}

interface MeasuredNode {
  node: RouteExportPoint;
  roleLabel: string | null;
  finishBadge: string | null;
  nameLines: string[];
  coordinateText: string | null;
  legLines: string[];
  legHeight: number;
  rowHeight: number;
  topY: number;
  circleY: number;
}

interface CardLayout {
  totalHeight: number;
  cardHeight: number;
  titleY: number;
  titleLines: string[];
  pillsY: number;
  pillRows: PillSpec[][];
  summaryRect: { x: number; y: number; w: number; h: number } | null;
  wellRect: { x: number; y: number; w: number; h: number };
  measuredNodes: MeasuredNode[];
  footerY: number;
}

function measureCardLayout(
  ctx: CanvasRenderingContext2D,
  data: RouteExportData,
  palette: CardPalette,
): CardLayout {
  let cursorY = OUTER_PAD + CARD_PAD_TOP;

  // Title
  const titleY = cursorY;
  setFont(ctx, 700, 22, 'ui');
  const titleLines = wrapText(ctx, data.title, CONTENT_W);
  const titleLineH = 30;
  cursorY += titleLines.length * titleLineH + 12;

  // Meta pills
  const pillsY = cursorY;
  const pillSpecs: PillSpec[] = [];

  setFont(ctx, 500, 12, 'ui');
  const modeTextW = ctx.measureText(data.modeLabel).width;
  pillSpecs.push({
    label: data.modeLabel,
    bg: palette.primary100,
    fg: palette.primary700,
    modeIcon: data.mode,
    width: Math.ceil(11 + 16 + 5 + modeTextW + 11),
  });

  const countLabel = `共 ${data.stops.length} 站`;
  setFont(ctx, 500, 12, 'mono');
  const countTextW = ctx.measureText(countLabel).width;
  pillSpecs.push({
    label: countLabel,
    bg: palette.bgSunken,
    fg: palette.ink2,
    mono: true,
    inset: true,
    width: Math.ceil(11 + countTextW + 11),
  });

  if (data.endKind === 'return_to_origin') {
    const returnLabel = '返回起点';
    setFont(ctx, 500, 12, 'ui');
    const w = ctx.measureText(returnLabel).width;
    pillSpecs.push({
      label: returnLabel,
      bg: palette.frost100,
      fg: palette.frost700,
      width: Math.ceil(11 + w + 11),
    });
  }

  const pillRows: PillSpec[][] = [];
  let row: PillSpec[] = [];
  let rowW = 0;
  const pillGap = 8;
  for (const pill of pillSpecs) {
    if (row.length > 0 && rowW + pillGap + pill.width > CONTENT_W) {
      pillRows.push(row);
      row = [pill];
      rowW = pill.width;
    } else {
      rowW += (row.length > 0 ? pillGap : 0) + pill.width;
      row.push(pill);
    }
  }
  if (row.length > 0) pillRows.push(row);

  const pillHeight = 26;
  cursorY += pillRows.length * pillHeight + (pillRows.length - 1) * 6 + 18;

  // Optional estimate summary well
  let summaryRect: CardLayout['summaryRect'] = null;
  if (data.summary) {
    const summaryH = data.summary.isPartial ? 96 : 78;
    summaryRect = {
      x: CONTENT_X,
      y: cursorY,
      w: CONTENT_W,
      h: summaryH,
    };
    cursorY += summaryH + 16;
  }

  // Timeline well
  const wellY = cursorY;
  let innerY = wellY + WELL_PAD_Y;
  const measuredNodes: MeasuredNode[] = [];
  const nameLineH = 22;
  const legLineH = 17;

  const omitOfflinePerLeg = Boolean(
    data.summary && data.summary.offlineLegs === data.summary.estimatedLegs,
  );

  data.nodes.forEach((node, idx) => {
    let legLines: string[] = [];
    let legHeight = 0;
    if (node.incomingLeg && idx > 0) {
      setFont(ctx, 500, 11.5, 'ui');
      legLines = wrapText(
        ctx,
        formatRouteExportLeg(node.incomingLeg, omitOfflinePerLeg),
        NODE_TEXT_MAX_W - 12,
      );
      legHeight = legLines.length * legLineH + 10;
    }

    let roleLabel: string | null = null;
    let finishBadge: string | null = null;
    if (node.kind === 'destination' && node.isReturnToOrigin) {
      roleLabel = '返回起点';
    } else if (node.isLastStopFinish) {
      finishBadge = '终点';
    }

    setFont(ctx, node.kind === 'stop' ? 500 : 700, 15, 'ui');
    const nameLines = wrapText(ctx, node.name, NODE_TEXT_MAX_W);
    const coordinate = node.coordinate;
    const coordinateText = coordinate
      ? `GCJ-02 ${coordinate.lat.toFixed(6)}, ${coordinate.lng.toFixed(6)}`
      : null;
    const captionH = roleLabel ? 18 : finishBadge ? 20 : 0;
    const contentH = captionH + nameLines.length * nameLineH + (coordinateText ? 17 : 0);
    const rowTopPad = idx === 0 ? 2 : 11;
    const rowBottomPad = idx === data.nodes.length - 1 ? 2 : 11;

    const topY = innerY;
    const blockStartY = topY + legHeight + rowTopPad;
    const minBlockH = Math.max(contentH, RAIL_NODE_R * 2);
    // Align circle center cleanly with the first line of the place name (or center of role+name)
    const circleY = roleLabel || finishBadge
      ? blockStartY + 14 + 4
      : blockStartY + Math.min(minBlockH / 2, 13.5);

    const rowHeight = legHeight + rowTopPad + minBlockH + rowBottomPad;
    measuredNodes.push({
      node,
      roleLabel,
      finishBadge,
      nameLines,
      coordinateText,
      legLines,
      legHeight,
      rowHeight,
      topY,
      circleY,
    });
    innerY += rowHeight;
  });

  const wellH = Math.max(88, innerY - wellY + WELL_PAD_Y);
  const wellRect = {
    x: CONTENT_X,
    y: wellY,
    w: CONTENT_W,
    h: wellH,
  };

  cursorY = wellY + wellH + 18;
  const footerY = cursorY;
  const cardHeight = footerY + 18 + CARD_PAD_BOTTOM - OUTER_PAD;
  const totalHeight = OUTER_PAD + cardHeight + OUTER_PAD;

  return {
    totalHeight,
    cardHeight,
    titleY,
    titleLines,
    pillsY,
    pillRows,
    summaryRect,
    wellRect,
    measuredNodes,
    footerY,
  };
}

export async function renderRouteCardCanvas(
  route: RouteExportData,
  theme: RouteCardTheme = getActiveCardTheme(),
  hideExactCoordinates = true,
): Promise<HTMLCanvasElement> {
  const data = hideExactCoordinates ? redactRouteShareData(route) : route;
  await ensureCardFontsLoaded(data);

  const palette = PALETTES[theme];
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) {
    throw new Error('Unable to initialize canvas context');
  }
  const layout = measureCardLayout(measureCtx, data, palette);

  // Keep 2x crisp Retina scale while respecting mobile Safari's canvas pixel ceiling
  const preferredScale = 2;
  const safeScale =
    LOGICAL_WIDTH * layout.totalHeight * preferredScale * preferredScale <= MAX_CANVAS_PIXELS
      ? preferredScale
      : Math.max(1, Math.floor(Math.sqrt(MAX_CANVAS_PIXELS / (LOGICAL_WIDTH * layout.totalHeight)) * 10) / 10);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(LOGICAL_WIDTH * safeScale);
  canvas.height = Math.round(layout.totalHeight * safeScale);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize render context');
  }

  ctx.scale(safeScale, safeScale);
  ctx.textBaseline = 'top';

  // 1. Base plane and radial washes (opaque for JPG compatibility)
  ctx.fillStyle = palette.bgBase;
  ctx.fillRect(0, 0, LOGICAL_WIDTH, layout.totalHeight);

  const topRightWash = ctx.createRadialGradient(
    LOGICAL_WIDTH * 0.86,
    -layout.totalHeight * 0.04,
    0,
    LOGICAL_WIDTH * 0.86,
    -layout.totalHeight * 0.04,
    LOGICAL_WIDTH * 0.85,
  );
  topRightWash.addColorStop(0, palette.washPrimary);
  topRightWash.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topRightWash;
  ctx.fillRect(0, 0, LOGICAL_WIDTH, layout.totalHeight);

  const bottomLeftWash = ctx.createRadialGradient(
    LOGICAL_WIDTH * 0.05,
    layout.totalHeight * 1.02,
    0,
    LOGICAL_WIDTH * 0.05,
    layout.totalHeight * 1.02,
    LOGICAL_WIDTH * 0.72,
  );
  bottomLeftWash.addColorStop(0, palette.washEmber);
  bottomLeftWash.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = bottomLeftWash;
  ctx.fillRect(0, 0, LOGICAL_WIDTH, layout.totalHeight);

  // 2. Outer Console surface card (defined by soft neumorphic shadow, never 1px border stroke)
  drawRaisedRect(
    ctx,
    OUTER_PAD,
    OUTER_PAD,
    CARD_WIDTH,
    layout.cardHeight,
    24,
    palette.bgSurface,
    palette,
  );

  // Route title
  setFont(ctx, 700, 22, 'ui');
  ctx.fillStyle = palette.ink1;
  layout.titleLines.forEach((line, idx) => {
    ctx.fillText(line, CONTENT_X, layout.titleY + idx * 30);
  });

  // 5. Meta pills row
  let pillCursorY = layout.pillsY;
  for (const row of layout.pillRows) {
    let pillX = CONTENT_X;
    for (const pill of row) {
      if (pill.inset) {
        drawInsetRect(ctx, pillX, pillCursorY, pill.width, 26, 13, pill.bg, palette);
      } else {
        ctx.save();
        ctx.fillStyle = pill.bg;
        roundedRectPath(ctx, pillX, pillCursorY, pill.width, 26, 13);
        ctx.fill();
        ctx.restore();
      }

      let labelX = pillX + 11;
      if (pill.modeIcon) {
        drawModeIcon(ctx, pill.modeIcon, pillX + 10, pillCursorY + 6.5, pill.fg);
        labelX += 18;
      }
      setFont(ctx, 500, 12, pill.mono ? 'mono' : 'ui');
      ctx.fillStyle = pill.fg;
      ctx.fillText(pill.label, labelX, pillCursorY + 6.5);
      pillX += pill.width + 8;
    }
    pillCursorY += 32;
  }

  // 6. Optional Estimate Summary Well (recessed inset carrier)
  if (data.summary && layout.summaryRect) {
    const { x, y, w, h } = layout.summaryRect;
    drawInsetRect(ctx, x, y, w, h, 16, palette.bgSunken, palette);

    const innerX = x + 16;
    const innerRight = x + w - 16;

    // Top row: label + status pill
    setFont(ctx, 500, 11.5, 'ui');
    ctx.fillStyle = palette.ink3;
    ctx.fillText(
      data.summary.isPartial ? '已知路段' : '预计耗时',
      innerX,
      y + 14,
    );

    const statusBadgeText = data.summary.isPartial && data.summary.offlineLegs === 0
      ? `已算 ${data.summary.estimatedLegs} / ${data.summary.totalLegs} 段`
      : data.summary.sourceLabel ?? null;
    const hasWarning = data.summary.isPartial || data.summary.offlineLegs > 0;
    if (statusBadgeText) {
      setFont(ctx, 500, 11, 'ui');
      const badgeW = Math.ceil(ctx.measureText(statusBadgeText).width + 16);
      const badgeX = innerRight - badgeW;
      ctx.save();
      ctx.fillStyle = hasWarning ? palette.warning100 : palette.primary100;
      roundedRectPath(ctx, badgeX, y + 10.5, badgeW, 20, 10);
      ctx.fill();
      ctx.fillStyle = hasWarning ? palette.warning700 : palette.primary700;
      ctx.fillText(statusBadgeText, badgeX + 8, y + 14.5);
      ctx.restore();
    }

    // Metrics row: prominent duration left, clean distance right
    setFont(ctx, 700, 23, 'ui');
    ctx.fillStyle = palette.ink1;
    ctx.fillText(data.summary.durationText, innerX, y + 38);

    const distLabel = data.summary.distanceText;
    setFont(ctx, 600, 13.5, 'mono');
    const distW = ctx.measureText(distLabel).width;
    ctx.fillStyle = palette.ink2;
    ctx.fillText(distLabel, innerRight - distW, y + 46);

    if (data.summary.isPartial) {
      setFont(ctx, 400, 11, 'ui');
      ctx.fillStyle = palette.warning700;
      ctx.fillText('部分路段未算出', innerX, y + 73);
    }
  }

  // 7. Itinerary Timeline Rail Well (recessed inset carrier + real vertical timeline rail)
  const { x: wellX, y: wellY, w: wellW, h: wellH } = layout.wellRect;
  drawInsetRect(ctx, wellX, wellY, wellW, wellH, 18, palette.bgSunken, palette);

  const railCenterX = wellX + WELL_PAD_X + RAIL_NODE_R;
  const textX = wellX + WELL_PAD_X + RAIL_COL_W;
  const wellInnerRight = wellX + wellW - WELL_PAD_X;

  // Draw continuous vertical timeline rail behind nodes
  if (layout.measuredNodes.length > 1) {
    const firstY = layout.measuredNodes[0].circleY;
    const lastY = layout.measuredNodes[layout.measuredNodes.length - 1].circleY;
    ctx.save();
    ctx.strokeStyle = palette.line2;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(railCenterX, firstY);
    ctx.lineTo(railCenterX, lastY);
    ctx.stroke();
    ctx.restore();
  }

  // Draw each node + optional incoming leg connector
  layout.measuredNodes.forEach((item, idx) => {
    const { node, roleLabel, finishBadge, nameLines, coordinateText, legLines, legHeight, topY, circleY } = item;

    // Hairline separator above non-first rows
    if (idx > 0) {
      ctx.save();
      ctx.strokeStyle = palette.line1;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(textX, topY);
      ctx.lineTo(wellInnerRight, topY);
      ctx.stroke();
      ctx.restore();
    }

    // Incoming leg connector (when step-by-step transit/walking estimates exist)
    if (legLines.length > 0 && legHeight > 0) {
      const legTextY = topY + 6;
      const dotY = legTextY + 7;
      ctx.save();
      ctx.fillStyle = palette.primary500;
      ctx.beginPath();
      ctx.arc(railCenterX, dotY, 2.75, 0, Math.PI * 2);
      ctx.fill();

      setFont(ctx, 500, 11.5, 'ui');
      ctx.fillStyle = palette.ink3;
      legLines.forEach((line, lineIdx) => {
        ctx.fillText(line, textX, legTextY + lineIdx * 17);
      });
      ctx.restore();
    }

    // Node circle marker
    ctx.save();
    if (node.kind === 'origin') {
      ctx.fillStyle = palette.frost100;
      ctx.beginPath();
      ctx.arc(railCenterX, circleY, RAIL_NODE_R, 0, Math.PI * 2);
      ctx.fill();
      setFont(ctx, 700, 12, 'ui');
      ctx.fillStyle = palette.frost700;
      const glyph = '起';
      const gw = ctx.measureText(glyph).width;
      ctx.fillText(glyph, railCenterX - gw / 2, circleY - 6.5);
    } else if (node.kind === 'destination') {
      ctx.fillStyle = palette.primary100;
      ctx.beginPath();
      ctx.arc(railCenterX, circleY, RAIL_NODE_R, 0, Math.PI * 2);
      ctx.fill();
      setFont(ctx, 700, 12, 'ui');
      ctx.fillStyle = palette.primary700;
      const glyph = '终';
      const gw = ctx.measureText(glyph).width;
      ctx.fillText(glyph, railCenterX - gw / 2, circleY - 6.5);
    } else {
      ctx.shadowColor = palette.nodeShadow;
      ctx.shadowBlur = 6;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = palette.bgElevated;
      ctx.beginPath();
      ctx.arc(railCenterX, circleY, RAIL_NODE_R, 0, Math.PI * 2);
      ctx.fill();

      // Outline the last stop when it is also the finish.
      if (node.isLastStopFinish) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = palette.primary500;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      ctx.shadowColor = 'transparent';
      setFont(ctx, 600, 12, 'mono');
      ctx.fillStyle = palette.primary700;
      const numText = String(node.index ?? '');
      const nw = ctx.measureText(numText).width;
      ctx.fillText(numText, railCenterX - nw / 2, circleY - 6.2);
    }
    ctx.restore();

    // Text block
    const rowTopPad = idx === 0 ? 2 : 11;
    let textCursorY = topY + legHeight + rowTopPad;

    if (roleLabel) {
      setFont(ctx, 500, 11, 'ui');
      ctx.fillStyle = node.kind === 'origin' ? palette.frost700 : palette.primary700;
      ctx.fillText(roleLabel, textX, textCursorY);
      textCursorY += 18;
    } else if (finishBadge) {
      // Label the last stop when it is also the finish.
      setFont(ctx, 500, 10.5, 'ui');
      const bw = Math.ceil(ctx.measureText(finishBadge).width + 12);
      ctx.save();
      ctx.fillStyle = palette.primary100;
      roundedRectPath(ctx, textX, textCursorY - 1, bw, 16.5, 8.25);
      ctx.fill();
      ctx.fillStyle = palette.primary700;
      ctx.fillText(finishBadge, textX + 6, textCursorY + 1.8);
      ctx.restore();
      textCursorY += 20;
    }

    setFont(ctx, node.kind === 'stop' ? 500 : 700, 15, 'ui');
    ctx.fillStyle = palette.ink1;
    nameLines.forEach((line, lineIdx) => {
      ctx.fillText(line, textX, textCursorY + lineIdx * 22);
    });
    if (coordinateText) {
      setFont(ctx, 500, 11.5, 'mono');
      ctx.fillStyle = palette.ink2;
      ctx.fillText(coordinateText, textX, textCursorY + nameLines.length * 22);
    }
  });

  // 8. Quiet Console Footer (brand watermark only; mode/duration already at top)
  setFont(ctx, 400, 11.5, 'ui');
  ctx.fillStyle = palette.ink3;
  const footerRight = APP_NAME;
  const frW = ctx.measureText(footerRight).width;
  ctx.fillText(footerRight, CONTENT_X + CONTENT_W - frW, layout.footerY);

  return canvas;
}

/* ==================== Completion memorial card (LOOP-03) ==================== */

/** Logical finish-card width. Height follows the actual number of stops. */
export const FINISH_CARD_WIDTH = 540;
const FINISH_CARD_SCALE = 2;

/**
 * Share-safe view model of a completed route. Composed without any canvas so the
 * completion copy and its coordinate redaction can be verified in unit tests.
 */
export interface RouteFinishCardModel {
  title: string;
  modeLabel: string;
  /** Completion date as `YYYY-MM-DD`. */
  finishedOnLabel: string;
  stopNames: string[];
  stopCountLabel: string;
  durationText: string | null;
  distanceText: string | null;
  /** True when precise coordinates and map links were removed from the copy. */
  redacted: boolean;
}

export function formatFinishDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Build the completion card copy. Precise coordinates and map links are hidden by
 * default, so the card is safe to post publicly without touching the switch.
 */
export function composeRouteFinishCardModel(
  data: RouteExportData,
  options: { hideExactCoordinates?: boolean; finishedAt?: Date } = {},
): RouteFinishCardModel {
  const hideExactCoordinates = options.hideExactCoordinates ?? true;
  const shareData = hideExactCoordinates ? redactRouteShareData(data) : data;
  const stopNames = shareData.stops.map((stop) => stop.name);
  return {
    title: shareData.title,
    modeLabel: shareData.modeLabel,
    finishedOnLabel: formatFinishDate(options.finishedAt ?? new Date()),
    stopNames,
    stopCountLabel: `${stopNames.length} 站`,
    durationText: shareData.summary?.durationText ?? null,
    distanceText: shareData.summary?.distanceText ?? null,
    redacted: hideExactCoordinates,
  };
}

function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = '';
  for (const char of Array.from(text)) {
    if (ctx.measureText(`${out}${char}…`).width > maxWidth) break;
    out += char;
  }
  return out ? `${out}…` : '…';
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  sizes: number[],
  family: 'ui' | 'mono' = 'ui',
): number {
  for (const size of sizes) {
    setFont(ctx, 700, size, family);
    if (ctx.measureText(text).width <= maxWidth) return size;
  }
  return sizes[sizes.length - 1];
}

export async function renderRouteFinishCardCanvas(
  route: RouteExportData,
  options: {
    theme?: RouteCardTheme;
    hideExactCoordinates?: boolean;
    finishedAt?: Date;
  } = {},
): Promise<HTMLCanvasElement> {
  const theme = options.theme ?? getActiveCardTheme();
  const model = composeRouteFinishCardModel(route, options);
  const shareData = options.hideExactCoordinates === false ? route : redactRouteShareData(route);
  await ensureCardFontsLoaded(shareData, '完赛于站点全程距离预计用时未记录这条路线的站点已从地点库移除全程完赛');

  const palette = PALETTES[theme];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize finish card context');

  const outerPad = 24;
  const pad = 28;
  const cardW = FINISH_CARD_WIDTH - outerPad * 2;
  const contentX = outerPad + pad;
  const contentW = cardW - pad * 2;

  const names = model.stopNames.slice(0, 16);
  const titleLineHeight = 34;
  const metaHeight = 48;
  const statsHeight = 78;
  const statsGap = 20;
  const stopPad = 16;
  const stopRowHeight = 28;
  const stopListHeight = stopPad * 2 + Math.max(1, names.length) * stopRowHeight;
  const footerGap = 18;
  const footerHeight = 16;
  setFont(ctx, 700, 26, 'ui');
  const titleLines = wrapText(ctx, model.title, contentW).slice(0, 2);
  const cardH = pad * 2 + titleLines.length * titleLineHeight + metaHeight +
    statsHeight + statsGap + stopListHeight + footerGap + footerHeight;
  const logicalHeight = outerPad * 2 + cardH;

  canvas.width = FINISH_CARD_WIDTH * FINISH_CARD_SCALE;
  canvas.height = logicalHeight * FINISH_CARD_SCALE;
  ctx.scale(FINISH_CARD_SCALE, FINISH_CARD_SCALE);
  ctx.textBaseline = 'top';

  // 1. Base plane + the same two soft washes the itinerary card uses
  ctx.fillStyle = palette.bgBase;
  ctx.fillRect(0, 0, FINISH_CARD_WIDTH, logicalHeight);

  const topRightWash = ctx.createRadialGradient(
    FINISH_CARD_WIDTH * 0.86,
    -logicalHeight * 0.04,
    0,
    FINISH_CARD_WIDTH * 0.86,
    -logicalHeight * 0.04,
    FINISH_CARD_WIDTH * 0.85,
  );
  topRightWash.addColorStop(0, palette.washPrimary);
  topRightWash.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topRightWash;
  ctx.fillRect(0, 0, FINISH_CARD_WIDTH, logicalHeight);

  const bottomLeftWash = ctx.createRadialGradient(
    FINISH_CARD_WIDTH * 0.05,
    logicalHeight * 1.02,
    0,
    FINISH_CARD_WIDTH * 0.05,
    logicalHeight * 1.02,
    FINISH_CARD_WIDTH * 0.72,
  );
  bottomLeftWash.addColorStop(0, palette.washEmber);
  bottomLeftWash.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = bottomLeftWash;
  ctx.fillRect(0, 0, FINISH_CARD_WIDTH, logicalHeight);

  drawRaisedRect(ctx, outerPad, outerPad, cardW, cardH, 28, palette.bgSurface, palette);

  let cursor = outerPad + pad;

  // 2. Route title
  setFont(ctx, 700, 26, 'ui');
  ctx.fillStyle = palette.ink1;
  for (const line of titleLines) {
    ctx.fillText(line, contentX, cursor);
    cursor += titleLineHeight;
  }

  // 3. Mode + completion date
  setFont(ctx, 500, 12.5, 'ui');
  ctx.fillStyle = palette.ink3;
  ctx.fillText(`${model.modeLabel} · 完赛于 ${model.finishedOnLabel}`, contentX, cursor + 8);
  cursor += metaHeight;

  // 4. Three restrained metrics
  drawInsetRect(ctx, contentX, cursor, contentW, statsHeight, 20, palette.bgSunken, palette);
  const metrics: Array<{ label: string; value: string; mono: boolean }> = [
    { label: '站点', value: model.stopCountLabel, mono: true },
    { label: '全程距离', value: model.distanceText ?? '未记录', mono: true },
    { label: '预计用时', value: model.durationText ?? '未记录', mono: false },
  ];
  const metricGap = 14;
  const metricW = (contentW - 36 - metricGap * 2) / 3;
  metrics.forEach((metric, index) => {
    const x = contentX + 18 + index * (metricW + metricGap);
    setFont(ctx, 500, 12, 'ui');
    ctx.fillStyle = palette.ink3;
    ctx.fillText(metric.label, x, cursor + 16);
    const size = fitFontSize(ctx, metric.value, metricW, [19, 17, 15, 13], metric.mono ? 'mono' : 'ui');
    setFont(ctx, 700, size, metric.mono ? 'mono' : 'ui');
    ctx.fillStyle = palette.ink1;
    ctx.fillText(truncateToWidth(ctx, metric.value, metricW), x, cursor + 36);
  });
  cursor += statsHeight + statsGap;

  // 5. List the actual stops at a readable row height.
  drawInsetRect(ctx, contentX, cursor, contentW, stopListHeight, 20, palette.bgSunken, palette);
  const nodeX = contentX + 22;
  const nameX = nodeX + 14;
  const nameWidth = contentX + contentW - stopPad - nameX;
  const firstRowY = cursor + stopPad + stopRowHeight / 2;
  ctx.textBaseline = 'middle';

  if (names.length > 1) {
    ctx.beginPath();
    ctx.moveTo(nodeX, firstRowY);
    ctx.lineTo(nodeX, firstRowY + (names.length - 1) * stopRowHeight);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.line2;
    ctx.stroke();
  }
  if (names.length === 0) {
    setFont(ctx, 500, 13, 'ui');
    ctx.fillStyle = palette.ink3;
    ctx.fillText('这条路线的站点已从地点库移除', contentX + stopPad, firstRowY);
  }
  setFont(ctx, 500, 14, 'ui');
  names.forEach((name, index) => {
    const rowY = firstRowY + index * stopRowHeight;
    ctx.fillStyle = palette.primary500;
    ctx.beginPath();
    ctx.arc(nodeX, rowY, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette.ink1;
    ctx.fillText(truncateToWidth(ctx, name, nameWidth), nameX, rowY);
  });
  ctx.textBaseline = 'top';
  const footerTextY = cursor + stopListHeight + footerGap;

  // 6. Quiet footer: completion state on the left, brand mark on the right
  setFont(ctx, 600, 12, 'ui');
  ctx.fillStyle = palette.primary700;
  ctx.fillText('全程完赛', contentX, footerTextY);
  setFont(ctx, 400, 12, 'ui');
  ctx.fillStyle = palette.ink3;
  const brandW = ctx.measureText(APP_NAME).width;
  ctx.fillText(APP_NAME, contentX + contentW - brandW, footerTextY);

  return canvas;
}

export async function renderRouteFinishCardBlob(
  route: RouteExportData,
  options: {
    format?: RouteCardFormat;
    theme?: RouteCardTheme;
    hideExactCoordinates?: boolean;
    finishedAt?: Date;
  } = {},
): Promise<{ blob: Blob; width: number; height: number }> {
  const format = options.format ?? 'png';
  const canvas = await renderRouteFinishCardCanvas(route, options);
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const quality = format === 'jpg' ? 0.92 : undefined;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('无法导出完赛纪念卡'));
      },
      mimeType,
      quality,
    );
  });

  return { blob, width: canvas.width, height: canvas.height };
}

export function buildRouteFinishCardFileName(
  data: RouteExportData,
  ext: RouteCardFormat,
): string {
  const cleaned = data.title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  return `${cleaned || '路线'}-完赛纪念卡.${ext}`;
}

export async function renderRouteCardBlob(
  data: RouteExportData,
  options: { format: RouteCardFormat; theme?: RouteCardTheme; hideExactCoordinates?: boolean },
): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = await renderRouteCardCanvas(data, options.theme, options.hideExactCoordinates);
  const mimeType = options.format === 'jpg' ? 'image/jpeg' : 'image/png';
  const quality = options.format === 'jpg' ? 0.92 : undefined;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('无法导出路线图片'));
      },
      mimeType,
      quality,
    );
  });

  return { blob, width: canvas.width, height: canvas.height };
}
