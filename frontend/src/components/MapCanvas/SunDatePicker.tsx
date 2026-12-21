// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { glassHaptics } from '../../utils/glassHaptics';
import { formatShortChineseDate, sunDateLabel } from './sunCompassClock';

export interface SunDatePickerProps {
  value: string;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onChange: (nextDayLabel: string) => void;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

const SOLAR_SHORTCUTS = [
  { label: '春分', month: 3, day: 20 },
  { label: '夏至', month: 6, day: 21 },
  { label: '秋分', month: 9, day: 22 },
  { label: '冬至', month: 12, day: 21 },
] as const;

export interface CalendarCell {
  label: string;
  year: number;
  month: number;
  day: number;
  inCurrentMonth: boolean;
}

function twoDigits(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${twoDigits(month)}-${twoDigits(day)}`;
}

export function parseIsoDate(label: string): { year: number; month: number; day: number } {
  const parts = label.split('-').map((part) => Number.parseInt(part, 10));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    if (!Number.isNaN(dt.getTime())) {
      return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
    }
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

export function buildCalendarMonthGrid(year: number, month: number): CalendarCell[] {
  const firstDay = new Date(year, month - 1, 1);
  // Monday-first offset: 0 = Monday ... 6 = Sunday
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;
  const cells: CalendarCell[] = [];

  for (let i = 0; i < totalCells; i += 1) {
    const dt = new Date(year, month - 1, 1 - startOffset + i);
    const cellYear = dt.getFullYear();
    const cellMonth = dt.getMonth() + 1;
    const cellDay = dt.getDate();
    cells.push({
      label: formatIsoDate(cellYear, cellMonth, cellDay),
      year: cellYear,
      month: cellMonth,
      day: cellDay,
      inCurrentMonth: cellYear === year && cellMonth === month,
    });
  }
  return cells;
}

export function SunDatePicker({
  value,
  expanded,
  onExpandedChange,
  onChange,
}: SunDatePickerProps) {
  const selected = useMemo(() => parseIsoDate(value), [value]);
  const todayLabel = sunDateLabel(new Date());
  const [viewYear, setViewYear] = useState(selected.year);
  const [viewMonth, setViewMonth] = useState(selected.month);
  const [pickingMonthYear, setPickingMonthYear] = useState(false);

  useEffect(() => {
    if (expanded) {
      setViewYear(selected.year);
      setViewMonth(selected.month);
      setPickingMonthYear(false);
    }
  }, [expanded, selected.year, selected.month]);

  const cells = useMemo(() => buildCalendarMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth() + 1);
    glassHaptics.selection();
  };

  const selectDate = (label: string, closePanel = false) => {
    const parsed = parseIsoDate(label);
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
    setPickingMonthYear(false);
    glassHaptics.selection();
    onChange(label);
    if (closePanel) onExpandedChange(false);
  };

  const handleGridKeyDown = (event: KeyboardEvent<HTMLButtonElement>, cellLabel: string) => {
    const deltaByKey: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (event.key === 'PageUp') {
      event.preventDefault();
      shiftMonth(-1);
      return;
    }
    if (event.key === 'PageDown') {
      event.preventDefault();
      shiftMonth(1);
      return;
    }
    const delta = deltaByKey[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    const current = parseIsoDate(cellLabel);
    const next = new Date(current.year, current.month - 1, current.day + delta);
    selectDate(formatIsoDate(next.getFullYear(), next.getMonth() + 1, next.getDate()));
  };

  return (
    <div className="sun-date-picker">
      <button
        type="button"
        className={`sun-date-trigger${expanded ? ' is-open' : ''}`}
        aria-expanded={expanded}
        aria-label={`选择日期，当前为 ${formatShortChineseDate(value)}`}
        onClick={() => {
          glassHaptics.selection();
          if (!expanded) {
            setViewYear(selected.year);
            setViewMonth(selected.month);
            setPickingMonthYear(false);
          }
          onExpandedChange(!expanded);
        }}
      >
        <Calendar size={14} strokeWidth={2} aria-hidden="true" />
        <span className="ya-mono">{formatShortChineseDate(value)}</span>
        <ChevronDown size={14} strokeWidth={2} className="sun-date-trigger-chev" aria-hidden="true" />
      </button>

      {expanded && (
        <div className="sun-cal-panel" role="group" aria-label="日历日期选择">
          <div className="sun-cal-header">
            <button
              type="button"
              className="sun-cal-nav-btn"
              aria-label={pickingMonthYear ? '上一年' : '上个月'}
              onClick={() => {
                if (pickingMonthYear) {
                  setViewYear((y) => Math.max(1900, y - 1));
                  glassHaptics.selection();
                } else {
                  shiftMonth(-1);
                }
              }}
            >
              <ChevronLeft size={16} strokeWidth={2.2} />
            </button>

            <button
              type="button"
              className="sun-cal-month-btn ya-mono"
              aria-expanded={pickingMonthYear}
              onClick={() => {
                glassHaptics.selection();
                setPickingMonthYear((prev) => !prev);
              }}
            >
              <span>{pickingMonthYear ? `${viewYear}年` : `${viewYear}年 ${viewMonth}月`}</span>
              <ChevronDown
                size={13}
                strokeWidth={2.2}
                className={pickingMonthYear ? 'is-open' : undefined}
              />
            </button>

            <button
              type="button"
              className="sun-cal-nav-btn"
              aria-label={pickingMonthYear ? '下一年' : '下个月'}
              onClick={() => {
                if (pickingMonthYear) {
                  setViewYear((y) => Math.min(2199, y + 1));
                  glassHaptics.selection();
                } else {
                  shiftMonth(1);
                }
              }}
            >
              <ChevronRight size={16} strokeWidth={2.2} />
            </button>
          </div>

          {pickingMonthYear ? (
            <div className="sun-cal-month-grid" role="grid" aria-label="选择月份">
              {MONTHS.map((m) => {
                const isCurrent = m === viewMonth;
                return (
                  <button
                    key={m}
                    type="button"
                    className={`sun-cal-month-cell ya-mono${isCurrent ? ' is-selected' : ''}`}
                    aria-pressed={isCurrent}
                    onClick={() => {
                      setViewMonth(m);
                      setPickingMonthYear(false);
                      glassHaptics.selection();
                    }}
                  >
                    {m}月
                  </button>
                );
              })}
            </div>
          ) : (
            <>
              <div className="sun-cal-weekdays" aria-hidden="true">
                {WEEKDAYS.map((wd) => (
                  <span key={wd}>{wd}</span>
                ))}
              </div>
              <div className="sun-cal-grid" role="grid" aria-label={`${viewYear}年${viewMonth}月`}>
                {cells.map((cell) => {
                  const isSelected = cell.label === value;
                  const isToday = cell.label === todayLabel;
                  return (
                    <button
                      key={cell.label}
                      type="button"
                      className={[
                        'sun-cal-day',
                        'ya-mono',
                        cell.inCurrentMonth ? '' : 'is-outside',
                        isToday ? 'is-today' : '',
                        isSelected ? 'is-selected' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      aria-label={formatShortChineseDate(cell.label)}
                      aria-pressed={isSelected}
                      onKeyDown={(event) => handleGridKeyDown(event, cell.label)}
                      onClick={() => selectDate(cell.label, true)}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className="sun-cal-shortcuts">
            <button
              type="button"
              className={`sun-cal-chip${value === todayLabel ? ' is-active' : ''}`}
              onClick={() => selectDate(todayLabel, true)}
            >
              今天
            </button>
            {SOLAR_SHORTCUTS.map((term) => {
              const targetLabel = formatIsoDate(viewYear, term.month, term.day);
              return (
                <button
                  key={term.label}
                  type="button"
                  className={`sun-cal-chip${value === targetLabel ? ' is-active' : ''}`}
                  onClick={() => selectDate(targetLabel, true)}
                >
                  {term.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
