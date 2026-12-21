// SPDX-License-Identifier: AGPL-3.0-only
import { getSunPosition, getSunTimes, type SunLightPhase, type SunTimes } from '../../utils/sunCompass';

export const SUN_CLOCK_MAX = 1439;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 1440 * MS_PER_MINUTE;

export type SunShortcut = 'sunrise' | 'golden' | 'sunset';

export interface SunCalendarDay {
  label: string;
  midnightMs: number;
  utcOffsetMinutes: number;
}

const twoDigits = (value: number) => String(value).padStart(2, '0');

export function sunDateLabel(date: Date, daysFromNow = 0): string {
  const day = new Date(date);
  day.setDate(day.getDate() + daysFromNow);
  return [day.getFullYear(), twoDigits(day.getMonth() + 1), twoDigits(day.getDate())].join('-');
}

export function sunCalendarDay(label: string): SunCalendarDay {
  // A single device UTC offset keeps all 1,440 slider positions defined on DST transition days.
  const noon = new Date(label + 'T12:00:00');
  const utcOffsetMinutes = -noon.getTimezoneOffset();
  const midnightMs = new Date(label + 'T00:00:00Z').getTime() - utcOffsetMinutes * MS_PER_MINUTE;
  return { label, midnightMs, utcOffsetMinutes };
}

export function sunMinuteDate(day: SunCalendarDay, minute: number): Date {
  const bounded = Math.min(SUN_CLOCK_MAX, Math.max(0, Math.round(minute)));
  return new Date(day.midnightMs + bounded * MS_PER_MINUTE);
}

function minuteOfDay(day: SunCalendarDay, time: Date): number {
  return Math.floor((time.getTime() - day.midnightMs) / MS_PER_MINUTE);
}

export function sunClockNow(now = new Date()): { day: string; minute: number } {
  const day = sunDateLabel(now);
  const minute = minuteOfDay(sunCalendarDay(day), now);
  if (minute < 0) return { day: sunDateLabel(now, -1), minute: minute + 1440 };
  if (minute > SUN_CLOCK_MAX) return { day: sunDateLabel(now, 1), minute: minute - 1440 };
  return { day, minute };
}

export function sunClockText(minute: number): string {
  return twoDigits(Math.floor(minute / 60)) + ':' + twoDigits(minute % 60);
}

const COMPASS_SECTORS = ['正北', '东北', '正东', '东南', '正南', '西南', '正西', '西北'] as const;

export function formatAzimuthCompass(azimuthDeg: number | null): string {
  if (typeof azimuthDeg !== 'number' || !Number.isFinite(azimuthDeg)) return '无';
  const norm = ((azimuthDeg % 360) + 360) % 360;
  const idx = Math.round(norm / 45) % 8;
  return `${COMPASS_SECTORS[idx]} ${Math.round(norm)}°`;
}

export function formatShortChineseDate(dayLabel: string): string {
  const parts = dayLabel.split('-').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dayLabel;
  const [year, month, day] = parts;
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dt = new Date(year, month - 1, day);
  const wd = weekdays[dt.getDay()] ?? '';
  return `${year}年${month}月${day}日 ${wd}`.trim();
}

export function sunZoneText(day: SunCalendarDay): string {
  const sign = day.utcOffsetMinutes < 0 ? '−' : '+';
  return 'UTC' + sign + sunClockText(Math.abs(day.utcOffsetMinutes));
}

export function formatSunEvent(day: SunCalendarDay, time: Date | null): string {
  if (!time) return '无';
  const minute = minuteOfDay(day, time);
  const clock = sunClockText(((minute % 1440) + 1440) % 1440);
  if (minute >= 0 && minute <= SUN_CLOCK_MAX) return clock;
  return clock + (minute < 0 ? '（前日）' : '（次日）');
}

export function sunShortcutMinute(day: SunCalendarDay, times: SunTimes, shortcut: SunShortcut): number | null {
  if (shortcut === 'golden') {
    for (const { start, end } of [times.morningGoldenHour, times.eveningGoldenHour]) {
      if (!start || !end) continue;
      const lower = Math.max(0, Math.ceil((start.getTime() - day.midnightMs) / MS_PER_MINUTE));
      const upper = Math.min(SUN_CLOCK_MAX, minuteOfDay(day, end));
      if (upper >= lower) return Math.round((lower + upper) / 2);
    }
    return null;
  }
  const event = times[shortcut];
  if (!event) return null;
  const minute = minuteOfDay(day, event);
  return minute >= 0 && minute <= SUN_CLOCK_MAX ? minute : null;
}

export type SunBandPhase = 'night' | 'blue_hour' | 'golden_hour' | 'day';
export const SUN_BAND_LABEL: Record<SunBandPhase, string> = {
  night: '夜间', blue_hour: '蓝调', golden_hour: '黄金', day: '白天',
};

function sunBandPhase(phase: SunLightPhase): SunBandPhase {
  return phase === 'soft_side_light' || phase === 'harsh_midday' ? 'day' : phase;
}

export function sunDayBand(day: SunCalendarDay, lat: number, lng: number, times: SunTimes) {
  const start = day.midnightMs;
  const end = start + MS_PER_DAY;
  const options = { utcOffsetMinutes: day.utcOffsetMinutes };
  // Nearby solar days contribute twilight boundaries when a location is far from the device time zone.
  const adjacent = [-1, 1].map((offset) =>
    getSunTimes(lat, lng, new Date(start + (0.5 + offset) * MS_PER_DAY), options),
  );
  const crossings = [times, ...adjacent].flatMap((entry) =>
    [entry.civilDawn, entry.sunrise, entry.morningGoldenHourEnd,
      entry.eveningGoldenHourStart, entry.sunset, entry.civilDusk],
  );
  const boundaries = [...new Set([
    start,
    ...crossings.flatMap((date) => date && date.getTime() > start && date.getTime() < end ? [date.getTime()] : []),
    end,
  ])].sort((a, b) => a - b);
  return boundaries.slice(1).map((ending, index) => {
    const beginning = boundaries[index];
    const sample = getSunPosition(lat, lng, new Date((beginning + ending) / 2));
    return {
      widthPercent: 100 * (ending - beginning) / MS_PER_DAY,
      phase: sunBandPhase(sample.phase),
    };
  });
}
