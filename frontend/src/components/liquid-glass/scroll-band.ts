// The sheet's scrolling list as one vertical band of pixels the glass can read: painted with
// `drawDom`, uploaded once, and then sampled at the current scroll offset with no picture and no
// upload at all while the list moves.
//
// The band is anchored to the *content*: `bandContentStart` is the content offset of its first row.
// A list shorter than the band is taken in one go; a longer one is taken as a window that follows
// the scroll (repainted when the glass nears the end of it), so any length keeps reading the band.

import { drawDom } from './dom-snapshot'
import { isGlassEnginePaused, isGlassSheetMotionActive, setGlassScrollBand } from './engine'

export type ScrollBandFrame = { canvasLeft: number; canvasTop: number; width: number; height: number }
export type ScrollBandPlan = {
  scene: 'band'
  sourceRect: { left: number; top: number; width: number; height: number }
}
/** The sheet's colour at this moment: its RGB triplet and the alpha the fill is painted with. */
export type ScrollBandPaint = { rgb: string; alpha: number }

/** Content kept above the list's first row (CSS px), so a small upward scroll still finds pixels. */
const HEAD = 60
const MIN_CSS_H = 240
/** Never taller than this (CSS px): 960 × 2 = 1920 device px, inside every texture limit. */
const MAX_CSS_H = 960
const MAX_DEVICE_H = 2048
/** Where the glass sits inside a sliding window, and how much scroll room is kept below it. */
const WINDOW_BACK = 320
const WINDOW_AHEAD = 240
/** The sheet's fixed frost radius (must match `.am-sheet-frost`): the band's own floor is blurred alike. */
const FROST_BLUR = 10

export type ScrollBand = ReturnType<typeof createScrollBand>

