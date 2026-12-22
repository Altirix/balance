import { Link } from '../../app/router';
import { List } from '../../components/Card';
import { expenseList } from '../../features/expenses/list';
import type { GroupView } from '../../features/settlements/group-view';
import { t } from '../../i18n';
import { ExpenseListRow, PaymentListRow } from '../expenses/ExpenseListRow';
import { ALL_PAYMENTS } from './shared';

/** Expenses and payments on the home screen before the rest are left to the Expenses list. */
const SHOWN = 3;

/**
 * The latest three expenses, then the latest three payments, as rows of the Expenses list
 * (upcoming ones wait there; boards Balances, BalancesPayments and Desktop); "All payments" opens the rest in Expenses.
 */
export function Recently({ g }: { g: GroupView }) {
  const { rows, payments } = expenseList(g.counted, g.who.memberId, g.today);
  return (
    <>
      {rows.length === 0 ? null : (
        <List id="balances-recent" title={t.summary.desk.recently}>
          <ul className="balances__recent">
            {rows.slice(0, SHOWN).map((row) => (
              <li key={row.id}>
                <ExpenseListRow row={row} today={g.today} />
              </li>
            ))}
          </ul>
        </List>
      )}
      {payments.length === 0 ? null : (
        <List id="payments-title" title={t.common.payments}>
          <ul className="balances__recent">
            {payments.slice(0, SHOWN).map((row) => (
              <li key={row.id}>
                <PaymentListRow row={row} today={g.today} />
              </li>
            ))}
          </ul>
        </List>
      )}
      {payments.length > SHOWN ? (
        <Link className="button button--secondary button--block" {...ALL_PAYMENTS}>
          {t.balances.allPayments(payments.length)}
        </Link>
      ) : null}
    </>
  );
}
