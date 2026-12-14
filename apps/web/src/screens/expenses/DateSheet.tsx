import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import {
  DATE_MODES,
  dateOperatorOf,
  datePickedOf,
  isHalf,
  isInside,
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
import { longDay, MonthCalendar, movedMonth } from './MonthCalendar';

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

/** "Wed 3 Jun – Sun 7 Jun", "After Wed 3 Jun": what a pick reads as. */
function readbackOf(pick: DatePick): string | null {
  const d = t.search.dateSheet;
  if (pick.from === null) return null;
  const from = longDay(pick.from);
  if (pick.mode === 'after') return d.after(from);
  if (pick.mode === 'before') return d.before(from);
  if (pick.mode === 'day' || pick.to === pick.from) return from;
  if (pick.to === null) return d.pickEnd(from);
  return d.range(from, longDay(pick.to));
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
  const outside = rangeOutside(pick, y, m);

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
        <MonthCalendar
          month={month}
          expenseDays={props.expenseDays}
          isEnd={(day) => day === pick.from || (pick.mode === 'range' && day === pick.to)}
          inside={(day) => isInside(pick, day)}
          onMove={(by) => setMonth(movedMonth(month, by))}
          onTap={(day) => setPick(tapDay(pick, day))}
          note={<OutsideNote {...outside} />}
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

/** Where a range starts or ends past the month shown (board ExpensesDatePickerMonths). */
function OutsideNote(props: { startsBefore: string | null; endsAfter: string | null }) {
  const d = t.search.dateSheet;
  if (props.startsBefore === null && props.endsAfter === null) return null;
  return (
    <p className="date-sheet__outside">
      <span>{props.startsBefore === null ? '' : d.startsOn(longDay(props.startsBefore))}</span>
      <span>{props.endsAfter === null ? '' : d.endsOn(longDay(props.endsAfter))}</span>
    </p>
  );
}
