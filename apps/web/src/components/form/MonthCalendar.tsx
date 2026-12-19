import { useId, type ReactNode } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '../icons';
import { monthWeeks } from '../../features/expenses/query';
import { t } from '../../i18n';
import '../../styles/date-sheet.css';

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const LONG = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** "Wed 3 Jun": a day as the date sheets read it. */
export const longDay = (day: string) => LONG.format(new Date(`${day}T00:00:00Z`)).replace(',', '');

interface MonthCalendarProps {
  /** The month shown, as "2026-06". */
  month: string;
  onMove: (by: number) => void;
  onTap: (day: string) => void;
  /** The picked ends: filled circles. */
  isEnd: (day: string) => boolean;
  /** Shaded between the ends. */
  inside?: (day: string) => boolean;
  /** Greyed and not tappable (future days on the form, board AddExpenseDate). */
  disabled?: (day: string) => boolean;
  /** Ringed when not picked (board AddExpenseDate). */
  today?: string;
  /** A dot under days that have expenses (board ExpensesDatePicker). */
  expenseDays?: ReadonlySet<string>;
  /** A line under the days, such as where a range starts outside the month. */
  note?: ReactNode;
}

/** The month of the date sheets: ‹ June 2026 ›, the weekdays, and the days as buttons. */
export function MonthCalendar(props: MonthCalendarProps) {
  const d = t.search.dateSheet;
  const uid = useId();
  const title = MONTH.format(new Date(`${props.month}-01T00:00:00Z`));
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
          {monthWeeks(props.month).map((week) => (
            <tr key={week[0]}>
              {week.map((day) => (
                <td key={day}>
                  {day.startsWith(props.month) ? <Day day={day} {...props} /> : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {props.note ?? null}
    </div>
  );
}

function Day({ day, ...props }: MonthCalendarProps & { day: string }) {
  const d = t.search.dateSheet;
  const dotted = props.expenseDays?.has(day) ?? false;
  const classes = ['date-sheet__day'];
  if (props.inside?.(day)) classes.push('date-sheet__day--in');
  if (day === props.today) classes.push('date-sheet__day--today');
  return (
    <button
      type="button"
      className={classes.join(' ')}
      aria-pressed={props.isEnd(day)}
      aria-current={day === props.today ? 'date' : undefined}
      disabled={props.disabled?.(day)}
      aria-label={`${longDay(day)}${dotted ? `, ${d.hasExpenses}` : ''}`}
      onClick={() => props.onTap(day)}
    >
      {Number(day.slice(8))}
      {dotted ? <span className="date-sheet__dot" aria-hidden="true" /> : null}
    </button>
  );
}
