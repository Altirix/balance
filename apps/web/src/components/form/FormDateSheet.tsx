import { useId, useState } from 'react';
import { useModal } from '../useModal';
import { BottomSheet } from '../BottomSheet';
import { addDays } from '../../features/expenses/query/values';
import { movedMonth } from '../../features/expenses/query';
import type { ProjectionState } from '@balance/core';
import { MAX_YEAR, MIN_YEAR } from '@balance/schema';
import {
  daysAgo,
  expenseDates,
  isPickableDay,
  lastUsedDay,
} from '../../features/expenses/date-chips';
import { t } from '../../i18n';
import '../../styles/filter-sheet.css';
import '../../styles/date-sheet.css';
import { longDay, MonthCalendar } from './MonthCalendar';

interface FormDateSheetProps {
  /** The date of the draft, or '' when it has none. */
  value: string;
  today: string;
  /** The group: its newest expense date before yesterday is a third quick pick. */
  state: ProjectionState;
  onUse: (day: string) => void;
  onClose: () => void;
  /** The sheet title: "Date" by default; a recurring bill has "First date" and "Ends". */
  title?: string;
  /** A muted line under the title. */
  note?: string;
  /** Days after today can be picked too (a bill's dates, a resume date). */
  later?: boolean;
  /** A first chip that clears the date and closes ("Never" for a bill's end). */
  none?: { label: string; onUse: () => void };
}

const FIRST_DAY = `${MIN_YEAR}-01-01`;
const LAST_DAY = `${MAX_YEAR}-12-31`;

/**
 * The Date sheet of the expense form (board AddExpenseDate): Today, Yesterday and the last date
 * used; the month with today ringed and later days greyed; the day picked, how long ago, and Use.
 * Recurring bills use it for their dates, with later days open and "Never" for no end.
 */
export default function FormDateSheet(props: FormDateSheetProps) {
  const d = t.expenses.form.dateSheet;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(props.onClose, false);
  const [day, setDay] = useState(props.value === '' ? props.today : props.value);
  const [month, setMonth] = useState(day.slice(0, 7));
  const pick = (next: string) => {
    setDay(next);
    setMonth(next.slice(0, 7));
  };
  const chips: { key: string; label: string; day: string }[] = [
    { key: 'today', label: t.common.today, day: props.today },
    { key: 'yesterday', label: t.common.yesterday, day: addDays(props.today, -1) },
  ];
  const [lastUsed] = useState(() => lastUsedDay(expenseDates(props.state), props.today));
  if (lastUsed !== null) chips.push({ key: 'last', label: longDay(lastUsed), day: lastUsed });
  const pickable = (x: string) =>
    props.later === true ? x >= FIRST_DAY && x <= LAST_DAY : isPickableDay(x, props.today);
  const { none } = props;

  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={props.title ?? t.common.date}
      closeLabel={d.close}
      closeRef={keepRef}
      className="date-sheet"
      onClose={props.onClose}
    >
      {props.note === undefined ? null : <p className="date-sheet__note">{props.note}</p>}
      <div role="group" aria-label={t.common.quickPicks} className="date-sheet__presets">
        {none === undefined ? null : (
          <button
            type="button"
            className="cat-chip"
            onClick={() => {
              none.onUse();
              props.onClose();
            }}
          >
            {none.label}
          </button>
        )}
        {chips.map((chip) => (
          <button key={chip.key} type="button" className="cat-chip" onClick={() => pick(chip.day)}>
            {chip.label}
          </button>
        ))}
      </div>
      <MonthCalendar
        month={month}
        today={props.today}
        isEnd={(x) => x === day}
        disabled={(x) => !pickable(x)}
        onMove={(by) => setMonth(movedMonth(month, by))}
        onTap={setDay}
      />
      <div className="filter-sheet__readback" role="status">
        <span className="filter-sheet__readback-text">
          <span className="filter-sheet__readback-label">{longDay(day)}</span>
        </span>
        <span className="filter-sheet__count">{d.ago(daysAgo(day, props.today))}</span>
      </div>
      <div className="filter-sheet__actions">
        <button
          type="button"
          className="filter-sheet__show"
          onClick={() => {
            props.onUse(day);
            props.onClose();
          }}
        >
          {d.use(longDay(day))}
        </button>
      </div>
    </BottomSheet>
  );
}
