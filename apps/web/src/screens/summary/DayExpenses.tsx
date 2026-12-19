import { useMemo } from 'react';
import { Link } from '../../app/router';
import type { ProjectionState } from '@balance/core';
import { ChevronRightIcon } from '../../components/icons';
import { listExpenseRows } from '../../features/expenses/view';
import { todayOf } from '../../group/events';
import { t } from '../../i18n';
import { ExpenseListRow } from '../expenses/ExpenseListRow';

interface Props {
  state: ProjectionState;
  memberId: string;
  date: string;
}

/**
 * The expenses of an opened day (board SummaryDayOpened), as rows of the Expenses list, then "See
 * in Expenses ›", which opens the list searched for that day.
 */
export function DayExpenses({ state, memberId, date }: Props) {
  const today = todayOf(state);
  const rows = useMemo(
    () => listExpenseRows(state, memberId).filter((r) => r.date === date),
    [state, memberId, date],
  );
  return (
    <>
      <ul className="summary-expenses">
        {rows.map((row) => (
          <li key={row.id}>
            <ExpenseListRow row={row} today={today} />
          </li>
        ))}
      </ul>
      <Link className="summary-card__more" to="/expenses" state={{ query: `date:${date}` }}>
        {t.summary.seeInExpenses}
        <ChevronRightIcon className="icon" />
      </Link>
    </>
  );
}
