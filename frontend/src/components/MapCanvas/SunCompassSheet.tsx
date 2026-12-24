// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Pin, RotateCcw, Sun, X } from 'lucide-react';
import { useAppPreferences } from '../../utils/appPreferences';
import { glassHaptics } from '../../utils/glassHaptics';
import { LiquidGlassLayer } from '../glass/LiquidGlassLayer';
import { LiquidGlassSegmented, type LiquidGlassSegmentedOption } from '../glass/LiquidGlassSegmented';
import { LiquidGlassSlider, type LiquidGlassSliderSnapPoint } from '../glass/LiquidGlassSlider';
import { LiquidGlassSwitch } from '../glass/LiquidGlassSwitch';
import type { useMobileSnapSheet } from '../mobile/useMobileSnapSheet';
import {
  buildSunOverlayGeometry,
  computeSunCompass,
  getSunPosition,
  type SunPathSample,
  type SunPosition,
  type SunTimes,
  type SunTimeWindow,
} from '../../utils/sunCompass';
import type { AirspaceReferenceTarget } from './AirspaceReferenceSheet';
import type { MapSunOverlay } from './mapToolGeometry';
import { SunDatePicker } from './SunDatePicker';
import {
  formatAzimuthCompass,
  formatSunEvent,
  SUN_BAND_LABEL,
  SUN_CLOCK_MAX,
  sunCalendarDay,
  sunClockNow,
  sunClockText,
  sunDateLabel,
  sunDayBand,
  sunMinuteDate,
  sunShortcutMinute,
  sunZoneText,
  type SunCalendarDay,
  type SunShortcut,
} from './sunCompassClock';

export interface SunClockState {
  day: string;
  minute: number;
}

interface SunCompassSheetProps {
  anchor: AirspaceReferenceTarget;
  zoom: number;
  mobileSheet?: ReturnType<typeof useMobileSnapSheet>;
  rightInsetPx: number;
  clock?: SunClockState;
  onClockChange?: (next: SunClockState | ((previous: SunClockState) => SunClockState)) => void;
  pinned?: boolean;
  onPinnedChange?: (pinned: boolean) => void;
  onRecenterAnchor?: () => void;
  onOverlayChange: (overlay: MapSunOverlay) => void;
  onClose: () => void;
}

type DateMode = 'today' | 'tomorrow' | 'custom';
const DATE_OPTIONS: LiquidGlassSegmentedOption<DateMode>[] = [
  { value: 'today', label: '今天' },
  { value: 'tomorrow', label: '明天' },
  { value: 'custom', label: '选日期' },
];

const DIAL_CENTER = 72;
const DIAL_RADIUS = 53;
const SHORTCUTS: ReadonlyArray<readonly [SunShortcut, string]> = [
  ['sunrise', '日出'], ['golden', '黄金时刻'], ['sunset', '日落'],
];
const DIAL_DIRECTIONS = [
  ['北', 72, 12], ['东', 135, 73], ['南', 72, 134], ['西', 9, 73],
] as const;

const SUN_SNAP_THRESHOLD_MINUTES = 6;
const MS_PER_MINUTE = 60_000;

/**
 * Builds magnetic slider snap points (sunrise, morning/evening golden hour, solar noon, sunset)
 * within `[0, SUN_CLOCK_MAX]` for the active solar day.
 */
export function buildSunSnapPoints(
  day: SunCalendarDay,
  times: SunTimes,
): LiquidGlassSliderSnapPoint[] {
  const toMinute = (date: Date | null | undefined): number | null => {
    if (!date) return null;
    const min = Math.round((date.getTime() - day.midnightMs) / MS_PER_MINUTE);
    return min >= 0 && min <= SUN_CLOCK_MAX ? min : null;
  };
  const windowMid = (win: SunTimeWindow): number | null => {
    if (!win.start || !win.end) return null;
    return toMinute(new Date((win.start.getTime() + win.end.getTime()) / 2));
  };

  const candidates: Array<{ value: number | null; label: string }> = [
    { value: toMinute(times.sunrise), label: '日出' },
    { value: windowMid(times.morningGoldenHour), label: '晨间黄金' },
    { value: toMinute(times.solarNoon), label: '正午' },
    { value: windowMid(times.eveningGoldenHour), label: '傍晚黄金' },
    { value: toMinute(times.sunset), label: '日落' },
  ];

  const points: LiquidGlassSliderSnapPoint[] = [];
  for (const item of candidates) {
    if (item.value === null) continue;
    if (points.some((existing) => Math.abs(existing.value - item.value!) < 4)) continue;
    points.push({
      value: item.value,
      label: item.label,
      threshold: SUN_SNAP_THRESHOLD_MINUTES,
    });
  }
  return points.sort((a, b) => a.value - b.value);
}