export function createScrollBand(options: {
  scroll: () => HTMLElement | null
  paint: () => ScrollBandPaint
  map: () => HTMLCanvasElement | null
}) {
  let canvas: HTMLCanvasElement | null = null
  let ctx: CanvasRenderingContext2D | null = null
  let el: HTMLElement | null = null
  let observer: MutationObserver | null = null
  let dirty = true
  let version = 0
  let painted = false
  let capturedTop = NaN
  let bandContentStart = -HEAD
  let bandLeft = 0
  let bandW = 0
  let bandH = 0
  let sliding = false
  let lastTop = NaN

  const attach = (target: HTMLElement) => {
    if (el === target && observer) return
    observer?.disconnect()
    el = target
    observer = new MutationObserver(() => {
      dirty = true
    })
    observer.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'data-glass-tier', 'hidden', 'inert'],
    })
    dirty = true
  }

  const release = () => {
    version += 1
    setGlassScrollBand(null, version)
    observer?.disconnect()
    observer = null
    el = null
    canvas = null
    ctx = null
    painted = false
    dirty = true
    capturedTop = NaN
    lastTop = NaN
  }

  const capture = (frame: ScrollBandFrame, scrollTop: number): boolean => {
    const target = el
    if (!target) return false
    const rect = target.getBoundingClientRect()
    if (!(rect.width > 0) || !(rect.height > 0)) return false
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const whole = target.scrollHeight + HEAD <= MAX_CSS_H
    sliding = !whole
    bandContentStart = whole ? -HEAD : Math.max(-HEAD, Math.floor(scrollTop - WINDOW_BACK))
    bandLeft = Math.floor(frame.canvasLeft - 8)
    bandW = Math.max(32, Math.ceil(frame.width) + 16)
    bandH = Math.min(
      MAX_CSS_H,
      Math.max(MIN_CSS_H, whole ? target.scrollHeight + HEAD + 24 : MAX_CSS_H),
    )
    if (bandH * dpr > MAX_DEVICE_H) bandH = Math.floor(MAX_DEVICE_H / dpr)
    const width = Math.max(2, Math.round(bandW * dpr))
    const height = Math.max(2, Math.round(bandH * dpr))
    if (!canvas) {
      canvas = document.createElement('canvas')
      ctx = canvas.getContext('2d')
    }
    if (!canvas || !ctx) return false
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    // The band's row 0 is the content `bandContentStart`, which sits at this viewport row now.
    const top = rect.top - scrollTop + bandContentStart
    const { rgb, alpha } = options.paint()
    // Floor: what the sheet's own fill covers there. Under it, where the fill is not yet opaque, the
    // blurred map shows through exactly as it does behind `.am-sheet-frost` — the glass then matches
    // the sheet beside it instead of showing a bare, sharp map.
    const map = alpha < 0.999 ? options.map() : null
    if (map && map.width > 0 && map.height > 0) {
      const scale = map.width / Math.max(1, window.innerWidth)
      ctx.save()
      ctx.filter = `blur(${FROST_BLUR}px) saturate(1.35)`
      ctx.globalAlpha = 1 - alpha
      try {
        ctx.drawImage(map, bandLeft * scale, top * scale, bandW * scale, bandH * scale, 0, 0, bandW, bandH)
      } catch {
        // A map canvas that cannot be read leaves the flat fill: still no bare map through the glass.
      }
      ctx.restore()
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = `rgb(${rgb})`
    if (alpha >= 0.999 || !map) {
      ctx.fillRect(0, 0, bandW, bandH)
    } else {
      ctx.globalAlpha = alpha
      ctx.fillRect(0, 0, bandW, bandH)
      ctx.globalAlpha = 1
    }
    let stale = false
    try {
      drawDom(ctx, target, {
        origin: { left: bandLeft, top },
        region: { left: bandLeft, top, right: bandLeft + bandW, bottom: top + bandH },
        ignoreRootClip: true,
        onStale: () => {
          stale = true
        },
      })
    } catch {
      dirty = true
      return false
    }
    capturedTop = rect.top
    painted = true
    // A picture that is missing (an image still loading) asks for one more paint when it arrives.
    dirty = stale
    version += 1
    setGlassScrollBand(canvas, version)
    return true
  }

  const covered = (frame: ScrollBandFrame, rect: DOMRect, scrollTop: number) => {
    const top = rect.top - scrollTop + bandContentStart
    const y0 = frame.canvasTop - top
    const y1 = frame.canvasTop + frame.height - top
    // A sliding window keeps room ahead of the glass so a long list is repainted rarely; a list
    // taken whole is just covered or not.
    const limit = sliding ? bandH - WINDOW_AHEAD : bandH
    return y0 >= -0.5 && y1 <= limit + 0.5
  }

  return {
    /**
     * The band this frame reads, or null where there is none to read (hidden, the sheet moved since
     * the paint, or the glass outside the band). A new band is painted here, at most once.
     */
    look(frame: ScrollBandFrame, scrollTop: number): ScrollBandPlan | null {
      // Skip only when the engine is externally paused (e.g. a full-screen modal).
      if (isGlassEnginePaused()) return null
      const target = options.scroll()
      if (!target) return null
      if (target !== el) attach(target)
      if (!el) return null
      const rect = el.getBoundingClientRect()
      if (!(rect.width > 0) || !(rect.height > 0)) return null
      const moved = !Number.isNaN(lastTop) && Math.abs(rect.top - lastTop) > 0.5
      lastTop = rect.top
      if (moved) dirty = true
      if (isGlassSheetMotionActive()) {
        // Keep sampling the existing band texture while a scrolled sheet drags/settles
        // without triggering a drawDom capture mid-drag; recapture once settled.
        if (!painted || Number.isNaN(capturedTop)) return null
      } else if (moved) {
        return null
      } else if (dirty || !painted || Number.isNaN(capturedTop) || Math.abs(rect.top - capturedTop) > 0.5) {
        if (!capture(frame, scrollTop)) return null
      } else if (!covered(frame, rect, scrollTop)) {
        // A list longer than the band: slide the window so the glass stays inside it.
        if (!capture(frame, scrollTop)) return null
      }
      const top = rect.top - scrollTop + bandContentStart
      const y0 = frame.canvasTop - top
      const y1 = frame.canvasTop + frame.height - top
      if (y0 < -0.5 || y1 > bandH + 0.5) return null
      return { scene: 'band', sourceRect: { left: bandLeft, top, width: bandW, height: bandH } }
    },
    /** The list's content changed (a filter, an edit, a theme): paint a new band next time. */
    invalidate: () => {
      dirty = true
    },
    release,
  }
}
