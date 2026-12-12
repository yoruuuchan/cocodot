import { APP_NAME } from '../api/types';
import type { RouteCardFormat, RouteCardTheme } from './routeCardCanvas';
import { getActiveCardTheme, redactCoordinateText } from './routeCardCanvas';

export interface LocationCardData {
  title: string;
  address: string | null;
  region: string | null;
  gcj02: { lng: number; lat: number };
  wgs84: { lng: number; lat: number };
  accuracyMeters: number | null;
  capturedAt: Date;
  amapUrl: string;
}

interface LocationCardPalette {
  bgBase: string;
  bgCard: string;
  bgWell: string;
  mapBgTop: string;
  mapBgBottom: string;
  mapGrid: string;
  mapRoad: string;
  mapRoadSoft: string;
  pinHaloOuter: string;
  pinHaloInner: string;
  pinBlue: string;
  ink1: string;
  ink2: string;
  ink3: string;
  divider: string;
  badgeBg: string;
  badgeText: string;
  pillBg: string;
  pillText: string;
  cardShadow: string;
  cardBorder: string;
}

const PALETTES: Record<RouteCardTheme, LocationCardPalette> = {
  akari: {
    bgBase: '#eef1f7',
    bgCard: '#ffffff',
    bgWell: '#f4f6fb',
    mapBgTop: '#e7f0fb',
    mapBgBottom: '#eef5f3',
    mapGrid: 'rgba(47, 110, 247, 0.075)',
    mapRoad: 'rgba(255, 255, 255, 0.88)',
    mapRoadSoft: 'rgba(255, 255, 255, 0.56)',
    pinHaloOuter: 'rgba(47, 110, 247, 0.14)',
    pinHaloInner: 'rgba(47, 110, 247, 0.24)',
    pinBlue: '#2f6ef7',
    ink1: '#101828',
    ink2: '#475467',
    ink3: '#7a869a',
    divider: 'rgba(15, 23, 42, 0.08)',
    badgeBg: 'rgba(255, 255, 255, 0.88)',
    badgeText: '#1d4ed8',
    pillBg: 'rgba(47, 110, 247, 0.1)',
    pillText: '#2558d4',
    cardShadow: 'rgba(15, 23, 42, 0.1)',
    cardBorder: 'rgba(15, 23, 42, 0.06)',
  },
  yoru: {
    bgBase: '#0b1020',
    bgCard: '#161d32',
    bgWell: '#1d2642',
    mapBgTop: '#121e3a',
    mapBgBottom: '#102436',
    mapGrid: 'rgba(122, 149, 250, 0.1)',
    mapRoad: 'rgba(148, 174, 255, 0.16)',
    mapRoadSoft: 'rgba(148, 174, 255, 0.08)',
    pinHaloOuter: 'rgba(96, 165, 250, 0.16)',
    pinHaloInner: 'rgba(96, 165, 250, 0.28)',
    pinBlue: '#60a5fa',
    ink1: '#f2f5fc',
    ink2: '#b6c0d8',
    ink3: '#7a87a6',
    divider: 'rgba(255, 255, 255, 0.09)',
    badgeBg: 'rgba(15, 23, 42, 0.72)',
    badgeText: '#93c5fd',
    pillBg: 'rgba(96, 165, 250, 0.16)',
    pillText: '#93c5fd',
    cardShadow: 'rgba(0, 0, 0, 0.52)',
    cardBorder: 'rgba(255, 255, 255, 0.09)',
  },
};

const FONT_UI = '"Geist", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const FONT_MONO = '"Geist Mono", "Noto Sans SC", ui-monospace, Menlo, Consolas, monospace';

const LOGICAL_WIDTH = 540;
const OUTER_PAD = 24;
const CARD_X = OUTER_PAD;
const CARD_W = LOGICAL_WIDTH - OUTER_PAD * 2;
const INNER_PAD = 24;
const CONTENT_X = CARD_X + INNER_PAD;
const CONTENT_W = CARD_W - INNER_PAD * 2;
const MAP_H = 196;

