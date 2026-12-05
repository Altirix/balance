import { Link } from 'react-router-dom';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { formatAmount, formatWithBase, sharesSymbol } from '../../features/currency/format';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { listExpenseRows } from '../../features/expenses/view';
import { assignPath } from '../../features/receipt-assign/constants';

/** "Paid by Ben" for one payer, "Ana and Ben paid" for several. */
function paidText(names: readonly string[]): string {
  const s = t.expenses.list;
  return names.length === 1 ? s.paidBy(names[0] ?? '') : s.severalPaid(names);
}

/** Expenses tab: newest first, with an add button. */
export function Expenses() {
  const ctx = useExpenseScreenContext();
  const s = t.expenses.list;

  // The heading shows at once. The list follows when the device database answers.
  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{t.screens.expenses.title}</h1>
      </section>
    );
  }
  const today = dateInZone(ctx.timeZone);
  const rows = listExpenseRows(ctx.state, ctx.memberId);

  return (
    <section aria-labelledby="screen-title">
      <h1 id="screen-title">{t.screens.expenses.title}</h1>

      {rows.length === 0 ? (
        <div className="empty">
          <p>{s.empty}</p>
          <Link className="button" to="/group/add">
            {s.emptyAction}
          </Link>
        </div>
      ) : (
        <>
          <Link className="button button--block" to="/group/add">
            <span aria-hidden="true">+</span>&nbsp;{s.add}
          </Link>
          <ul className="expense-list" aria-label={s.listLabel}>
            {rows.map((row) => {
              const amount = formatAmount(row.amount, row.currency);
              const both = formatWithBase(
                row.amount,
                row.currency,
                row.baseAmount,
                row.baseCurrency,
              );
              const foreign = row.currency !== row.baseCurrency;
              const date = formatShortDate(row.date, today);
              return (
                <li key={row.id}>
                  <Link
                    className="expense-row"
                    to={row.openReceipt ? assignPath(row.id) : `/expenses/${row.id}`}
                    aria-label={`${s.openLabel(row.title, both, date)}${row.openReceipt ? `, ${t.receipt.openBadge}` : ''}${row.recurringBillId !== null ? `, ${t.recurring.mark}` : ''}${row.provisional ? `, ${t.currency.rate.provisionalLabel}` : ''}`}
                  >
                    <span className="expense-row__main" aria-hidden="true">
                      <span className="expense-row__title">{row.title}</span>
                      <span className="expense-row__meta">
                        {row.category.icon} {row.category.label} · {date} ·{' '}
                        {paidText(row.payerNames)}
                      </span>
                      {row.refund ||
                      row.openReceipt ||
                      row.pending ||
                      row.provisional ||
                      row.recurringBillId !== null ? (
                        <span className="expense-row__badges">
                          {row.refund ? (
                            <span className="badge">{t.expenses.common.refundBadge}</span>
                          ) : null}
                          {row.openReceipt ? (
                            <span className="badge receipt-open-badge">{t.receipt.openBadge}</span>
                          ) : null}
                          {row.recurringBillId !== null ? (
                            <span className="badge">{t.recurring.mark}</span>
                          ) : null}
                          {row.provisional ? <ProvisionalMark /> : null}
                          {row.pending ? (
                            <span className="badge">{t.expenses.common.pendingBadge}</span>
                          ) : null}
                        </span>
                      ) : null}
                    </span>
                    <span className="expense-row__money" aria-hidden="true">
                      <span className="expense-row__amount">{amount}</span>
                      {foreign ? (
                        <span className="expense-row__base">
                          {formatAmount(row.baseAmount, row.baseCurrency, {
                            withCode: sharesSymbol(row.currency, row.baseCurrency),
                          })}
                        </span>
                      ) : null}
                      <span className="expense-row__share">
                        {row.yourShare === null
                          ? s.notInSplit
                          : s.yourShare(formatAmount(row.yourShare, row.currency))}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