function dialPoint(azimuth: number, radius: number) {
  const angle = azimuth * Math.PI / 180;
  return [DIAL_CENTER + Math.sin(angle) * radius, DIAL_CENTER - Math.cos(angle) * radius];
}

function orbitPoint(azimuth: number, altitude: number) {
  return dialPoint(azimuth, DIAL_RADIUS * (1 - Math.max(0, altitude) / 90));
}

function CompassDial({
  path,
  position,
  sunriseAzimuthDeg,
  sunsetAzimuthDeg,
}: {
  path: SunPathSample[];
  position: SunPosition;
  sunriseAzimuthDeg: number | null;
  sunsetAzimuthDeg: number | null;
}) {
  const arc = useMemo(() => path.map(({ azimuthDeg, altitudeDeg }) =>
    orbitPoint(azimuthDeg, altitudeDeg).map((value) => value.toFixed(1)).join(','),
  ).join(' '), [path]);
  const [x, y] = orbitPoint(position.azimuthDeg, position.altitudeDeg);
  const [bearingX, bearingY] = dialPoint(position.azimuthDeg, DIAL_RADIUS);
  const sunrisePoint = typeof sunriseAzimuthDeg === 'number' && Number.isFinite(sunriseAzimuthDeg)
    ? dialPoint(sunriseAzimuthDeg, DIAL_RADIUS)
    : null;
  const sunsetPoint = typeof sunsetAzimuthDeg === 'number' && Number.isFinite(sunsetAzimuthDeg)
    ? dialPoint(sunsetAzimuthDeg, DIAL_RADIUS)
    : null;
  return (
    <svg className="map-sun-dial" viewBox="-8 -8 160 160" role="img" aria-label="太阳轨迹、日出日落方位与真北方向">
      <circle className="map-sun-dial-field" cx={72} cy={72} r={DIAL_RADIUS} />
      <circle className="map-sun-dial-ring" cx={72} cy={72} r={DIAL_RADIUS / 2} />
      <path className="map-sun-dial-axis" d="M72 19v106M19 72h106" />
      {sunrisePoint && (
        <>
          <line className="map-sun-dial-sunrise" x1={72} y1={72} x2={sunrisePoint[0]} y2={sunrisePoint[1]} />
          <circle className="map-sun-dial-endpoint sunrise" cx={sunrisePoint[0]} cy={sunrisePoint[1]} r={3.4} />
        </>
      )}
      {sunsetPoint && (
        <>
          <line className="map-sun-dial-sunset" x1={72} y1={72} x2={sunsetPoint[0]} y2={sunsetPoint[1]} />
          <circle className="map-sun-dial-endpoint sunset" cx={sunsetPoint[0]} cy={sunsetPoint[1]} r={3.4} />
        </>
      )}
      <polyline className="map-sun-dial-orbit" points={arc} />
      <line className={'map-sun-dial-bearing' + (position.isDaylight ? '' : ' below')}
        x1={72} y1={72} x2={bearingX} y2={bearingY} />
      <circle className={'map-sun-dial-dot' + (position.isDaylight ? '' : ' below')} cx={x} cy={y} r={4.4} />
      {DIAL_DIRECTIONS.map(([direction, dx, dy]) =>
        <text key={direction} x={dx} y={dy} textAnchor="middle" dominantBaseline="central">{direction}</text>,
      )}
    </svg>
  );
}