export function formatLocationCaptureTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function getLocationCardTitle(data: LocationCardData, hideExactCoordinates = true): string {
  return hideExactCoordinates ? '我的当前位置' : data.title || '我的当前位置';
}

export function buildLocationCardFileName(
  data: LocationCardData,
  ext: RouteCardFormat,
  hideExactCoordinates = true,
): string {
  const cleaned = getLocationCardTitle(data, hideExactCoordinates)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  const base = cleaned || '位置名片';
  return `${base}-位置卡片.${ext}`;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const chars = Array.from(text.trim());
  if (chars.length === 0) return [];
  const lines: string[] = [];
  let line = '';
  for (let i = 0; i < chars.length; i += 1) {
    const candidate = line + chars[i];
    if (ctx.measureText(candidate).width > maxWidth && line.length > 0) {
      lines.push(line);
      line = chars[i];
      if (lines.length === maxLines - 1) {
        const rest = chars.slice(i).join('');
        let trimmed = rest;
        while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        lines.push(ctx.measureText(rest).width <= maxWidth ? rest : `${trimmed}…`);
        return lines;
      }
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function ensureFonts(title: string, subtitle: string): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  const sample = `${title}${subtitle}${APP_NAME}当前位置高德坐标标准定位精度记录时间0123456789.,°±mNE`;
  await Promise.allSettled([
    document.fonts.load('700 24px "Noto Sans SC"', sample),
    document.fonts.load('600 15px "Noto Sans SC"', sample),
    document.fonts.load('400 14px "Noto Sans SC"', sample),
    document.fonts.load('500 13px "Geist Mono"', sample),
  ]);
  await document.fonts.ready;
}

function drawMinimapHero(
  ctx: CanvasRenderingContext2D,
  p: LocationCardPalette,
  x: number,
  y: number,
  w: number,
  h: number,
  data: LocationCardData,
  hideExactCoordinates: boolean,
) {
  ctx.save();
  roundedRectPath(ctx, x, y, w, h, 20);
  ctx.clip();

  // Soft map atmosphere gradient
  const grad = ctx.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, p.mapBgTop);
  grad.addColorStop(1, p.mapBgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Subtle coordinate grid lines
  ctx.strokeStyle = p.mapGrid;
  ctx.lineWidth = 1;
  const step = 32;
  for (let gx = x + (w % step) / 2; gx < x + w; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
    ctx.stroke();
  }
  for (let gy = y + (h % step) / 2; gy < y + h; gy += step) {
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }

  // The public preview uses a fixed illustration independent of the exact location.
  const roadShift = hideExactCoordinates
    ? 0
    : (Math.abs(Math.sin(data.gcj02.lng * 12.9898 + data.gcj02.lat * 78.233)) - 0.5) * 34;

  ctx.strokeStyle = p.mapRoadSoft;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 16, y + h * 0.72 + roadShift * 0.4);
  ctx.quadraticCurveTo(x + w * 0.45, y + h * 0.46 - roadShift * 0.3, x + w + 16, y + h * 0.62);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x + w * 0.24 - roadShift * 0.3, y - 12);
  ctx.quadraticCurveTo(x + w * 0.38, y + h * 0.52, x + w * 0.3 + roadShift * 0.4, y + h + 12);
  ctx.stroke();

  ctx.strokeStyle = p.mapRoad;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(x - 18, y + h * 0.34 - roadShift * 0.25);
  ctx.quadraticCurveTo(x + w * 0.52, y + h * 0.54, x + w + 18, y + h * 0.28 + roadShift * 0.35);
  ctx.stroke();

  // Concentric accuracy radar rings + glowing live blue pin
  const cx = x + w / 2;
  const cy = y + h / 2 + 4;

  ctx.fillStyle = p.pinHaloOuter;
  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = p.pinHaloInner;
  ctx.beginPath();
  ctx.arc(cx, cy, 26, 0, Math.PI * 2);
  ctx.fill();

  // White halo and blue location dot
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = p.pinBlue;
  ctx.beginPath();
  ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
  ctx.fill();

  // Top-left live location pill badge
  const badgeText = '当前位置';
  ctx.font = `600 12px ${FONT_UI}`;
  const badgeW = ctx.measureText(badgeText).width + 32;
  roundedRectPath(ctx, x + 14, y + 14, badgeW, 28, 14);
  ctx.fillStyle = p.badgeBg;
  ctx.fill();
  ctx.fillStyle = p.pinBlue;
  ctx.beginPath();
  ctx.arc(x + 27, y + 28, 3.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = p.badgeText;
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, x + 36, y + 28.5);

  // Top-right accuracy badge (when available)
  if (!hideExactCoordinates && data.accuracyMeters !== null && Number.isFinite(data.accuracyMeters)) {
    const accText = `精度 ±${Math.max(1, Math.round(data.accuracyMeters))}m`;
    ctx.font = `500 11.5px ${FONT_MONO}`;
    const accW = ctx.measureText(accText).width + 20;
    roundedRectPath(ctx, x + w - accW - 14, y + 14, accW, 28, 14);
    ctx.fillStyle = p.badgeBg;
    ctx.fill();
    ctx.fillStyle = p.ink2;
    ctx.fillText(accText, x + w - accW - 4, y + 28.5);
  }

  ctx.restore();
}

