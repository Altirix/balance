import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import {
  DATE_MODES,
  dateOperatorOf,
  datePickedOf,
  isHalf,
  isInside,
  monthWeeks,
  pickOfPreset,
  presetsOf,
  rangeOutside,
  tapDay,
  withMode,
  type DatePick,
} from '../../features/expenses/query/date-pick';
import type { ParsedQuery } from '../../features/expenses/query';
import { withoutPicked } from '../../features/expenses/query/pick';
import { t } from '../../i18n';
import '../../styles/filter-sheet.css';
import '../../styles/date-sheet.css';

interface DateSheetProps {
  query: string;
  parsed: ParsedQuery;
  today: string;
  /** Days that have an expense: a dot under the day. */
  expenseDays: ReadonlySet<string>;
  countOf: (query: string) => number;
  onSet: (query: string) => void;
  onClose: () => void;
}

const LONG = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const at = (day: string) => new Date(`${day}T00:00:00Z`);
const long = (day: string) => LONG.format(at(day)).replace(',', '');

/** "Wed 3 Jun – Sun 7 Jun", "After Wed 3 Jun": what a pick reads as. */
function readbackOf(pick: DatePick): string | null {
  const d = t.search.dateSheet;
  if (pick.from === null) return null;
  const from = long(pick.from);
  if (pick.mode === 'after') return d.after(from);
  if (pick.mode === 'before') return d.before(from);
  if (pick.mode === 'day' || pick.to === pick.from) return from;
  if (pick.to === null) return d.pickEnd(from);
  return d.range(from, long(pick.to));
}

/**
 * The Date sheet of the Expenses filter row (board ExpensesDatePicker): Range, Day, After or
 * Before; quick picks; a month calendar with a dot on days that have expenses; what the pick
 * reads as, the operator it writes and how many expenses that shows; then Clear and Show N.
 */
export default function DateSheet(props: DateSheetProps) {
  const d = t.search.dateSheet;
  const s = t.search.sheet;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(props.onClose, false);
  const { pick: start, picked } = datePickedOf(props.parsed);
  const [pick, setPick] = useState<DatePick>(start ?? { mode: 'range', from: null, to: null });
  const shownDay = pick.from ?? props.today;
  const [month, setMonth] = useState(() => shownDay.slice(0, 7));
  const rest = withoutPicked(props.query, picked);
  const half = isHalf(pick);
  // A half range reads back as its first day, but Show waits for the last one.
  const operator = dateOperatorOf(half ? { ...pick, mode: 'day' } : pick, props.today);
  const next = [rest, operator].filter((x) => x !== '').join(' ');
  const total = props.countOf(next);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const move = (by: number) => {
    const shifted = new Date(Date.UTC(y, m - 1 + by, 1)).toISOString();
    setMonth(shifted.slice(0, 7));
  };

  return createPortal(
    <div
      className="filter-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        className="filter-sheet date-sheet"
        onKeyDown={onKeyDown}
      >
        <span className="filter-sheet__handle" aria-hidden="true" />
        <div className="filter-sheet__head">
          <h2 id={`${uid}-title`} className="filter-sheet__title">
            {d.title}
          </h2>
          <button
            ref={keepRef}
            type="button"
            className="filter-sheet__close"
            aria-label={s.close}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        <div role="group" aria-label={d.modesLabel} className="date-sheet__modes">
          {DATE_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={pick.mode === mode}
              onClick={() => setPick(withMode(pick, mode))}
            >
              {d.modes[mode]}
            </button>
          ))}
        </div>
        <div role="group" aria-label={d.presetsLabel} className="date-sheet__presets">
          {presetsOf(pick.mode).map((preset) => (
            <button
              key={preset}
              type="button"
              className="cat-chip"
              onClick={() => {
                const picked = pickOfPreset(preset, pick.mode, props.today);
                setPick(picked);
                setMonth((picked.from ?? props.today).slice(0, 7));
              }}
            >
              {d.presets[preset]}
            </button>
          ))}
        </div>
        <Calendar
          year={y}
          month={m}
          pick={pick}
          expenseDays={props.expenseDays}
          onMove={move}
          onTap={(day) => setPick(tapDay(pick, day))}
        />
        <Readback pick={pick} operator={operator} total={total} />
        <div className="filter-sheet__actions">
          <button
            type="button"
            className="filter-sheet__clear"
            onClick={() => setPick({ mode: pick.mode, from: null, to: null })}
          >
            {s.clear}
          </button>
          <button
            type="button"
            className="filter-sheet__show"
            disabled={half || (operator !== '' && total === 0)}
            onClick={() => {
              props.onSet(next);
              props.onClose();
            }}
          >
            {operator !== '' && total === 0 && !half ? d.showNone : s.show(total)}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** What the pick reads as, the operator it writes, and how many expenses that shows. */
