import { useMemo } from 'react';
import { Card } from '../../components/Card';
import { listExpenseRows } from '../../features/expenses/view';
import { t } from '../../i18n';
import { ExpenseListRow } from '../expenses/ExpenseListRow';
import type { GroupView } from '../../features/settlements/group-view';

/** Latest expenses in the Recently card (boards Balances and Desktop). */
const RECENT_SHOWN = 3;

/** The latest expenses as rows of the Expenses list (boards Balances and Desktop, "Recently"). */
export function Recently({ g }: { g: GroupView }) {
  const rows = useMemo(
    () => listExpenseRows(g.state, g.who.memberId).slice(0, RECENT_SHOWN),
    [g.state, g.who.memberId],
  );
  if (rows.length === 0) return null;
  return (
    <Card id="balances-recent" title={t.summary.desk.recently}>
      <ul className="balances__recent">
        {rows.map((row) => (
          <li key={row.id}>
            <ExpenseListRow row={row} today={g.today} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
