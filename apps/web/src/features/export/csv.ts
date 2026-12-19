import {
  computeBalances,
  formatMoney,
  money,
  refundOriginal,
  type ProjectionState,
} from '@balance/core';
import { t } from '../../i18n';
import { monthRange } from '../summary/dates';
import { categoryDisplay } from '../expenses/view';
import { balanceDirection, budgetRows, columnMembers, memberName, payerNames } from './rows';

const s = t.exportData.csv;

/** Byte order mark. Excel needs it to read a CSV file as UTF-8. */
export const CSV_BOM = '﻿';

/** RFC 4180 line end. */
const CSV_EOL = '\r\n';

/**
 * First characters that make a spreadsheet read a text cell as a formula (CSV injection, docs/02
 * section 8): `=`, `+`, `-`, `@`, tab, and carriage return, and as defence in depth the full-width
 * forms of the first four (security review T11).
 */
const FORMULA_STARTS = ['=', '+', '-', '@', '\t', '\r', '＝', '＋', '－', '＠'];

/** Puts an apostrophe in front of a text cell that starts with a formula character. */
export function guardText(text: string): string {
  return FORMULA_STARTS.includes(text.charAt(0)) ? `'${text}` : text;
}

/**
 * A text cell as it appears in the file: guarded, and quoted when RFC 4180 needs it or when it
 * holds `;` or a tab. Spreadsheets in many locales split a CSV file on `;` (or a tab), and an
 * unquoted `x;=cmd` would then start a new cell with a formula. A quoted cell stays one cell
 * whatever the separator is (review IP-5).
 */
