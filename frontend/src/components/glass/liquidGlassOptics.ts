// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from 9und30/glassy-liquid (MIT).
// https://github.com/9und30/glassy-liquid
// Copyright (c) 2026 thirtynine (MIT) — Adapted by CocoDot
// MIT terms and upstream notices: THIRD_PARTY_NOTICES.md and licenses/MIT.txt.

/**
 * Shared optical lens map generators, raw RGBA8 PNG encoder, and analytic
 * SwiftUI-style damped spring solver for iOS 26 Liquid Glass controls
 * (`LiquidGlassSwitch`, `LiquidGlassSegmented`).
 *
 * Optical bezel profile, SVG displacement filter graph, and analytic spring
 * solver adapted from 9und30/glassy-liquid (MIT License).
 */

export interface SpringConfig {
  duration: number;
  bounce: number;
}

export const LIQUID_SPRINGS = {
  press: { duration: 0.22, bounce: 0.18 },
  release: { duration: 0.5, bounce: 0.38 },
  glow: { duration: 0.38, bounce: 0 },
  track: { duration: 0.15, bounce: 0 },
  toggle: { duration: 0.36, bounce: 0.26 },
} as const satisfies Record<string, SpringConfig>;

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

export class AnalyticSpring {
  value: number;
  target: number;
  velocity = 0;
  private omega = 0;
  private zeta = 1;

  constructor(value: number, config: SpringConfig) {
    this.value = value;
    this.target = value;
    this.configure(config);
  }

  configure({ duration, bounce }: SpringConfig): void {
    const d = Math.max(1e-3, duration);
    const b = clamp(bounce, -0.99, 0.99);
    this.omega = (2 * Math.PI) / d;
    this.zeta = b >= 0 ? 1 - b : 1 / (1 + b);
  }

  to(target: number, config?: SpringConfig): void {
    if (config) this.configure(config);
    this.target = target;
  }

