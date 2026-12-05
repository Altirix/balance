import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { IsoDate } from '@balance/schema';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { EXPORT_PATH, PRINT_QUERY, buildPrintModel } from '../../features/export';
import { todayOf } from '../../features/settlements/actions';
import { PageHeader } from '../../components/PageHeader';
import { TableScroll } from '../../components/TableScroll';
import { t } from '../../i18n';
import '../../styles/export.css';

/** A date from the address, or null when it is missing or not a date. */
function dateParam(value: string | null): string | null {
  if (value === null) return null;
  const parsed = IsoDate.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Print view (F13-A2): the summary document of the group. The button calls
 * `window.print()`, so every browser offers "Save as PDF". Print styles in `export.css` hide the
 * app frame and the toolbar. No file is made, no library is loaded, nothing is sent.
 */
export function PrintView() {
  const ctx = useExpenseScreenContext();
  const [params] = useSearchParams();
  const s = t.exportData.print;
  const from = dateParam(params.get(PRINT_QUERY.from));
  const to = dateParam(params.get(PRINT_QUERY.to));

  const model = useMemo(
    () =>
      ctx === null
        ? null
        : buildPrintModel(
            ctx.state,
            from !== null && to !== null && from > to ? { from: null, to: null } : { from, to },
            todayOf(ctx.state),
          ),
    [ctx, from, to],
  );

  if (model === null) {
    return (
      <section aria-labelledby="screen-title" className="print stack">
        <PageHeader title={s.title} backTo={EXPORT_PATH} backLabel={s.back} />
        <p role="status" className="field__hint">
          {s.loading}
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="screen-title" className="print">
      <div className="print__toolbar">
        <PageHeader title={model.groupName} backTo={EXPORT_PATH} backLabel={s.back} />
        <button type="button" className="button" onClick={() => window.print()}>
          {s.printButton}
        </button>
        <p className="field__hint">{s.printHint}</p>
      </div>

      <header className="print__head">
        <p className="print__title">{model.groupName}</p>
        <p className="print__sub">{s.title}</p>
        <p className="print__meta">
          {s.period}: {model.periodText}
        </p>
        <p className="print__meta">{model.madeOn}</p>
      </header>

      <section aria-labelledby="print-balances" className="print__block">
        <h2 id="print-balances">{s.balancesTitle}</h2>
        <TableScroll label={s.balancesTitle}>
          <table className="print__table">
            <thead>
              <tr>
                <th scope="col">{s.columnMember}</th>
                <th scope="col" className="print__num">
                  {s.columnBalance}
                </th>
              </tr>
            </thead>
            <tbody>
              {model.balances.map((row) => (
                <tr key={row.name}>
                  <th scope="row">{row.name}</th>
                  <td className="print__num">{row.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        <p className="print__note">{s.balancesNote}</p>
      </section>

      <section aria-labelledby="print-transfers" className="print__block">
        <h2 id="print-transfers">{s.transfersTitle}</h2>
        {model.transfers.length === 0 ? (
          <p>{s.noTransfers}</p>
        ) : (
          <ul className="print__list">
            {model.transfers.map((tr, i) => (
              <li key={i}>{tr.text}</li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="print-expenses" className="print__block">
        <h2 id="print-expenses">{s.expensesTitle}</h2>
        {model.expenses.length === 0 ? (
          <p>{s.noExpenses}</p>
        ) : (
          <TableScroll label={s.expensesTitle}>
            <table className="print__table print__table--stack">
              <thead>
                <tr>
                  <th scope="col">{s.columnDate}</th>
                  <th scope="col">{s.columnDescription}</th>
                  <th scope="col">{s.columnCategory}</th>
                  <th scope="col">{s.columnPaidBy}</th>
                  <th scope="col" className="print__num">
                    {s.columnAmount}
                  </th>
                  <th scope="col" className="print__num">
                    {s.columnBase}
                  </th>
                </tr>
              </thead>
              <tbody>
                {model.expenses.map((row) => (
                  <tr key={row.id}>
                    <td data-label={s.columnDate}>{row.date}</td>
                    <td data-label={s.columnDescription} className="print__main">
                      {row.title}
                      {row.refund ? ` (${s.refund})` : ''}
                      {row.provisional ? ` (${s.provisional})` : ''}
                    </td>
                    <td data-label={s.columnCategory}>{row.category}</td>
                    <td data-label={s.columnPaidBy}>{row.paidBy}</td>
                    <td data-label={s.columnAmount} className="print__num">
                      {row.amountText}
                    </td>
                    <td data-label={s.columnBase} className="print__num">
                      {row.baseText}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </section>

      {model.budgets.rows.length === 0 ? null : (
        <section aria-labelledby="print-budgets" className="print__block">
          <h2 id="print-budgets">{s.budgetsTitle}</h2>
          <TableScroll label={s.budgetsTitle}>
            <table className="print__table">
              <thead>
                <tr>
                  <th scope="col">{s.columnBudgetFor}</th>
                  <th scope="col" className="print__num">
                    {s.columnBudget}
                  </th>
                  <th scope="col" className="print__num">
                    {s.columnSpent}
                  </th>
                  <th scope="col" className="print__num">
                    {s.columnLeft}
                  </th>
                </tr>
              </thead>
              <tbody>
                {model.budgets.rows.map((row, i) => (
                  <tr key={i}>
                    <th scope="row">{row.name}</th>
                    <td className="print__num">{row.amountText}</td>
                    <td className="print__num">{row.spentText ?? ''}</td>
                    <td className="print__num">{row.statusText ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          <p className="print__note">{model.budgets.noteText}</p>
        </section>
      )}

      <section aria-labelledby="print-categories" className="print__block">
        <h2 id="print-categories">{s.categoriesTitle}</h2>
        {model.categories.length === 0 ? (
          <p>{s.noExpenses}</p>
        ) : (
          <TableScroll label={s.categoriesTitle}>
            <table className="print__table">
              <thead>
                <tr>
                  <th scope="col">{s.columnCategory}</th>
                  <th scope="col" className="print__num">
                    {s.columnCount}
                  </th>
                  <th scope="col" className="print__num">
                    {s.columnAmount}
                  </th>
                  <th scope="col" className="print__num">
                    {s.columnShare}
                  </th>
                </tr>
              </thead>
              <tbody>
                {model.categories.map((row, i) => (
                  <tr key={i}>
                    <th scope="row">{row.name}</th>
                    <td className="print__num">{row.count}</td>
                    <td className="print__num">{row.totalText}</td>
                    <td className="print__num">{row.percentText}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{s.totalRow}</th>
                  <td className="print__num">{model.expenseCount}</td>
                  <td className="print__num">{model.totalText}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </TableScroll>
        )}
      </section>
    </section>
  );
}