export function SunCompassSheet({
  anchor,
  zoom,
  mobileSheet,
  rightInsetPx,
  clock: controlledClock,
  onClockChange,
  pinned: controlledPinned,
  onPinnedChange,
  onRecenterAnchor,
  onOverlayChange,
  onClose,
}: SunCompassSheetProps) {
  const { prefs } = useAppPreferences();
  const collapsed = Boolean(mobileSheet && mobileSheet.snap === 'collapsed' && !mobileSheet.isMoving);
  const isOpaque = Boolean(mobileSheet && mobileSheet.snap === 'expanded' && !mobileSheet.isMoving);
  const isPillGlass = Boolean(mobileSheet && collapsed && prefs.glassEnabled);
  const showTimetable = !mobileSheet || mobileSheet.snap === 'expanded';
  const [internalClock, setInternalClock] = useState<SunClockState>(sunClockNow);
  const [internalPinned, setInternalPinned] = useState(false);
  const clock = controlledClock ?? internalClock;
  const setClock = onClockChange ?? setInternalClock;
  const isPinned = controlledPinned ?? internalPinned;
  const setPinned = onPinnedChange ?? setInternalPinned;
  const [bodyScrolled, setBodyScrolled] = useState(false);
  const today = sunDateLabel(new Date());
  const tomorrow = sunDateLabel(new Date(), 1);
  const dateMode = clock.day === today ? 'today' : clock.day === tomorrow ? 'tomorrow' : 'custom';
  const [calendarOpen, setCalendarOpen] = useState(false);
  const sheetRef = useRef<HTMLElement | null>(null);
  const { wgsLat, wgsLng } = anchor;
  const day = useMemo(() => sunCalendarDay(clock.day), [clock.day]);
  const latitudeScale = Math.max(0.1, Math.cos(wgsLat * Math.PI / 180));
  const radiusMeters = Math.min(100_000, (mobileSheet ? 420 : 480) * latitudeScale * 2 ** (14 - zoom));

  const daily = useMemo(() => computeSunCompass(wgsLat, wgsLng, sunMinuteDate(day, 720), {
    utcOffsetMinutes: day.utcOffsetMinutes,
    radiusMeters,
  }), [wgsLat, wgsLng, day, radiusMeters]);
  const bands = useMemo(() => sunDayBand(day, wgsLat, wgsLng, daily.times), [day, wgsLat, wgsLng, daily.times]);
  const minute = clock.minute;
  const position = useMemo(() => getSunPosition(wgsLat, wgsLng, sunMinuteDate(day, minute)),
    [wgsLat, wgsLng, day, minute]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const rays = minute === 720 ? daily.overlay : buildSunOverlayGeometry({
        wgsLat, wgsLng, radiusMeters,
        currentAzimuthDeg: position.azimuthDeg,
        sunriseAzimuthDeg: null,
        sunsetAzimuthDeg: null,
      });
      const geometry = {
        ...daily.overlay,
        sunRay: rays.sunRay,
        shadowRay: rays.shadowRay,
        shadowAzimuthDeg: rays.shadowAzimuthDeg,
      };
      onOverlayChange({ geometry, isDaylight: position.isDaylight });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [daily, minute, onOverlayChange, position, radiusMeters, wgsLat, wgsLng]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    sheetRef.current?.focus({ preventScroll: true });
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('keydown', handleKey, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [onClose]);

  useEffect(() => {
    if (collapsed) {
      setBodyScrolled(false);
      setCalendarOpen(false);
    }
  }, [collapsed]);

  useLayoutEffect(() => {
    if (!mobileSheet) return;
    const syncLift = (lift: number) => {
      sheetRef.current?.style.setProperty('--am-snap-lift', String(lift));
    };
    syncLift(mobileSheet.liftPx.get());
    return mobileSheet.liftPx.on('change', syncLift);
  }, [mobileSheet]);

  const selectDay = (label: string) => {
    setCalendarOpen(false);
    setClock((previous) => ({ ...previous, day: label }));
  };
  const selectMinute = (value: number) => setClock((previous) => ({ ...previous, minute: value }));
  const resetToNow = () => {
    setCalendarOpen(false);
    setClock(sunClockNow());
  };
  const formatWindow = ({ start, end }: SunTimeWindow) => start && end
    ? formatSunEvent(day, start) + '–' + formatSunEvent(day, end) : '无';

  const { times } = daily;
  const sunSnapPoints = useMemo(() => buildSunSnapPoints(day, times), [day, times]);
  const altitude = position.altitudeDeg.toFixed(1) + '°';
  const azimuth = position.azimuthDeg.toFixed(1) + '°';

  const sheetClassName = [
    'map-sun-sheet',
    mobileSheet ? mobileSheet.snap : 'desktop',
    collapsed ? 'is-collapsed' : '',
    isPillGlass ? 'is-pill-glass' : '',
    mobileSheet?.isMoving ? 'is-moving' : '',
    isOpaque ? 'is-opaque' : '',
  ].filter(Boolean).join(' ');

  const sheetStyle = mobileSheet ? {
    '--am-snap-lift': mobileSheet.liftPx.get(),
    '--am-snap-collapsed-lift': mobileSheet.collapsedLift,
    '--am-snap-collapsed-height': mobileSheet.collapsedHeight,
    '--am-snap-half-height': mobileSheet.halfHeight,
    '--am-snap-opaque-height': mobileSheet.opaqueHeight,
    '--am-snap-max-height': mobileSheet.maxHeightPx,
    '--am-snap-scroll-tail': mobileSheet.scrollTailPx,
    '--am-snap-dock-travel': mobileSheet.dockTravel,
    '--am-snap-floating-inset': mobileSheet.floatingInset,
    '--am-snap-open-inset': mobileSheet.openInset,
  } as CSSProperties : { right: rightInsetPx + 18 };

  const grabber = mobileSheet?.grabberProps;
  const headerDragHandlers = mobileSheet && grabber ? {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.target instanceof Element && event.target.closest('button:not(.map-sun-grabber)')) return;
      grabber.onPointerDown?.(event as unknown as React.PointerEvent<HTMLButtonElement>);
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      grabber.onPointerMove?.(event as unknown as React.PointerEvent<HTMLButtonElement>);
    },
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => {
      grabber.onPointerUp?.(event as unknown as React.PointerEvent<HTMLButtonElement>);
    },
    onPointerCancel: (event: React.PointerEvent<HTMLElement>) => {
      grabber.onPointerCancel?.(event as unknown as React.PointerEvent<HTMLButtonElement>);
    },
    onLostPointerCapture: (event: React.PointerEvent<HTMLElement>) => {
      grabber.onLostPointerCapture?.(event as unknown as React.PointerEvent<HTMLButtonElement>);
    },
    onClick: (event: React.MouseEvent<HTMLElement>) => {
      if (!collapsed) return;
      if (event.target instanceof Element && event.target.closest('button:not(.map-sun-grabber)')) return;
      grabber.onClick?.(event as unknown as React.MouseEvent<HTMLButtonElement>);
    },
  } : undefined;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <section
      id="coco-sun-sheet"
      ref={sheetRef}
      tabIndex={-1}
      className={sheetClassName}
      data-snap={mobileSheet?.snap}
      data-moving={mobileSheet?.isMoving || undefined}
      data-collapsed={collapsed || undefined}
      data-glass-tier="veil"
      style={sheetStyle}
      role="dialog"
      aria-modal={false}
      aria-labelledby="coco-sun-title"
    >
      {mobileSheet && (
        <div className="am-sheet-surface" aria-hidden="true">
          <div className="am-sheet-frost" />
          <div className="am-sheet-fill" />
        </div>
      )}
      <header
        className={`map-sun-top${bodyScrolled && !collapsed ? ' scrolled' : ''}`}
        data-glass-host={isPillGlass ? '' : undefined}
        {...headerDragHandlers}
      >
        {isPillGlass && <LiquidGlassLayer tier="prism" sharedScene />}
        {mobileSheet && (
          <button
            type="button"
            className="map-sun-grabber"
            aria-label={mobileSheet.snap === 'half' ? '展开全部光影时刻' : '切换至半屏光影罗盘'}
            aria-controls="coco-sun-details"
            aria-expanded={!collapsed}
            onClick={(event) => {
              event.stopPropagation();
              grabber?.onClick?.(event);
            }}
            onKeyDown={grabber?.onKeyDown}
          >
            <span className="am-grabber-bar" aria-hidden="true" />
          </button>
        )}
        <div className="map-sun-top-row">
          {collapsed ? (
            <span className="map-sun-leading-ico" aria-hidden="true">
              <Sun size={18} strokeWidth={2} />
            </span>
          ) : (
            <button
              type="button"
              className="am-circle-close map-sun-nav-btn"
              aria-label="回到当前时间"
              title="回到当前时间"
              onClick={resetToNow}
            >
              <RotateCcw size={16} strokeWidth={2.1} />
            </button>
          )}
          <div className="map-sun-title-center">
            <h2 id="coco-sun-title">Coco 光影罗盘</h2>
            {collapsed ? (
              <p>
                <span className="ya-mono">{sunClockText(minute)}</span>
                {' · '}
                {position.phaseLabel}
                {' · '}
                <span className="ya-mono">{altitude}</span>
              </p>
            ) : onRecenterAnchor ? (
              <p className="map-sun-subtitle">
                <span>轻点地图移位</span>
                <span aria-hidden="true"> · </span>
                <button
                  type="button"
                  className="map-sun-recenter-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRecenterAnchor();
                  }}
                >
                  对齐视野
                </button>
              </p>
            ) : (
              <p>{anchor.label}</p>
            )}
          </div>
          <button
            className="am-circle-close map-sun-nav-btn"
            type="button"
            aria-label="关闭光影罗盘"
            onClick={onClose}
          >
            <X size={18} strokeWidth={2.2} />
          </button>
        </div>
      </header>

      <div
        id="coco-sun-details"
        className="map-sun-body"
        ref={mobileSheet?.scrollRef}
        hidden={collapsed}
        onScroll={(event) => setBodyScrolled(event.currentTarget.scrollTop > 8)}
      >
        <div className="am-card map-sun-card">
          <div className="map-sun-date">
            <LiquidGlassSegmented
              options={DATE_OPTIONS}
              value={calendarOpen ? 'custom' : dateMode}
              ariaLabel="罗盘日期"
              className="compact map-sun-date-options"
              svgRefraction={false}
              onChange={(mode) => {
                if (mode === 'custom') setCalendarOpen(true);
                else selectDay(mode === 'today' ? today : tomorrow);
              }}
            />
            {(calendarOpen || dateMode === 'custom') && (
              <SunDatePicker
                value={clock.day}
                expanded={calendarOpen}
                onExpandedChange={setCalendarOpen}
                onChange={(nextDay) => setClock((previous) => ({ ...previous, day: nextDay }))}
              />
            )}
          </div>

          <div className="map-sun-time">
            <div className="map-sun-time-heading">
              <div className="map-sun-time-primary">
                <output className="map-sun-time-value ya-mono" htmlFor="coco-sun-time">
                  {sunClockText(minute)}
                </output>
                <span className={`map-sun-phase-pill${position.isDaylight ? '' : ' is-night'}`}>
                  {position.phaseLabel}
                </span>
              </div>
              <span className="map-tool-hint">
                设备时区 <span className="ya-mono">{sunZoneText(day)}</span>
              </span>
            </div>

            <LiquidGlassSlider
              id="coco-sun-time"
              className="map-sun-liquid-slider"
              min={0}
              max={SUN_CLOCK_MAX}
              step={1}
              value={minute}
              ariaLabel="光影时间"
              ariaValueText={sunClockText(minute)}
              snapPoints={sunSnapPoints}
              trackContent={
                <div className="map-sun-band">
                  {bands.map(({ phase, widthPercent }, index) => (
                    <span key={index} data-phase={phase} style={{ flexBasis: widthPercent + '%' }} />
                  ))}
                </div>
              }
              onChange={selectMinute}
            />

            <div className="map-sun-band-meta">
              <span className="ya-mono">00:00</span>
              <ul className="map-sun-legend" aria-label="光影色带图例">
                {Object.entries(SUN_BAND_LABEL).map(([phase, label]) => (
                  <li key={phase}><span aria-hidden="true" data-phase={phase} />{label}</li>
                ))}
              </ul>
              <span className="ya-mono">23:59</span>
            </div>
          </div>

          <div className="map-sun-shortcuts">
            <button className="map-sun-shortcut-btn" type="button" onClick={resetToNow}>
              现在
            </button>
            {SHORTCUTS.map(([key, label]) => {
              const target = sunShortcutMinute(day, times, key);
              const active = target !== null && Math.abs(minute - target) <= 1;
              return (
                <button
                  key={key}
                  className={`map-sun-shortcut-btn${active ? ' active' : ''}`}
                  type="button"
                  disabled={target === null}
                  onClick={() => { if (target !== null) selectMinute(target); }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="am-card map-sun-visual">
          <div className="map-sun-visual-main">
            <CompassDial
              path={daily.path}
              position={position}
              sunriseAzimuthDeg={times.sunriseAzimuthDeg}
              sunsetAzimuthDeg={times.sunsetAzimuthDeg}
            />
            <dl className="map-sun-metrics">
              <div className="map-sun-metric-item">
                <dt>太阳高度</dt>
                <dd className="ya-mono">{altitude}</dd>
              </div>
              <div className="map-sun-metric-item">
                <dt>当前方位</dt>
                <dd className="ya-mono">{azimuth}</dd>
                <span className="map-sun-metric-sub">{formatAzimuthCompass(position.azimuthDeg)}</span>
              </div>
            </dl>
          </div>
          <div className="map-sun-bearings" aria-label="日出与日落方位">
            <div className="map-sun-bearing-item sunrise">
              <span className="map-sun-bearing-head">
                <span className="map-sun-bearing-dot sunrise" aria-hidden="true" />
                日出
                <span className="ya-mono">{formatSunEvent(day, times.sunrise)}</span>
              </span>
              <span className="map-sun-bearing-deg ya-mono">{formatAzimuthCompass(times.sunriseAzimuthDeg)}</span>
            </div>
            <div className="map-sun-bearing-item sunset">
              <span className="map-sun-bearing-head">
                <span className="map-sun-bearing-dot sunset" aria-hidden="true" />
                日落
                <span className="ya-mono">{formatSunEvent(day, times.sunset)}</span>
              </span>
              <span className="map-sun-bearing-deg ya-mono">{formatAzimuthCompass(times.sunsetAzimuthDeg)}</span>
            </div>
          </div>
        </div>

        <div className="am-card map-sun-pin-card">
          <div className="map-sun-pin-copy">
            <span className={`map-sun-pin-ico${isPinned ? ' active' : ''}`} aria-hidden="true">
              <Pin size={15} strokeWidth={2} />
            </span>
            <div>
              <div id="coco-sun-pin-label" className="map-sun-pin-title">在地图常驻显示</div>
              <div className="map-sun-pin-sub">关闭罗盘后仍保留日出/日落朝向线</div>
            </div>
          </div>
          <LiquidGlassSwitch
            checked={isPinned}
            onChange={(next) => {
              glassHaptics.selection();
              setPinned(next);
            }}
            size="mobile"
            ariaLabelledBy="coco-sun-pin-label"
            svgRefraction={false}
          />
        </div>

        {times.polarState !== 'normal' && (
          <p className="map-tool-hint map-sun-polar-note">
            {times.polarState === 'polar_day' ? '当前位置处于极昼' : '当前位置处于极夜'}
          </p>
        )}

        {showTimetable && (
          <div className="am-card map-sun-timetable-card">
            <dl className="map-sun-timetable" aria-label="日出日落与黄金蓝调时间">
              <div>
                <dt>日出</dt>
                <dd className="ya-mono">{formatSunEvent(day, times.sunrise)}</dd>
                <span className="map-sun-timetable-sub ya-mono">{formatAzimuthCompass(times.sunriseAzimuthDeg)}</span>
              </div>
              <div>
                <dt>日落</dt>
                <dd className="ya-mono">{formatSunEvent(day, times.sunset)}</dd>
                <span className="map-sun-timetable-sub ya-mono">{formatAzimuthCompass(times.sunsetAzimuthDeg)}</span>
              </div>
              <div><dt>晨间蓝调</dt><dd className="ya-mono">{formatWindow(times.morningBlueHour)}</dd></div>
              <div><dt>傍晚蓝调</dt><dd className="ya-mono">{formatWindow(times.eveningBlueHour)}</dd></div>
              <div><dt>晨间黄金</dt><dd className="ya-mono">{formatWindow(times.morningGoldenHour)}</dd></div>
              <div><dt>傍晚黄金</dt><dd className="ya-mono">{formatWindow(times.eveningGoldenHour)}</dd></div>
            </dl>
          </div>
        )}
      </div>
    </section>,
    document.body,
  );
}