  set(value: number): void {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  get settled(): boolean {
    return this.value === this.target && this.velocity === 0;
  }

  step(dt: number): void {
    if (this.settled || !(dt > 0)) return;
    const w = this.omega;
    const z = this.zeta;
    const x0 = this.value - this.target;
    const v0 = this.velocity;
    let x: number;
    let v: number;

    if (z < 1) {
      const wd = w * Math.sqrt(1 - z * z);
      const e = Math.exp(-z * w * dt);
      const b = (v0 + z * w * x0) / wd;
      const c = Math.cos(wd * dt);
      const s = Math.sin(wd * dt);
      x = e * (x0 * c + b * s);
      v = e * ((b * wd - z * w * x0) * c - (x0 * wd + z * w * b) * s);
    } else if (z === 1) {
      const e = Math.exp(-w * dt);
      const b = v0 + w * x0;
      x = e * (x0 + b * dt);
      v = e * (b - w * (x0 + b * dt));
    } else {
      const r = w * Math.sqrt(z * z - 1);
      const r1 = -z * w + r;
      const r2 = -z * w - r;
      const c2 = (v0 - r1 * x0) / (r2 - r1);
      const c1 = x0 - c2;
      const e1 = Math.exp(r1 * dt);
      const e2 = Math.exp(r2 * dt);
      x = c1 * e1 + c2 * e2;
      v = c1 * r1 * e1 + c2 * r2 * e2;
    }

    const scale = Math.max(1, Math.abs(this.target));
    if (Math.abs(x) < 5e-4 * scale && Math.abs(v) < 5e-3 * scale) {
      this.value = this.target;
      this.velocity = 0;
    } else {
      this.value = this.target + x;
      this.velocity = v;
    }
  }
}

/* ---------- Exact raw RGBA8 PNG encoder (color-management-free for displacement maps) ---------- */

let crcTable: Uint32Array | undefined;

function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i += 1) {
    c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function encodeRawPngDataUrl(width: number, height: number, rgba: Uint8ClampedArray): string {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let o = 2;
  for (let i = 0; i < blocks; i += 1) {
    const start = i * 65535;
    const len = Math.min(65535, raw.length - start);
    zlib[o++] = i === blocks - 1 ? 1 : 0;
    zlib[o++] = len & 0xff;
    zlib[o++] = (len >>> 8) & 0xff;
    zlib[o++] = ~len & 0xff;
    zlib[o++] = (~len >>> 8) & 0xff;
    zlib.set(raw.subarray(start, start + len), o);
    o += len;
  }
  const ad = adler32(raw);
  zlib[o++] = (ad >>> 24) & 0xff;
  zlib[o++] = (ad >>> 16) & 0xff;
  zlib[o++] = (ad >>> 8) & 0xff;
  zlib[o] = ad & 0xff;

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const chunks: Array<[string, Uint8Array]> = [
    ['IHDR', ihdr],
    ['IDAT', zlib],
    ['IEND', new Uint8Array(0)],
  ];
  let total = 8;
  for (const [, data] of chunks) total += 12 + data.length;

  const png = new Uint8Array(total);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(png.buffer);
  let p = 8;
  for (const [type, data] of chunks) {
    view.setUint32(p, data.length);
    for (let i = 0; i < 4; i += 1) png[p + 4 + i] = type.charCodeAt(i);
    png.set(data, p + 8);
    view.setUint32(p + 8 + data.length, crc32(png, p + 4, p + 8 + data.length));
    p += 12 + data.length;
  }

  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < png.length; i += chunk) {
    binary += String.fromCharCode(...png.subarray(i, i + chunk));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}

/* ---------- Snell-Descartes capsule lens optical map generators ---------- */

function lipSurfaceHeight(t: number): number {
  const x = clamp(t, 0, 1);
  const convex = Math.pow(1 - Math.pow(1 - x, 4), 0.25);
  const concave = 1 - convex;
  const s = x * x * x * (x * (x * 6 - 15) + 10);
  return convex * (1 - s) + (0.62 + 0.38 * concave) * s;
}

let cachedLipProfile: Float32Array | null = null;

function getLipProfile(): Float32Array {
  if (cachedLipProfile) return cachedLipProfile;
  const samples = 256;
  const raw = new Float32Array(samples);
  let peak = 0;
  const ior = 1.5;
  const floatH = 0.55;
  const h = 1e-4;
  for (let i = 0; i < samples; i += 1) {
    const t = (i + 0.5) / samples;
    const a = Math.max(0, t - h);
    const b = Math.min(1, t + h);
    const slope = (lipSurfaceHeight(b) - lipSurfaceHeight(a)) / (b - a);
    const alpha = Math.atan(Math.abs(slope));
    const theta = Math.asin(clamp(Math.sin(alpha) / ior, -1, 1));
    const deviation = alpha - theta;
    const height = floatH + lipSurfaceHeight(t);
    const v = Math.sign(slope) * height * Math.tan(deviation);
    raw[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  const values = new Float32Array(samples);
  if (peak > 0) {
    for (let i = 0; i < samples; i += 1) values[i] = raw[i]! / peak;
  }
  values[samples - 1] = 0;
  cachedLipProfile = values;
  return values;
}

function sampleLipProfile(t: number): number {
  if (t >= 1) return 0;
  const table = getLipProfile();
  const n = table.length;
  const x = clamp(t, 0, 1) * n - 0.5;
  if (x <= 0) return table[0]!;
  const i = Math.floor(x);
  const f = x - i;
  const a = table[i]!;
  const b = i + 1 < n ? table[i + 1]! : 0;
  return a + (b - a) * f;
}

function capsuleField(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): { depth: number; nx: number; ny: number } {
  const sx = x < w / 2 ? 1 : -1;
  const sy = y < h / 2 ? 1 : -1;
  const lx = sx > 0 ? x : w - x;
  const ly = sy > 0 ? y : h - y;
  const px = w / 2 - lx;
  const py = h / 2 - ly;
  const qx = px - (w / 2 - r);
  const qy = py - (h / 2 - r);
  let depth: number;
  let nx: number;
  let ny: number;
  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy);
    depth = r - len;
    nx = len > 1e-6 ? -qx / len : -Math.SQRT1_2;
    ny = len > 1e-6 ? -qy / len : -Math.SQRT1_2;
  } else if (qx > qy) {
    depth = r - qx;
    nx = -1;
    ny = 0;
  } else {
    depth = r - qy;
    nx = 0;
    ny = -1;
  }
  return { depth, nx: nx * sx, ny: ny * sy };
}

export interface LensTextures {
  displacementUrl: string;
  zoomUrl: string;
  rimLightUrl: string;
  rimDarkUrl: string;
  toneTableValues: string;
}

const lensTextureCache = new Map<string, LensTextures>();
let cachedZoomUrl: string | undefined;

function getZoomGradientUrl(): string {
  if (cachedZoomUrl) return cachedZoomUrl;
  const n = 48;
  const px = new Uint8ClampedArray(n * n * 4);
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const o = (j * n + i) * 4;
      px[o] = Math.round(255 * (1 - (i + 0.5) / n));
      px[o + 1] = Math.round(255 * (1 - (j + 0.5) / n));
      px[o + 2] = 128;
      px[o + 3] = 255;
    }
  }
  cachedZoomUrl = encodeRawPngDataUrl(n, n, px);
  return cachedZoomUrl;
}