export function csvField(text: string): string {
  const guarded = guardText(text);
  return /[",;\t\r\n]/.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded;
}

/**
 * One column of a CSV file. A text cell is guarded against formulas. An amount cell holds minor
 * units of the group currency and is written as a plain decimal such as `-12.50`, never guarded,
 * so a refund stays a number; null leaves the cell empty.
 */
type CsvColumn<Row> = {
  readonly header: string | ((currency: string) => string);
} & (
  | { readonly text: (row: Row, currency: string) => string }
  | { readonly amount: (row: Row) => number | null }
);

/** Result of a CSV build. `rowCount` counts the data rows, not the header or a total row. */
interface CsvResult {
  readonly text: string;
  readonly rowCount: number;
}

/** A whole CSV document: byte order mark, a header row, the rows, each ended by CRLF. */
function writeCsv<Row>(
  columns: readonly CsvColumn<Row>[],
  rows: readonly Row[],
  currency: string,
): string {
  const cell = (column: CsvColumn<Row>, row: Row): string => {
    if ('text' in column) return csvField(column.text(row, currency));
    const minor = column.amount(row);
    return minor === null ? '' : formatMoney(money(minor, currency));
  };
  const header = columns.map((c) =>
    csvField(typeof c.header === 'string' ? c.header : c.header(currency)),
  );
  const lines = [header, ...rows.map((row) => columns.map((column) => cell(column, row)))];
  return CSV_BOM + lines.map((cells) => cells.join(',') + CSV_EOL).join('');
}

/** One expense, payment, or the closing balance row. `base` and `net` are base minor units. */
interface LedgerRow {
  readonly id: string;
  readonly date: string;
  readonly type: string;
  readonly description: string;
  readonly category: string;
  readonly subcategory: string;
  readonly original: string;
  readonly base: number | null;
  readonly paidBy: string;
  readonly note: string;
  readonly refundOf: string;
  /** Effect on each member: + is owed to the member, - means the member owes. */
  readonly net: ReadonlyMap<string, number>;
}

const LEDGER_COLUMNS = [
  { header: t.common.date, text: (row) => row.date },
  { header: s.columns.type, text: (row) => row.type },
  { header: t.common.description, text: (row) => row.description },
  { header: t.common.category, text: (row) => row.category },
  { header: s.columns.subcategory, text: (row) => row.subcategory },
  { header: s.columns.original, text: (row) => row.original },
  { header: s.columns.base, amount: (row) => row.base },
  { header: t.common.paidBy, text: (row) => row.paidBy },
  { header: t.common.note, text: (row) => row.note },
] as const satisfies readonly CsvColumn<LedgerRow>[];

/** Last column, after the member columns, so the columns before it keep their places (D39). */
const REFUND_COLUMN = {
  header: t.common.refundOf,
  text: (row) => row.refundOf,
} as const satisfies CsvColumn<LedgerRow>;

function netOf(deltas: readonly (readonly [string, number])[]): Map<string, number> {
  const net = new Map<string, number>();
  for (const [id, delta] of deltas) net.set(id, (net.get(id) ?? 0) + delta);
  return net;
}

const originalText = (amount: number, currency: string) =>
  `${currency} ${formatMoney(money(amount, currency))}`;

/** Expenses and payments that are not deleted, oldest first. */
function ledgerRows(state: ProjectionState): LedgerRow[] {
  const expenses = Object.values(state.expenses)
    .filter((record) => !record.deleted)
    .map((record): LedgerRow => {
      const e = record.data;
      const original = refundOriginal(state, record)?.data;
      const category = categoryDisplay(state, e.category_id);
      return {
        id: record.id,
        date: e.expense_date,
        type: e.amount < 0 ? t.common.refund : t.common.expense,
        description: e.title,
        category: category.topLabel,
        subcategory: category.subLabel,
        original: originalText(e.amount, e.currency),
        base: e.base_amount,
        paidBy: payerNames(state, e.payers),
        note: e.note ?? '',
        refundOf: original === undefined ? '' : s.refundOf(original.expense_date, original.title),
        net: netOf([
          ...e.payers.map((p) => [p.member_id, p.base_amount] as const),
          ...e.shares.map((share) => [share.member_id, -share.base_amount] as const),
        ]),
      };
    });
  const payments = Object.values(state.settlements)
    .filter((record) => !record.deleted)
    .map((record): LedgerRow => {
      const p = record.data;
      const from = memberName(state, p.from_member_id);
      return {
        id: record.id,
        date: p.settled_date,
        type: t.common.payment,
        description: s.paymentDescription(from, memberName(state, p.to_member_id)),
        category: t.common.payment,
        subcategory: '',
        original: originalText(p.amount, p.currency),
        base: p.base_amount,
        paidBy: from,
        note: p.note ?? '',
        refundOf: '',
        net: netOf([
          [p.from_member_id, p.base_amount],
          [p.to_member_id, -p.base_amount],
        ]),
      };
    });
  return [...expenses, ...payments].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
}

const currencyOf = (state: ProjectionState) => state.group?.data.base_currency ?? '';

/**
 * CSV of all expenses and payments (F13-A1), oldest first: the ledger columns, one column for
 * each member with the net effect in base currency, and "Refund of". The last row holds the
 * balances, so the file ties out with the app.
 */
export function buildExpensesCsv(state: ProjectionState): CsvResult {
  const entries = ledgerRows(state);
  const balances = computeBalances(state);
  const involved = entries.flatMap((entry) => [...entry.net.keys()]);
  const memberColumns = columnMembers(state, balances, involved).map((m): CsvColumn<LedgerRow> => ({
    header: m.header,
    amount: (row) => row.net.get(m.id) ?? 0,
  }));
  const totalRow: LedgerRow = {
    id: '',
    date: '',
    type: t.common.balance,
    description: s.totalBalance,
    category: '',
    subcategory: '',
    original: '',
    base: null,
    paidBy: '',
    note: '',
    refundOf: '',
    net: balances,
  };
  const columns = [...LEDGER_COLUMNS, ...memberColumns, REFUND_COLUMN];
  return {
    text: writeCsv(columns, [...entries, totalRow], currencyOf(state)),
    rowCount: entries.length,
  };
}

interface BalanceRow {
  readonly header: string;
  readonly amount: number;
}

const BALANCE_STATUS = {
  owed: s.balances.owed,
  owes: s.balances.owes,
  settled: t.common.settled,
};

const BALANCE_COLUMNS = [
  { header: t.common.member, text: (row) => row.header },
  { header: s.balances.balance, amount: (row) => row.amount },
  { header: t.common.currency, text: (_row, currency) => currency },
  { header: t.common.status, text: (row) => BALANCE_STATUS[balanceDirection(row.amount)] },
] as const satisfies readonly CsvColumn<BalanceRow>[];

/** CSV of the balances (F13): one row for each member who gets a column. */
export function buildBalancesCsv(state: ProjectionState): CsvResult {
  const balances = computeBalances(state);
  const rows = columnMembers(state, balances).map((m) => ({
    header: m.header,
    amount: balances.get(m.id) ?? 0,
  }));
  return { text: writeCsv(BALANCE_COLUMNS, rows, currencyOf(state)), rowCount: rows.length };
}

type BudgetRow = ReturnType<typeof budgetRows>['rows'][number] & { readonly month: string };

const BUDGET_COLUMNS = [
  { header: t.common.budgetFor, text: (row) => row.name },
  { header: s.budgets.amount, amount: (row) => row.amount },
  { header: s.budgets.month, text: (row) => row.month },
  { header: s.budgets.spent, amount: (row) => row.spent ?? 0 },
  { header: s.budgets.left, amount: (row) => row.remaining ?? row.amount },
  { header: t.common.status, text: (row) => (row.over ? s.budgets.over : s.budgets.within) },
] as const satisfies readonly CsvColumn<BudgetRow>[];

/**
 * CSV of the monthly budgets (F15-A4), the group budget first. Spent and left are for the month
 * that holds `today`; left is below 0 when the month is over budget.
 */
export function buildBudgetsCsv(state: ProjectionState, today: string): CsvResult {
  const { month, rows } = budgetRows(state, monthRange(today.slice(0, 7)));
  const withMonth = rows.map((row) => ({ ...row, month: month ?? '' }));
  return { text: writeCsv(BUDGET_COLUMNS, withMonth, currencyOf(state)), rowCount: rows.length };
}