function drawCoordinates(
  ctx: CanvasRenderingContext2D,
  palette: LocationCardPalette,
  data: LocationCardData,
  y: number,
  height: number,
) {
  roundedRectPath(ctx, CONTENT_X, y, CONTENT_W, height, 18);
  ctx.fillStyle = palette.bgWell;
  ctx.fill();

  const wellX = CONTENT_X + 18;
  const wellRight = CONTENT_X + CONTENT_W - 18;
  const rows = [
    ['高德坐标 (GCJ-02)', `${data.gcj02.lat.toFixed(6)}, ${data.gcj02.lng.toFixed(6)}`],
    ['标准坐标 (WGS-84)', `${data.wgs84.lat.toFixed(6)}, ${data.wgs84.lng.toFixed(6)}`],
    ['记录时间', formatLocationCaptureTime(data.capturedAt)],
  ];
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = palette.divider;
  ctx.lineWidth = 1;
  rows.forEach(([label, value], index) => {
    const rowY = y + 21 + index * 43;
    if (index > 0) {
      ctx.beginPath();
      ctx.moveTo(wellX, rowY - 21.5);
      ctx.lineTo(wellRight, rowY - 21.5);
      ctx.stroke();
    }
    ctx.font = `500 13px ${FONT_UI}`;
    ctx.fillStyle = palette.ink3;
    ctx.textAlign = 'left';
    ctx.fillText(label, wellX, rowY);

    ctx.font = index < 2 ? `600 13.5px ${FONT_MONO}` : `500 13px ${FONT_MONO}`;
    ctx.fillStyle = index < 2 ? palette.ink1 : palette.ink2;
    ctx.textAlign = 'right';
    ctx.fillText(value, wellRight, rowY);
  });
  ctx.restore();
}

