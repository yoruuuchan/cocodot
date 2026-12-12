// Inspired by / adapted from tweeedlex/react-magic-ui (MIT).
// https://github.com/tweeedlex/react-magic-ui
// Copyright (c) 2025 tweeedlex
// MIT terms and upstream notices: THIRD_PARTY_NOTICES.md and licenses/MIT.txt.

import { GLASS_TIERS, type GlassTier } from './glassOptics';

const INTERACTIVE_SELECTOR = [
  '.ctrl-pill',
  '.mobile-basket-pill',
  '.map-ctrl-btn',
  '.map-zoom-group',
  '.ya-btn-primary',
  '.ya-btn-secondary',
  '.ya-btn-danger',
  '.ya-chip',
  '.trip-check-btn',
  '.interactive-pill',
  '.ya-segmented',
  '.am-map-fab-stack',
  '.am-glass-action-pill',
  '.am-circle-close',
  '.am-search-pill',
].join(',');

/** Elements that receive live Chromium SDF bevel refraction lenses aligned to GLASS tiers. */
const REFRACT_SELECTOR = [
  '[data-glass-tier]',
  '.ctrl-pill',
  '.mobile-basket-pill',
  '.map-ctrl-btn',
  '.map-zoom-group',
  '.search-shell',
  '.search-dropdown',
  '.filter-panel.ya-glass-strong',
  '.toast-item',
  '.map-layer-popover',
  '.inline-menu',
  '.map-mode-pill',
  '.map-pick-banner',
  '.ya-seg-thumb',
  '.ya-btn-secondary',
  '.trip-check-btn',
  '.mobile-hero-close',
  '.am-map-fab-stack',
  '.am-glass-action-pill',
  '.am-circle-close',
  '.am-popover-menu',
].join(',');

// Keep SVG backdrop filters out of Settings while isolating Android WebView tile loss.
const REFRACT_EXCLUSION_SELECTOR = '[data-glass-host], .settings-modal, .settings-modal *';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_CACHED_FILTERS = 96;

function isChromiumEngine(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /(Chrome|Chromium|Edg)\//.test(ua) && !/Firefox\//.test(ua);
}

