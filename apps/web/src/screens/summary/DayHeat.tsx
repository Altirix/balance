import { dayOfMonth, formatDayBrief, formatDayLong, formatDayShort } from '../../group/format';
import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { DaySpend, SummaryRange } from '@balance/core';
import { formatAmount } from '../../components/money';
import {
  HEAT_MAX_WEEKS,
  heatModel,
  heatMove,
  weekCells,
  type HeatDay,
  formatWhole,
} from '../../features/summary';
import { t } from '../../i18n';
import { ChevronRightIcon } from '../../components/icons';
import { DOUBLE_TAP_MS, useLongPress } from '../../components/useLongPress';
import '../../styles/day-heat.css';

interface DayHeatProps {
  byDay: readonly DaySpend[];
  range: SummaryRange;
  currency: string;
  /** Today, `YYYY-MM-DD`: picked first when the grid shows it (gap 81). */
  today?: string;
  /**
   * Opens a day with spending (gap 95) on a double tap, a long press or Enter. A single tap only
   * picks the day, so the line under the grid says what was spent on it.
   */
  onOpenDay?: (date: string) => void;
  /** Opens a week from its total at the end of the row (gap 95, option B). */
  onOpenWeek?: (from: string, to: string) => void;
}

/**
 * Spending by day as a calendar heat grid (D45). Each day is a button whose name says the date,
 * the amount and the count. A tap picks a day and the line under the grid says what was spent on
 * it; a double tap, a long press or Enter opens it. One day is in the tab order at a time; the
 * arrow keys move between days.
 */
export function DayHeat({ byDay, range, currency, today, onOpenDay, onOpenWeek }: DayHeatProps) {
  const s = t.summary;
  const model = heatModel(byDay, range, today);
  const [picked, setPicked] = useState<string | null>(null);
  // The day buttons by date, for the arrow keys to move the focus.
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const lastTap = useRef<{ date: string; at: number } | null>(null);
  const openDay = (day: HeatDay) => {
    setPicked(day.date);
    if (day.count > 0) onOpenDay?.(day.date);
  };
  const press = useLongPress<HeatDay>(openDay);
  if (model === null) return null;

  const days = model.weeks.flat().filter((d): d is HeatDay => d !== null);
  const chosen =
    days.find((d) => d.date === picked) ?? days.find((d) => d.date === today) ?? model.peak;
  const amountOf = (d: HeatDay) => (d.count === 0 ? null : formatAmount(d.total, currency));

  /** A tap picks the day; a second tap on it soon after, or Enter (no pointer), opens it. */
  function tap(e: MouseEvent<HTMLButtonElement>, day: HeatDay) {
    if (press.fired()) return;
    const last = lastTap.current;
    const again =
      e.detail === 0 ||
      (last !== null && last.date === day.date && e.timeStamp - last.at < DOUBLE_TAP_MS);
    lastTap.current = again ? null : { date: day.date, at: e.timeStamp };
    if (again) openDay(day);
    else setPicked(day.date);
  }

  function move(e: KeyboardEvent<HTMLButtonElement>, from: HeatDay) {
    const target = heatMove(days, from, e.key);
    if (target === null) return;
    e.preventDefault();
    if (target === undefined) return;
    setPicked(target.date);
    buttons.current.get(target.date)?.focus();
  }

  return (
    <div className="heat">
      <div
        className={onOpenWeek === undefined ? 'heat__grid' : 'heat__grid heat__grid--weeks'}
        role="group"
        aria-label={s.dayGrid}
      >
        {s.weekdays.map((w) => (
          <span key={w} className="text-fine heat__weekday" aria-hidden="true">
            {w}
          </span>
        ))}
        {onOpenWeek === undefined ? null : (
          <span className="text-fine heat__weekday" aria-hidden="true">
            {s.weekColumn}
          </span>
        )}
        {model.weeks.map(weekCells).flatMap((week) => [
          ...week.map(({ date, day }) =>
            day === null ? (
              <span key={`pad-${date}`} className="heat__pad" aria-hidden="true" />
            ) : (
              <button
                key={day.date}
                ref={(button) => {
                  if (button !== null) buttons.current.set(day.date, button);
                  return () => {
                    buttons.current.delete(day.date);
                  };
                }}
                type="button"
                data-date={day.date}
                className={`heat__day heat__day--${day.level}`}
                aria-label={s.dayCell(
                  formatDayLong(day.date),
                  amountOf(day),
                  s.expenseCount(day.count),
                )}
                aria-pressed={day.date === chosen.date}
                tabIndex={day.date === chosen.date ? 0 : -1}
                {...press.bind(day)}
                onClick={(e) => tap(e, day)}
                onKeyDown={(e) => move(e, day)}
              >
                {dayOfMonth(day.date)}
              </button>
            ),
          ),
          onOpenWeek === undefined ? null : (
            <WeekCell
              key={`week-${week[0]?.date ?? ''}`}
              week={week.map((cell) => cell.day)}
              currency={currency}
              onOpen={onOpenWeek}
            />
          ),
        ])}
      </div>
      <p className="heat__readout" aria-live="polite">
        {/* Keyed by the day, so each pick draws it anew and it rises in (styles/motion.css). */}
        <span key={chosen.date} className="heat__readout-day">
          {s.dayReadout(
            formatDayShort(chosen.date),
            amountOf(chosen),
            s.expenseCount(chosen.count),
          )}
        </span>
      </p>
      <div className="text-fine heat__legend">
        <span aria-hidden="true">{s.heatLess}</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <span key={level} className={`heat__swatch heat__day--${level}`} aria-hidden="true" />
        ))}
        <span aria-hidden="true">{s.heatMore}</span>
        <span className="heat__peak">
          {s.heatPeak(formatDayBrief(model.peak.date), formatWhole(model.peak.total, currency))}
        </span>
      </div>
      {model.capped ? <p className="heat__meta">{s.heatCapped(HEAT_MAX_WEEKS)}</p> : null}
    </div>
  );
}

/** The week's total at the end of its row, "€443 ›": opens the week (gap 95). */
function WeekCell({
  week,
  currency,
  onOpen,
}: {
  week: readonly (HeatDay | null)[];
  currency: string;
  onOpen: (from: string, to: string) => void;
}) {
  const days = week.filter((d): d is HeatDay => d !== null);
  const first = days[0];
  const last = days[days.length - 1];
  const total = days.reduce((sum, d) => sum + Math.max(0, d.total), 0);
  if (first === undefined || last === undefined || total === 0) {
    return <span className="heat__week heat__week--none" aria-hidden="true" />;
  }
  return (
    <button
      type="button"
      className="heat__week"
      aria-label={t.summary.weekCell(formatDayMonth(first.date), formatAmount(total, currency))}
      onClick={() => onOpen(first.date, last.date)}
    >
      {formatWhole(total, currency)}
      <ChevronRightIcon className="heat__week-icon" />
    </button>
  );
}

/** "1 June". */
function formatDayMonth(date: string): string {
  return formatDayLong(date).replace(/^\S+ /, '');
}