export async function renderLocationCardBlob(
  data: LocationCardData,
  options?: { format?: RouteCardFormat; theme?: RouteCardTheme; hideExactCoordinates?: boolean },
): Promise<{ blob: Blob; width: number; height: number }> {
  const format = options?.format ?? 'png';
  const theme = options?.theme ?? getActiveCardTheme();
  const hideExactCoordinates = options?.hideExactCoordinates ?? true;
  const p = PALETTES[theme];
  const title = getLocationCardTitle(data, hideExactCoordinates);
  const region = hideExactCoordinates ? redactCoordinateText(data.region ?? '') : data.region;
  const address = !hideExactCoordinates && data.address !== title ? data.address : null;
  const subLine = [region, address].filter(Boolean).join(' · ');
  await ensureFonts(title, subLine);

  // Measure dynamic text heights first
  const probeCanvas = document.createElement('canvas');
  const probeCtx = probeCanvas.getContext('2d');
  if (!probeCtx) throw new Error('Canvas 2D unavailable');

  probeCtx.font = `700 24px ${FONT_UI}`;
  const titleLines = wrapText(probeCtx, title, CONTENT_W, 2);
  const titleHeight = titleLines.length * 33;

  probeCtx.font = `400 14px ${FONT_UI}`;
  const subLines = subLine ? wrapText(probeCtx, subLine, CONTENT_W, 2) : [];
  const subHeight = subLines.length > 0 ? subLines.length * 21 + 6 : 0;

  const coordCardH = 128;
  const footerH = 40;
  const cardInnerH =
    INNER_PAD + // top pad
    MAP_H +
    22 + // gap below map
    titleHeight +
    subHeight +
    (hideExactCoordinates ? 0 : 20 + coordCardH) +
    18 + // gap before footer
    footerH +
    16; // bottom pad

  const logicalHeight = OUTER_PAD * 2 + cardInnerH;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = LOGICAL_WIDTH * scale;
  canvas.height = logicalHeight * scale;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  ctx.scale(scale, scale);

  // Background canvas fill
  ctx.fillStyle = p.bgBase;
  ctx.fillRect(0, 0, LOGICAL_WIDTH, logicalHeight);

  // Main elevated rounded card
  ctx.save();
  ctx.shadowColor = p.cardShadow;
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundedRectPath(ctx, CARD_X, OUTER_PAD, CARD_W, cardInnerH, 28);
  ctx.fillStyle = p.bgCard;
  ctx.fill();
  ctx.restore();

  roundedRectPath(ctx, CARD_X, OUTER_PAD, CARD_W, cardInnerH, 28);
  ctx.strokeStyle = p.cardBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  let cursorY = OUTER_PAD + INNER_PAD;

  // 1. Stylized minimap hero
  drawMinimapHero(ctx, p, CONTENT_X, cursorY, CONTENT_W, MAP_H, data, hideExactCoordinates);
  cursorY += MAP_H + 22;

  // 2. Title + region/address
  ctx.font = `700 24px ${FONT_UI}`;
  ctx.fillStyle = p.ink1;
  ctx.textBaseline = 'top';
  for (const line of titleLines) {
    ctx.fillText(line, CONTENT_X, cursorY);
    cursorY += 33;
  }

  if (subLines.length > 0) {
    cursorY += 6;
    ctx.font = `400 14px ${FONT_UI}`;
    ctx.fillStyle = p.ink2;
    for (const line of subLines) {
      ctx.fillText(line, CONTENT_X, cursorY);
      cursorY += 21;
    }
  }

  if (!hideExactCoordinates) {
    drawCoordinates(ctx, p, data, cursorY + 20, coordCardH);
    cursorY += 20 + coordCardH;
  }
  cursorY += 18;

  // 4. Clean footer bar
  ctx.strokeStyle = p.divider;
  ctx.beginPath();
  ctx.moveTo(CONTENT_X, cursorY + 0.5);
  ctx.lineTo(CONTENT_X + CONTENT_W, cursorY + 0.5);
  ctx.stroke();

  const footerMidY = cursorY + 24;
  ctx.font = `500 12.5px ${FONT_UI}`;
  ctx.fillStyle = p.ink3;
  ctx.textBaseline = 'middle';
  ctx.fillText(APP_NAME, CONTENT_X, footerMidY);

  if (!hideExactCoordinates) {
    ctx.textAlign = 'right';
    ctx.fillStyle = p.pillText;
    ctx.font = `500 12px ${FONT_UI}`;
    ctx.fillText('支持高德 / GPS 坐标直达', CONTENT_X + CONTENT_W, footerMidY);
  }

  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const quality = format === 'jpg' ? 0.92 : undefined;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Failed to encode location card image'));
      },
      mime,
      quality,
    );
  });

  return { blob, width: canvas.width, height: canvas.height };
}