/** Signed distance to a rounded box centered at (0,0) with half-extents (bx, by) and radius r. */
function sdRoundedBox(px: number, py: number, bx: number, by: number, r: number): number {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

interface LensFilterSpec {
  id: string;
  node: SVGFilterElement;
}

const filterCache = new Map<string, LensFilterSpec>();
let defsRoot: SVGDefsElement | null = null;

function ensureDefs(): SVGDefsElement {
  if (defsRoot && document.body.contains(defsRoot)) return defsRoot;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('id', 'ya-liquid-refract-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'fixed';
  svg.style.width = '0';
  svg.style.height = '0';
  svg.style.pointerEvents = 'none';
  svg.style.overflow = 'hidden';
  const defs = document.createElementNS(SVG_NS, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  defsRoot = defs;
  return defs;
}

function isGlassTier(value: string | undefined): value is GlassTier {
  return value === 'dew' || value === 'prism' || value === 'veil';
}

function isGlassEnabled(): boolean {
  if (typeof document === 'undefined') return true;
  return document.documentElement.getAttribute('data-glass-enabled') !== 'false';
}

function isSatelliteLayerActive(): boolean {
  return Boolean(document.querySelector('.map-stage[data-map-layer="satellite"]'));
}

function resolveGlassTier(el: HTMLElement): GlassTier {
  if (
    isSatelliteLayerActive() &&
    el.closest(
      '.top-controls, .map-controls, .map-bottom-meta, .map-pick-banner, .am-map-fab-stack, .am-search-pill, .am-detail-top, .am-route-top, .am-glass-action-pill',
    )
  ) {
    return 'veil';
  }
  const declared = el.dataset.glassTier;
  if (isGlassTier(declared)) return declared;

  if (
    el.classList.contains('search-shell') ||
    el.classList.contains('basket-pill') ||
    el.classList.contains('mobile-basket-pill') ||
    el.classList.contains('ya-seg-thumb') ||
    el.classList.contains('map-mode-pill')
  ) {
    return 'prism';
  }
  if (
    el.classList.contains('search-dropdown') ||
    el.classList.contains('filter-panel') ||
    el.classList.contains('toast-item') ||
    el.classList.contains('map-layer-popover') ||
    el.classList.contains('inline-menu')
  ) {
    return 'veil';
  }
  return 'dew';
}

/**
 * Generates an exact convex-bevel Snell's law displacement map + Fresnel rim specular overlay
 * for a rounded-rect GLASS lens of size (w, h) and corner radius r, driven by GLASS_TIERS[tier].
 *
 * Zero-blur guarantee: no feGaussianBlur is ever inserted for `dew` or `prism`.
 * Center pixels stay neutral (R=128, G=128) => 100% crystal-clear transparent center.
 */
function getOrCreateRefractFilter(
  rawW: number,
  rawH: number,
  rawR: number,
  tier: GlassTier,
  isCompact: boolean,
): string {
  const spec = GLASS_TIERS[tier];
  const quant = rawW > 220 || rawH > 220 ? 4 : 2;
  const w = Math.max(24, Math.round(rawW / quant) * quant);
  const h = Math.max(20, Math.round(rawH / quant) * quant);
  const r = Math.min(Math.round(rawR), Math.floor(Math.min(w, h) / 2));

  // Match GLASS liquidGL bevelWidth ratio (dew: 0.145, prism: 0.163, veil: 0.118) of min dimension
  const minDim = Math.min(w, h);
  const bevelWidthRatio = tier === 'prism' ? 0.163 : tier === 'dew' ? 0.145 : 0.118;
  const targetBevel = Math.round(minDim * bevelWidthRatio);
  const bevel = Math.max(6, Math.min(targetBevel, isCompact ? 10 : 15));
  const scalePx = Math.round((isCompact ? 14 : 22) * spec.refraction);
  const key = `${tier}-${w}x${h}r${r}b${bevel}s${scalePx}`;

  const cached = filterCache.get(key);
  if (cached && defsRoot?.contains(cached.node)) {
    return cached.id;
  }

  const dispCanvas = document.createElement('canvas');
  dispCanvas.width = w;
  dispCanvas.height = h;
  const dispCtx = dispCanvas.getContext('2d');

  const specCanvas = document.createElement('canvas');
  specCanvas.width = w;
  specCanvas.height = h;
  const specCtx = specCanvas.getContext('2d');

  if (!dispCtx || !specCtx) return '';

  const dispImg = dispCtx.createImageData(w, h);
  const specImg = specCtx.createImageData(w, h);
  const dData = dispImg.data;
  const sData = specImg.data;

  const halfW = w / 2;
  const halfH = h / 2;
  const eps = 1.0;
  const innerSafeX = Math.max(0, halfW - r - bevel - 1);
  const innerSafeY = Math.max(0, halfH - r - bevel - 1);
  const specScale = spec.specular / 1.15;
  const rimWidth = tier === 'prism' ? 2.6 : tier === 'dew' ? 2.4 : 2.0;

  for (let y = 0; y < h; y += 1) {
    const py = y + 0.5 - halfH;
    const absPy = Math.abs(py);
    const inSafeY = absPy < innerSafeY;

    for (let x = 0; x < w; x += 1) {
      const px = x + 0.5 - halfW;
      const idx = (y * w + x) * 4;

      if (inSafeY && Math.abs(px) < innerSafeX) {
        dData[idx] = 128;
        dData[idx + 1] = 128;
        dData[idx + 2] = 128;
        dData[idx + 3] = 255;
        sData[idx] = 255;
        sData[idx + 1] = 255;
        sData[idx + 2] = 255;
        sData[idx + 3] = 0;
        continue;
      }

      const sd = sdRoundedBox(px, py, halfW, halfH, r);
      const inward = -sd;

      let rChan = 128;
      let gChan = 128;
      let specAlpha = 0;

      if (inward >= 0 && inward < bevel) {
        const t = inward / bevel;
        const gx =
          sdRoundedBox(px + eps, py, halfW, halfH, r) -
          sdRoundedBox(px - eps, py, halfW, halfH, r);
        const gy =
          sdRoundedBox(px, py + eps, halfW, halfH, r) -
          sdRoundedBox(px, py - eps, halfW, halfH, r);
        const gLen = Math.hypot(gx, gy) || 1;
        const nx = gx / gLen;
        const ny = gy / gLen;

        // Match GLASS liquidGL optical profile: edge * refraction + pow(edge, 10) * bevelDepth
        // Keeps lens center completely flat and focuses curved bending sharply along the outer lip
        const u = 1 - t;
        const smooth = u * u * (3 - 2 * u);
        const mag = smooth * 0.4 + Math.pow(smooth, 4.5) * 0.6;
        rChan = Math.max(0, Math.min(255, Math.round(128 - nx * mag * 127)));
        gChan = Math.max(0, Math.min(255, Math.round(128 - ny * mag * 127)));

        // Razor-fine Fresnel rim glint along top-left key light and subtle bottom-right bounce
        if (inward < rimWidth) {
          const rimFade = 1 - inward / rimWidth;
          const topLeftLight = Math.max(0, -nx * 0.65 - ny * 0.76);
          const bottomRightBounce = Math.max(0, nx * 0.55 + ny * 0.83) * 0.35;
          const glint = Math.pow(topLeftLight, 2.0) + Math.pow(bottomRightBounce, 2.4);
          specAlpha = Math.min(0.42, rimFade * rimFade * (0.06 + glint * 0.44) * specScale);
        }
      }

      dData[idx] = rChan;
      dData[idx + 1] = gChan;
      dData[idx + 2] = 128;
      dData[idx + 3] = 255;

      sData[idx] = 255;
      sData[idx + 1] = 255;
      sData[idx + 2] = 255;
      sData[idx + 3] = Math.round(specAlpha * 255);
    }
  }

  dispCtx.putImageData(dispImg, 0, 0);
  specCtx.putImageData(specImg, 0, 0);

  const dispUrl = dispCanvas.toDataURL('image/png');
  const specUrl = specCanvas.toDataURL('image/png');
  const id = `ya-lg-${key}`;
  const defs = ensureDefs();

  if (filterCache.size >= MAX_CACHED_FILTERS) {
    const oldestKey = filterCache.keys().next().value;
    if (oldestKey) {
      const oldest = filterCache.get(oldestKey);
      oldest?.node.remove();
      filterCache.delete(oldestKey);
    }
  }

  const filter = document.createElementNS(SVG_NS, 'filter');
  filter.setAttribute('id', id);
  filter.setAttribute('x', '0%');
  filter.setAttribute('y', '0%');
  filter.setAttribute('width', '100%');
  filter.setAttribute('height', '100%');
  filter.setAttribute('color-interpolation-filters', 'sRGB');

  const mk = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    filter.appendChild(el);
  };

  mk('feImage', {
    href: dispUrl,
    x: '0',
    y: '0',
    width: String(w),
    height: String(h),
    preserveAspectRatio: 'none',
    result: 'dispMap',
  });

  // Physical RGB chromatic aberration strictly aligned to GLASS Design System optics.json
  // (webLiquidGL aberration: prism 0.28, dew 0.18, veil 0.06; direct +/- split as in liquidGL.js)
  const aberration = tier === 'prism' ? 0.28 : tier === 'dew' ? 0.18 : 0.06;
  const rScale = (scalePx * (1 + aberration)).toFixed(1);
  const gScale = scalePx.toFixed(1);
  const bScale = (scalePx * (1 - aberration)).toFixed(1);

  mk('feDisplacementMap', {
    in: 'SourceGraphic',
    in2: 'dispMap',
    scale: rScale,
    xChannelSelector: 'R',
    yChannelSelector: 'G',
    result: 'dispR',
  });
  mk('feDisplacementMap', {
    in: 'SourceGraphic',
    in2: 'dispMap',
    scale: gScale,
    xChannelSelector: 'R',
    yChannelSelector: 'G',
    result: 'dispG',
  });
  mk('feDisplacementMap', {
    in: 'SourceGraphic',
    in2: 'dispMap',
    scale: bScale,
    xChannelSelector: 'R',
    yChannelSelector: 'G',
    result: 'dispB',
  });

  mk('feColorMatrix', {
    in: 'dispR',
    type: 'matrix',
    values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
    result: 'rChan',
  });
  mk('feColorMatrix', {
    in: 'dispG',
    type: 'matrix',
    values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
    result: 'gChan',
  });
  mk('feColorMatrix', {
    in: 'dispB',
    type: 'matrix',
    values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0',
    result: 'bChan',
  });

  mk('feBlend', { in: 'rChan', in2: 'gChan', mode: 'screen', result: 'rg' });
  mk('feBlend', { in: 'rg', in2: 'bChan', mode: 'screen', result: 'chromatic' });

  // Zero blur for dew & prism: feed crisp chromatic result straight into Fresnel specular rim
  mk('feImage', {
    href: specUrl,
    x: '0',
    y: '0',
    width: String(w),
    height: String(h),
    preserveAspectRatio: 'none',
    result: 'fresnelRim',
  });
  mk('feBlend', { in: 'chromatic', in2: 'fresnelRim', mode: 'screen' });

  defs.appendChild(filter);
  filterCache.set(key, { id, node: filter });
  return id;
}

function buildBackdropValue(tier: GlassTier, filterId: string): string {
  const spec = GLASS_TIERS[tier];
  if (tier === 'prism') {
    return `url(#${filterId}) saturate(124%) contrast(1.09)`;
  }
  if (tier === 'veil') {
    return `blur(${spec.blurPx}px) url(#${filterId}) saturate(112%)`;
  }
  return `url(#${filterId}) saturate(118%) contrast(1.06)`;
}

/**
 * Cheaply: does the browser lay this element out at all? A page kept in the DOM but hidden
 * (`display: none` on an ancestor) has no glass to paint, and reading its box and computed style
 * would still cost a layout read for every element of it on each scan.
 */
function isRendered(el: HTMLElement): boolean {
  if (!el.isConnected) return false
  const check = (
    el as HTMLElement & { checkVisibility?: (options?: { checkVisibilityCSS?: boolean }) => boolean }
  ).checkVisibility
  return typeof check === 'function' ? check.call(el, { checkVisibilityCSS: true }) : true
}

function applyRefractionToElement(el: HTMLElement): void {
  if (!isGlassEnabled() || el.matches(REFRACT_EXCLUSION_SELECTOR)) {
    if (el.dataset.lgFilter) {
      delete el.dataset.lgFilter;
      el.style.removeProperty('backdrop-filter');
      el.style.removeProperty('-webkit-backdrop-filter');
    }
    return;
  }
  if (el.classList.contains('trip-check-btn') && el.classList.contains('checked')) {
    if (el.dataset.lgFilter) {
      delete el.dataset.lgFilter;
      el.style.removeProperty('backdrop-filter');
      el.style.removeProperty('-webkit-backdrop-filter');
    }
    return;
  }
  if (!isRendered(el)) return;
  const rect = el.getBoundingClientRect();
  if (rect.width < 22 || rect.height < 18) return;
  const style = window.getComputedStyle(el);
  const parsedR = parseFloat(style.borderTopLeftRadius) || 12;
  const radius = Math.min(parsedR, Math.min(rect.width, rect.height) / 2);

  const tier = resolveGlassTier(el);
  const isCompact =
    el.classList.contains('ya-seg-thumb') ||
    el.classList.contains('map-mode-pill') ||
    el.classList.contains('trip-check-btn') ||
    el.classList.contains('mobile-hero-close');

  const filterId = getOrCreateRefractFilter(rect.width, rect.height, radius, tier, isCompact);
  if (!filterId) return;

  const signature = `${tier}:${filterId}`;
  if (el.dataset.lgFilter !== signature) {
    const nextVal = buildBackdropValue(tier, filterId);
    el.dataset.lgFilter = signature;
    el.style.backdropFilter = nextVal;
    el.style.setProperty('-webkit-backdrop-filter', nextVal);
  }
}

/**
 * Initializes the GLASS Design System live optical engine:
 * 1. On Chromium: attaches live zero-blur Snell-bevel + RGB dispersion SVG refraction lenses
 *    keyed by `data-glass-tier="prism" | "dew" | "veil"` (with automatic `veil` guardrail over
 *    satellite map imagery).
 * 2. On all browsers: tracks pointer catchlight angle (--lg-x/--lg-y/--lg-angle) and tactile
 *    press glint flash (.lg-flash).
 */
export function initLiquidGlassPointer(): void {
  if (typeof window === 'undefined') return;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const enableRefract = isChromiumEngine() && !reducedMotion;

  if (enableRefract) {
    const tracked = new WeakSet<HTMLElement>();
    let pending = false;
    let deferredAfterMotion = false;
    const isGlassMotionActive = () =>
      document.documentElement.dataset.glassMotion === 'true';

    const clearRefractionFromElement = (node: HTMLElement) => {
      if (node.dataset.lgFilter) {
        delete node.dataset.lgFilter;
        node.style.removeProperty('backdrop-filter');
        node.style.removeProperty('-webkit-backdrop-filter');
      }
    };

    const resizeObs = new ResizeObserver((entries) => {
      if (isGlassMotionActive()) {
        deferredAfterMotion = true;
        return;
      }
      for (const entry of entries) {
        if (entry.target instanceof HTMLElement) {
          if (!entry.target.matches(REFRACT_SELECTOR) || entry.target.matches(REFRACT_EXCLUSION_SELECTOR)) {
            resizeObs.unobserve(entry.target);
            tracked.delete(entry.target);
            clearRefractionFromElement(entry.target);
            continue;
          }
          applyRefractionToElement(entry.target);
        }
      }
    });

    const scan = () => {
      pending = false;
      if (isGlassMotionActive()) {
        deferredAfterMotion = true;
        return;
      }
      if (!isGlassEnabled()) {
        document.querySelectorAll<HTMLElement>('[data-lg-filter]').forEach((node) => {
          resizeObs.unobserve(node);
          tracked.delete(node);
          clearRefractionFromElement(node);
        });
        return;
      }
      const activeNodes = new Set(
        Array.from(document.querySelectorAll<HTMLElement>(REFRACT_SELECTOR)).filter(
          (el) => !el.matches(REFRACT_EXCLUSION_SELECTOR) && isRendered(el),
        ),
      );
      document.querySelectorAll<HTMLElement>('[data-lg-filter]').forEach((node) => {
        if (!activeNodes.has(node)) {
          resizeObs.unobserve(node);
          tracked.delete(node);
          clearRefractionFromElement(node);
        }
      });
      activeNodes.forEach((node) => {
        if (!tracked.has(node)) {
          tracked.add(node);
          resizeObs.observe(node);
        }
        applyRefractionToElement(node);
      });
    };

    const scheduleScan = () => {
      if (pending) return;
      pending = true;
      window.requestAnimationFrame(scan);
    };

    const mutObs = new MutationObserver(scheduleScan);
    mutObs.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-map-layer', 'data-glass-tier', 'data-glass-enabled'],
    });
    window.addEventListener('glass-motion-end', () => {
      if (!deferredAfterMotion) return;
      deferredAfterMotion = false;
      scheduleScan();
    });
    scheduleScan();
  }

  if (reducedMotion) return;

  const finePointer = window.matchMedia?.('(pointer: fine)').matches ?? false;
  let activeEl: HTMLElement | null = null;

  const clearActive = () => {
    if (!activeEl) return;
    activeEl.style.removeProperty('--lg-x');
    activeEl.style.removeProperty('--lg-y');
    activeEl.style.removeProperty('--lg-glow');
    activeEl.style.removeProperty('--lg-angle');
    activeEl = null;
  };

  if (finePointer) {
    window.addEventListener(
      'pointermove',
      (event: PointerEvent) => {
        if (!isGlassEnabled()) {
          clearActive();
          return;
        }
        const target =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>(INTERACTIVE_SELECTOR)
            : null;
        if (target !== activeEl) {
          clearActive();
          activeEl = target;
        }
        if (!target) return;
        const rect = target.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const relX = (event.clientX - rect.left) / rect.width;
        const relY = (event.clientY - rect.top) / rect.height;
        const xPct = Math.max(0, Math.min(100, relX * 100));
        const yPct = Math.max(0, Math.min(100, relY * 100));
        const angleDeg = (Math.atan2(relY - 0.5, relX - 0.5) * 180) / Math.PI + 90;

        target.style.setProperty('--lg-x', `${xPct.toFixed(1)}%`);
        target.style.setProperty('--lg-y', `${yPct.toFixed(1)}%`);
        target.style.setProperty('--lg-angle', `${angleDeg.toFixed(1)}deg`);
        target.style.setProperty('--lg-glow', '1');
      },
      { passive: true },
    );

    window.addEventListener('pointerleave', clearActive, { passive: true });
    window.addEventListener('blur', clearActive, { passive: true });
  }

  // Tactile specular glint flash on click/tap (desktop & mobile)
  window.addEventListener(
    'pointerdown',
    (event: PointerEvent) => {
      if (!isGlassEnabled()) return;
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>(INTERACTIVE_SELECTOR)
          : null;
      if (!target || target.matches(':disabled')) return;
      const rect = target.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const xPct = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
        const yPct = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100));
        target.style.setProperty('--lg-x', `${xPct.toFixed(1)}%`);
        target.style.setProperty('--lg-y', `${yPct.toFixed(1)}%`);
      }
      target.classList.remove('lg-flash');
      void target.offsetWidth;
      target.classList.add('lg-flash');
      window.setTimeout(() => target.classList.remove('lg-flash'), 460);
    },
    { passive: true },
  );
}