function Readback(props: { pick: DatePick; operator: string; total: number }) {
  const d = t.search.dateSheet;
  const readback = readbackOf(props.pick);
  if (readback === null) return null;
  const none = props.total === 0 && !isHalf(props.pick);
  return (
    <div className="filter-sheet__readback" role="status">
      <span className="filter-sheet__readback-text">
        <span className="filter-sheet__readback-label">{readback}</span>
        {props.operator === '' ? null : (
          <code className="filter-sheet__readback-op">{props.operator}</code>
        )}
      </span>
      <span className={`filter-sheet__count${none ? ' filter-sheet__count--none' : ''}`}>
        {none ? d.noExpenses : t.search.sheet.count(props.total)}
      </span>
    </div>
  );
}

/** The month: ‹ June 2026 ›, the weekdays, and the days as buttons. */
function Calendar(props: {
  year: number;
  month: number;
  pick: DatePick;
  expenseDays: ReadonlySet<string>;
  onMove: (by: number) => void;
  onTap: (day: string) => void;
}) {
  const d = t.search.dateSheet;
  const uid = useId();
  const { pick } = props;
  const inside = (day: string) => isInside(pick, day);
  const outside = rangeOutside(pick, props.year, props.month);
  const isEnd = (day: string) => day === pick.from || (pick.mode === 'range' && day === pick.to);
  const title = MONTH.format(new Date(Date.UTC(props.year, props.month - 1, 1)));
  return (
    <div className="date-sheet__calendar">
      <div className="date-sheet__month">
        <button
          type="button"
          className="date-sheet__nav"
          aria-label={d.previous}
          onClick={() => props.onMove(-1)}
        >
          <ChevronLeftIcon className="icon" />
        </button>
        <h3 id={`${uid}-month`} className="date-sheet__month-title">
          {title}
        </h3>
        <button
          type="button"
          className="date-sheet__nav"
          aria-label={d.next}
          onClick={() => props.onMove(1)}
        >
          <ChevronRightIcon className="icon" />
        </button>
      </div>
      <table className="date-sheet__grid" aria-labelledby={`${uid}-month`}>
        <thead>
          <tr>
            {d.weekdays.map((w) => (
              <th key={w} scope="col">
                {w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(props.year, props.month).map((week, i) => (
            <tr key={i}>
              {week.map((day, j) => (
                <td key={day ?? `pad-${j}`}>
                  {day === null ? null : (
                    <button
                      type="button"
                      className={`date-sheet__day${inside(day) ? ' date-sheet__day--in' : ''}`}
                      aria-pressed={isEnd(day)}
                      aria-label={`${LONG.format(at(day))}${
                        props.expenseDays.has(day) ? `, ${d.hasExpenses}` : ''
                      }`}
                      onClick={() => props.onTap(day)}
                    >
                      {Number(day.slice(8))}
                      {props.expenseDays.has(day) ? (
                        <span className="date-sheet__dot" aria-hidden="true" />
                      ) : null}
                    </button>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {outside.startsBefore === null && outside.endsAfter === null ? null : (
        <p className="date-sheet__outside">
          <span>{outside.startsBefore === null ? '' : d.startsOn(long(outside.startsBefore))}</span>
          <span>{outside.endsAfter === null ? '' : d.endsOn(long(outside.endsAfter))}</span>
        </p>
      )}
    </div>
  );
}
