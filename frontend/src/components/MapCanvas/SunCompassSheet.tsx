// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sun, X } from 'lucide-react';
import { motion, type MotionStyle } from 'motion/react';
import { LiquidGlassSegmented, type LiquidGlassSegmentedOption } from '../glass/LiquidGlassSegmented';
import type { useMobileSnapSheet } from '../mobile/useMobileSnapSheet';
import {
  buildSunOverlayGeometry,
  computeSunCompass,
  getSunPosition,
  type SunPathSample,
  type SunPosition,
  type SunTimeWindow,
} from '../../utils/sunCompass';
import type { AirspaceReferenceTarget } from './AirspaceReferenceSheet';
import type { MapSunOverlay } from './mapToolGeometry';
import {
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
  type SunShortcut,
} from './sunCompassClock';

interface SunCompassSheetProps {
  anchor: AirspaceReferenceTarget;
  zoom: number;
  mobileSheet?: ReturnType<typeof useMobileSnapSheet>;
  rightInsetPx: number;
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

function dialPoint(azimuth: number, radius: number) {
  const angle = azimuth * Math.PI / 180;
  return [DIAL_CENTER + Math.sin(angle) * radius, DIAL_CENTER - Math.cos(angle) * radius];
}

function orbitPoint(azimuth: number, altitude: number) {
  return dialPoint(azimuth, DIAL_RADIUS * (1 - Math.max(0, altitude) / 90));
}

function CompassDial({ path, position }: { path: SunPathSample[]; position: SunPosition }) {
  const arc = useMemo(() => path.map(({ azimuthDeg, altitudeDeg }) =>
    orbitPoint(azimuthDeg, altitudeDeg).map((value) => value.toFixed(1)).join(','),
  ).join(' '), [path]);
  const [x, y] = orbitPoint(position.azimuthDeg, position.altitudeDeg);
  const [bearingX, bearingY] = dialPoint(position.azimuthDeg, DIAL_RADIUS);
  return (
    <svg className="map-sun-dial" viewBox="-8 -8 160 160" role="img" aria-label="太阳轨迹与真北方向">
      <circle className="map-sun-dial-field" cx={72} cy={72} r={DIAL_RADIUS} />
      <circle className="map-sun-dial-ring" cx={72} cy={72} r={DIAL_RADIUS / 2} />
      <path className="map-sun-dial-axis" d="M72 19v106M19 72h106" />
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

export function SunCompassSheet({ anchor, zoom, mobileSheet, rightInsetPx, onOverlayChange, onClose }: SunCompassSheetProps) {
  const collapsed = mobileSheet?.snap === 'collapsed' && !mobileSheet.isMoving;
  const showTimetable = !mobileSheet || mobileSheet.snap === 'expanded';
  const [clock, setClock] = useState(sunClockNow);
  const today = sunDateLabel(new Date());
  const tomorrow = sunDateLabel(new Date(), 1);
  const dateMode = clock.day === today ? 'today' : clock.day === tomorrow ? 'tomorrow' : 'custom';
  const [showCustom, setShowCustom] = useState(false);
  const dateInput = useRef<HTMLInputElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const { wgsLat, wgsLng } = anchor;
  const day = useMemo(() => sunCalendarDay(clock.day), [clock.day]);
  const latitudeScale = Math.max(0.1, Math.cos(wgsLat * Math.PI / 180));
  const radiusMeters = Math.min(100_000, (mobileSheet ? 250 : 480) * latitudeScale * 2 ** (14 - zoom));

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
    closeButton.current?.focus({ preventScroll: true });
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
    if (showCustom) dateInput.current?.focus({ preventScroll: true });
  }, [showCustom]);

  const selectDay = (label: string) => {
    setShowCustom(false);
    setClock((previous) => ({ ...previous, day: label }));
  };
  const selectMinute = (value: number) => setClock((previous) => ({ ...previous, minute: value }));
  const formatWindow = ({ start, end }: SunTimeWindow) => start && end
    ? formatSunEvent(day, start) + '–' + formatSunEvent(day, end) : '无';

  const { times } = daily;
  const altitude = position.altitudeDeg.toFixed(1) + '°';
  const azimuth = position.azimuthDeg.toFixed(1) + '°';
  const sheetStyle = mobileSheet ? {
    '--am-snap-height': mobileSheet.heightPx,
    '--am-snap-dock': mobileSheet.dock,
    '--am-snap-coverage': mobileSheet.coverage,
  } as MotionStyle : { right: rightInsetPx + 18 };
  return createPortal(
    <motion.section
      id="coco-sun-sheet"
      className="map-sun-sheet"
      data-snap={mobileSheet?.snap}
      data-moving={mobileSheet?.isMoving || undefined}
      data-collapsed={collapsed || undefined}
      data-glass-tier="veil"
      style={sheetStyle}
      role="dialog"
      aria-modal={false}
      aria-labelledby="coco-sun-title"
    >
      {mobileSheet && <div className="am-sheet-frost" aria-hidden="true" />}
      <header className="map-sun-header">
        {mobileSheet && (
          <button
            {...mobileSheet.grabberProps}
            type="button"
            className="map-sun-grabber"
            aria-label={mobileSheet.snap === 'half' ? '展开全部光影时刻' : '切换至半屏光影罗盘'}
            aria-controls="coco-sun-details"
            aria-expanded={!collapsed}
          >
            <span className="am-grabber-bar" aria-hidden="true" />
          </button>
        )}
        <div className="map-sun-header-row">
          {!collapsed && <span className="am-feedback-ico" aria-hidden="true"><Sun size={19} strokeWidth={1.8} /></span>}
          <div className="map-sun-title">
            <h2 id="coco-sun-title" className="am-feedback-title">Coco 光影罗盘</h2>
            {collapsed ? (
              <p><span className="ya-mono">{sunClockText(minute)}</span> {position.phaseLabel}</p>
            ) : <p>{anchor.label}</p>}
          </div>
          {collapsed && (
            <dl className="map-sun-summary" aria-label="太阳位置">
              <div><dt>太阳高度</dt><dd className="ya-mono">{altitude}</dd></div>
              <div><dt>真北方位</dt><dd className="ya-mono">{azimuth}</dd></div>
            </dl>
          )}
          <button className="am-circle-close" type="button" ref={closeButton} data-glass-tier="dew"
            aria-label="关闭光影罗盘" onClick={onClose}><X size={18} strokeWidth={2.2} /></button>
        </div>
      </header>
      <div id="coco-sun-details" className="map-sun-body" ref={mobileSheet?.scrollRef} hidden={collapsed}>
        <div className="map-sun-date">
          <LiquidGlassSegmented
            options={DATE_OPTIONS}
            value={showCustom ? 'custom' : dateMode}
            ariaLabel="罗盘日期"
            className="map-sun-date-options"
            svgRefraction={false}
            onChange={(mode) => {
              if (mode === 'custom') setShowCustom(true);
              else selectDay(mode === 'today' ? today : tomorrow);
            }}
          />
          {(showCustom || dateMode === 'custom') && (
            <input className="map-sun-date-input" type="date" aria-label="自定义日期" ref={dateInput} value={clock.day}
              min="0001-01-01" max="9999-12-31"
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (value && event.currentTarget.validity.valid) setClock((previous) => ({ ...previous, day: value }));
              }} />
          )}
        </div>
        <div className="map-sun-time">
          <div className="map-sun-time-heading">
            <div><output className="map-sun-time-value ya-mono" htmlFor="coco-sun-time">{sunClockText(minute)}</output>
              <span className="map-sun-phase">{position.phaseLabel}</span></div>
            <span className="map-tool-hint">设备时区 <span className="ya-mono">{sunZoneText(day)}</span></span>
          </div>
          <div className="map-sun-band" aria-hidden="true">
            {bands.map(({ phase, widthPercent }, index) => (
              <span key={index} data-phase={phase} style={{ flexBasis: widthPercent + '%' }} />
            ))}
          </div>
          <input id="coco-sun-time" type="range" min={0} max={SUN_CLOCK_MAX} step={1} value={minute}
            aria-label="光影时间" aria-valuetext={sunClockText(minute)}
            onChange={(event) => selectMinute(event.currentTarget.valueAsNumber)} />
          <div className="map-sun-band-meta">
            <span className="ya-mono">00:00</span>
            <ul className="map-sun-legend" aria-label="光影色带图例">
              {Object.entries(SUN_BAND_LABEL).map(([phase, label]) => (
                <li key={phase}><span aria-hidden="true" data-phase={phase} />{label}</li>
              ))}
            </ul>
            <span className="ya-mono">23:59</span>
          </div>
          <div className="map-tool-actions map-sun-shortcuts">
            <button className="map-tool-button" type="button" onClick={() => {
              setShowCustom(false);
              setClock(sunClockNow());
            }}>现在</button>
            {SHORTCUTS.map(([key, label]) => {
              const target = sunShortcutMinute(day, times, key);
              return <button key={key} className="map-tool-button" type="button" disabled={target === null}
                onClick={() => { if (target !== null) selectMinute(target); }}>{label}</button>;
            })}
          </div>
        </div>
        <div className="map-sun-visual">
          <CompassDial path={daily.path} position={position} />
          <dl className="map-sun-metrics">
            <div><dt>太阳高度</dt><dd className="ya-mono">{altitude}</dd></div>
            <div><dt>真北方位</dt><dd className="ya-mono">{azimuth}</dd></div>
          </dl>
        </div>
        {times.polarState !== 'normal' && <p className="map-tool-hint">{times.polarState === 'polar_day' ? '极昼' : '极夜'}</p>}
        {showTimetable && (
          <dl className="map-sun-timetable" aria-label="日出日落与黄金蓝调时间">
            <div><dt>日出</dt><dd className="ya-mono">{formatSunEvent(day, times.sunrise)}</dd></div>
            <div><dt>日落</dt><dd className="ya-mono">{formatSunEvent(day, times.sunset)}</dd></div>
            <div><dt>晨间蓝调</dt><dd className="ya-mono">{formatWindow(times.morningBlueHour)}</dd></div>
            <div><dt>傍晚蓝调</dt><dd className="ya-mono">{formatWindow(times.eveningBlueHour)}</dd></div>
            <div><dt>晨间黄金</dt><dd className="ya-mono">{formatWindow(times.morningGoldenHour)}</dd></div>
            <div><dt>傍晚黄金</dt><dd className="ya-mono">{formatWindow(times.eveningGoldenHour)}</dd></div>
          </dl>
        )}
      </div>
    </motion.section>,
    document.body,
  );
}
