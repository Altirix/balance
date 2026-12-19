import { useSearchParams } from '../../app/router';
import { IsoDate } from '@balance/schema';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { EXPORT_PATH, PRINT_QUERY, buildPrintModel } from '../../features/export';
import { todayOf } from '../../group/events';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { TableScroll } from '../../components/TableScroll';
import { t } from '../../i18n';
import '../../styles/export.css';

type PrintModel = ReturnType<typeof buildPrintModel>;

const s = t.exportData.print;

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
  const from = dateParam(params.get(PRINT_QUERY.from));
  const to = dateParam(params.get(PRINT_QUERY.to));

  if (ctx === null) {
    return (
      <LoadingScreen
        title={s.title}
        backTo={EXPORT_PATH}
        backLabel={t.common.backToYourData}
        className="print stack"
        text={s.loading}
      />
    );
  }
  const model = buildPrintModel(
    ctx.state,
    from !== null && to !== null && from > to ? { from: null, to: null } : { from, to },
    todayOf(ctx.state),
  );

  return (
    <section aria-labelledby="screen-title" className="print">
      <div className="print__toolbar">
        <PageHeader
          title={model.groupName}
          backTo={EXPORT_PATH}
          backLabel={t.common.backToYourData}
        />
        <button type="button" className="button" onClick={() => window.print()}>
          {s.printButton}
        </button>
        <p className="field__hint">{s.printHint}</p>
      </div>

      <header className="print__head">
        <p className="print__title">{model.groupName}</p>
        <p className="print__sub">{s.title}</p>
        <p className="print__meta">
          {t.common.period}: {model.periodText}
        </p>
        <p className="print__meta">{model.madeOn}</p>
      </header>

      <PrintBalances model={model} />
      <PrintTransfers model={model} />
      <PrintExpenses model={model} />
      {model.budgets.rows.length === 0 ? null : <PrintBudgets model={model} />}
      <PrintCategories model={model} />
    </section>
  );
}

/** The balances of every member. */
function PrintBalances({ model }: { model: PrintModel }) {
  return (
    <section aria-labelledby="print-balances" className="print__block">
      <h2 id="print-balances">{t.common.balances}</h2>
      <TableScroll label={t.common.balances}>
        <table className="print__table">
          <thead>
            <tr>
              <th scope="col">{t.common.member}</th>
              <th scope="col" className="print__num">
                {t.common.balance}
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
  );
}

/** Suggested transfers that settle every balance. */
function PrintTransfers({ model }: { model: PrintModel }) {
  return (
    <section aria-labelledby="print-transfers" className="print__block">
      <h2 id="print-transfers">{s.transfersTitle}</h2>
      {model.transfers.length === 0 ? (
        <p>{s.noTransfers}</p>
      ) : (
        <ul className="print__list">
          {model.transfers.map((tr) => (
            <li key={tr.key}>{tr.text}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The expenses of the period. */
function PrintExpenses({ model }: { model: PrintModel }) {
  return (
    <section aria-labelledby="print-expenses" className="print__block">
      <h2 id="print-expenses">{t.common.expenses}</h2>
      {model.expenses.length === 0 ? (
        <p>{s.noExpenses}</p>
      ) : (
        <TableScroll label={t.common.expenses}>
          <table className="print__table print__table--stack">
            <thead>
              <tr>
                <th scope="col">{t.common.date}</th>
                <th scope="col">{t.common.description}</th>
                <th scope="col">{t.common.category}</th>
                <th scope="col">{t.common.paidBy}</th>
                <th scope="col" className="print__num">
                  {t.common.amount}
                </th>
                <th scope="col" className="print__num">
                  {s.columnBase}
                </th>
              </tr>
            </thead>
            <tbody>
              {model.expenses.map((row) => (
                <tr key={row.id}>
                  <td data-label={t.common.date}>{row.date}</td>
                  <td data-label={t.common.description} className="print__main">
                    {row.title}
                    {row.refund ? ` (${t.common.refund})` : ''}
                    {row.provisional ? ` (${t.common.provisionalRate})` : ''}
                  </td>
                  <td data-label={t.common.category}>{row.category}</td>
                  <td data-label={t.common.paidBy}>{row.paidBy}</td>
                  <td data-label={t.common.amount} className="print__num">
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
  );
}

/** The budgets, with the spending of a whole month. */
function PrintBudgets({ model }: { model: PrintModel }) {
  return (
    <section aria-labelledby="print-budgets" className="print__block">
      <h2 id="print-budgets">{s.budgetsTitle}</h2>
      <TableScroll label={s.budgetsTitle}>
        <table className="print__table">
          <thead>
            <tr>
              <th scope="col">{t.common.budgetFor}</th>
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
            {model.budgets.rows.map((row) => (
              <tr key={row.key}>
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
  );
}

/** Totals by category, with their sum. */
function PrintCategories({ model }: { model: PrintModel }) {
  return (
    <section aria-labelledby="print-categories" className="print__block">
      <h2 id="print-categories">{s.categoriesTitle}</h2>
      {model.categories.length === 0 ? (
        <p>{s.noExpenses}</p>
      ) : (
        <TableScroll label={s.categoriesTitle}>
          <table className="print__table">
            <thead>
              <tr>
                <th scope="col">{t.common.category}</th>
                <th scope="col" className="print__num">
                  {t.common.expenses}
                </th>
                <th scope="col" className="print__num">
                  {t.common.amount}
                </th>
                <th scope="col" className="print__num">
                  {t.common.share}
                </th>
              </tr>
            </thead>
            <tbody>
              {model.categories.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.name}</th>
                  <td className="print__num">{row.count}</td>
                  <td className="print__num">{row.totalText}</td>
                  <td className="print__num">{row.percentText}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{t.common.total}</th>
                <td className="print__num">{model.expenseCount}</td>
                <td className="print__num">{model.totalText}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </TableScroll>
      )}
    </section>
  );
}
