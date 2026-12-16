import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { addDays } from '../../features/expenses/query/values';
import type { ProjectionState } from '@balance/core';
import {
  daysAgo,
  expenseDates,
  isPickableDay,
  lastUsedDay,
} from '../../features/expenses/date-chips';
import { t } from '../../i18n';
import '../../styles/filter-sheet.css';
import '../../styles/date-sheet.css';
import { longDay, MonthCalendar, movedMonth } from './MonthCalendar';

interface FormDateSheetProps {
  /** The date of the draft, or '' when it has none. */
  value: string;
  today: string;
  /** The group: its newest expense date before yesterday is a third quick pick. */
  state: ProjectionState;
  onUse: (day: string) => void;
  onClose: () => void;
}

/**
 * The Date sheet of the expense form (board AddExpenseDate): Today, Yesterday and the last date
 * used; the month with today ringed and later days greyed; the day picked, how long ago, and Use.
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
    { key: 'today', label: d.today, day: props.today },
    { key: 'yesterday', label: d.yesterday, day: addDays(props.today, -1) },
  ];
  const [lastUsed] = useState(() => lastUsedDay(expenseDates(props.state), props.today));
  if (lastUsed !== null) chips.push({ key: 'last', label: longDay(lastUsed), day: lastUsed });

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
            {t.expenses.form.date}
          </h2>
          <button
            ref={keepRef}
            type="button"
            className="filter-sheet__close"
            aria-label={d.close}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        <div role="group" aria-label={d.quickLabel} className="date-sheet__presets">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              className="cat-chip"
              onClick={() => pick(chip.day)}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <MonthCalendar
          month={month}
          today={props.today}
          isEnd={(x) => x === day}
          disabled={(x) => !isPickableDay(x, props.today)}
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
      </div>
    </div>,
    document.body,
  );
}