function buildRimUrl(
  widthCss: number,
  heightCss: number,
  dpr: number,
  dark: boolean,
): string {
  const pw = Math.max(2, Math.round(widthCss * dpr));
  const ph = Math.max(2, Math.round(heightCss * dpr));
  const px = new Uint8ClampedArray(pw * ph * 4);
  const r = Math.min(widthCss, heightCss) / 2;
  const angle = (-135 * Math.PI) / 180;
  const lx = Math.cos(angle);
  const ly = Math.sin(angle);
  const aa = 1 / dpr;

  const rimWidth = 1.15;
  const glowWidth = 5.2;
  const intensity = dark ? 0.92 : 1.0;
  const glowIntensity = dark ? 0.34 : 0.42;
  const shadeStrength = dark ? 0.24 : 0.12;
  const backStrength = 0.65;
  const ambient = dark ? 0.16 : 0.22;

  for (let j = 0; j < ph; j += 1) {
    const y = (j + 0.5) / dpr;
    for (let i = 0; i < pw; i += 1) {
      const x = (i + 0.5) / dpr;
      const { depth, nx, ny } = capsuleField(x, y, widthCss, heightCss, r);
      const coverage = clamp(0.5 + depth / aa, 0, 1);
      if (coverage <= 0) continue;

      const facing = nx * lx + ny * ly;
      const front = Math.pow(Math.max(0, facing), 2.1);
      const back = Math.pow(Math.max(0, -facing), 2.5) * backStrength;
      const dir = clamp(ambient + front + back, 0, 1);

      const line =
        coverage *
        clamp((rimWidth + 0.6 - depth) / aa + 0.5, 0, 1) *
        clamp(depth / aa + 0.5, 0, 1);
      const glow =
        coverage *
        Math.exp(-Math.max(0, depth - rimWidth * 0.4) / glowWidth) *
        clamp(depth / aa + 0.5, 0, 1);
      const highlight = clamp((line * intensity + glow * glowIntensity) * dir, 0, 1);

      const shadeBand =
        coverage *
        clamp((rimWidth + 1.1 - depth) / aa + 0.5, 0, 1) *
        clamp((depth - rimWidth * 0.35) / aa + 0.5, 0, 1);
      const shade = shadeBand * shadeStrength * (1 - Math.min(1, front * 1.35));

      const alpha = highlight + shade * (1 - highlight);
      if (alpha <= 0.002) continue;
      const light = highlight / alpha;
      const c = Math.round(255 * light);
      const o = (j * pw + i) * 4;
      px[o] = c;
      px[o + 1] = c;
      px[o + 2] = c;
      px[o + 3] = Math.round(255 * alpha);
    }
  }
  return encodeRawPngDataUrl(pw, ph, px);
}

export function getCapsuleLensTextures(
  liftedW: number,
  liftedH: number,
  bezel: number,
): LensTextures {
  const safeW = Math.max(12, Math.round(liftedW));
  const safeH = Math.max(12, Math.round(liftedH));
  const dpr =
    typeof window !== 'undefined'
      ? Math.min(2, Math.max(1, Math.round((window.devicePixelRatio || 1) * 2) / 2))
      : 1;
  const key = `${safeW}|${safeH}|${bezel}|${dpr}`;
  const cached = lensTextureCache.get(key);
  if (cached) return cached;

  const pw = Math.max(2, Math.round(safeW * dpr));
  const ph = Math.max(2, Math.round(safeH * dpr));
  const dispPx = new Uint8ClampedArray(pw * ph * 4);
  const r = Math.min(safeW, safeH) / 2;
  const encode = (v: number) => clamp(Math.round(127.5 + v * 127.5), 0, 255);

  for (let j = 0; j < ph; j += 1) {
    const y = (j + 0.5) / dpr;
    for (let i = 0; i < pw; i += 1) {
      const x = (i + 0.5) / dpr;
      const { depth, nx, ny } = capsuleField(x, y, safeW, safeH, r);
      const mag = bezel > 0 ? sampleLipProfile(Math.max(0, depth) / bezel) : 0;
      const vx = -nx * mag;
      const vy = -ny * mag;
      const o = (j * pw + i) * 4;
      dispPx[o] = encode(vx);
      dispPx[o + 1] = encode(vy);
      dispPx[o + 2] = 128;
      dispPx[o + 3] = 255;
    }
  }

  const toneSteps: string[] = [];
  for (let i = 0; i <= 16; i += 1) {
    const v = i / 16;
    const lifted = v + 0.09 * Math.pow(1 - v, 2);
    toneSteps.push(clamp(lifted, 0, 1).toFixed(4));
  }

  const textures: LensTextures = {
    displacementUrl: encodeRawPngDataUrl(pw, ph, dispPx),
    zoomUrl: getZoomGradientUrl(),
    rimLightUrl: buildRimUrl(safeW, safeH, dpr, false),
    rimDarkUrl: buildRimUrl(safeW, safeH, dpr, true),
    toneTableValues: toneSteps.join(' '),
  };

  if (lensTextureCache.size > 32) {
    const firstKey = lensTextureCache.keys().next().value;
    if (firstKey) lensTextureCache.delete(firstKey);
  }
  lensTextureCache.set(key, textures);
  return textures;
}

let cachedBackdropSvgSupport: boolean | undefined;

export function supportsChromiumBackdropSvg(): boolean {
  if (cachedBackdropSvgSupport !== undefined) return cachedBackdropSvgSupport;
  if (typeof window === 'undefined' || typeof CSS === 'undefined' || !CSS.supports) {
    cachedBackdropSvgSupport = false;
    return false;
  }
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const chromium = !ios && /Chrome\/|Chromium\/|Edg\//.test(ua) && !/Firefox\//.test(ua);
  cachedBackdropSvgSupport = chromium && CSS.supports('backdrop-filter', 'url(#a)');
  return cachedBackdropSvgSupport;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
