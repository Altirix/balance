import { computeBalances, refundOriginal, type ProjectionState } from '@balance/core';
import { categoryDisplay } from '../expenses/view';
import { t } from '../../i18n';
import { plainDecimal } from './amounts';
import { buildCsv, csvNumber, type CsvCell } from './csv';
import { PAYER_SEPARATOR } from './constants';
import { budgetRows } from './budgets';
import { monthRange } from '../budget/month';
import { columnMembers } from './members';

const s = t.exportData.csv;

/** One entry of the ledger before it becomes cells. Amounts are minor units. */
interface LedgerEntry {
  readonly id: string;
  readonly date: string;
  readonly type: string;
  readonly description: string;
  /** Top-level category name (D37). */
  readonly category: string;
  /** Sub-category name, or '' when the expense is filed under a top-level category. */
  readonly subcategory: string;
  readonly original: string;
  readonly base: number;
  readonly paidBy: string;
  readonly note: string;
  /** A linked refund (D39): the date and description of its original. Empty for any other row. */
  readonly refundOf: string;
  /** Net effect on each member in base minor units: + is owed, - owes. Sums to 0. */
  readonly net: ReadonlyMap<string, number>;
}

function addNet(net: Map<string, number>, id: string, delta: number): void {
  net.set(id, (net.get(id) ?? 0) + delta);
}

function nameOf(state: ProjectionState, id: string): string {
  return state.members[id]?.data.name ?? '?';
}

/** Entries of the log that count: not deleted. A rolled back entry is already in its old form. */
function ledgerEntries(state: ProjectionState): LedgerEntry[] {
  const entries: LedgerEntry[] = [];

  for (const record of Object.values(state.expenses)) {
    if (record.deleted) continue;
    const e = record.data;
    const original = refundOriginal(state, record)?.data;
    const net = new Map<string, number>();
    for (const payer of e.payers) addNet(net, payer.member_id, payer.base_amount);
    for (const share of e.shares) addNet(net, share.member_id, -share.base_amount);
    const category = categoryDisplay(state, e.category_id);
    entries.push({
      id: record.id,
      date: e.expense_date,
      type: e.amount < 0 ? t.common.refund : t.common.expense,
      description: e.title,
      category: category.topLabel,
      subcategory: category.subLabel,
      original: `${e.currency} ${plainDecimal(e.amount, e.currency)}`,
      base: e.base_amount,
      paidBy: e.payers.map((p) => nameOf(state, p.member_id)).join(PAYER_SEPARATOR),
      note: e.note ?? '',
      refundOf: original === undefined ? '' : s.refundOf(original.expense_date, original.title),
      net,
    });
  }

  for (const record of Object.values(state.settlements)) {
    if (record.deleted) continue;
    const p = record.data;
    const net = new Map<string, number>();
    addNet(net, p.from_member_id, p.base_amount);
    addNet(net, p.to_member_id, -p.base_amount);
    entries.push({
      id: record.id,
      date: p.settled_date,
      type: t.common.payment,
      description: s.paymentDescription(
        nameOf(state, p.from_member_id),
        nameOf(state, p.to_member_id),
      ),
      category: t.common.payment,
      subcategory: '',
      original: `${p.currency} ${plainDecimal(p.amount, p.currency)}`,
      base: p.base_amount,
      paidBy: nameOf(state, p.from_member_id),
      note: p.note ?? '',
      refundOf: '',
      net,
    });
  }

  return entries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** Result of a CSV build. */
export interface CsvResult {
  readonly text: string;
  /** Number of expense and payment rows, not counting the header and the balance row. */
  readonly rowCount: number;
}

/**
 * CSV of all expenses and settlements (F13-A1). One row for each entry that is not
 * deleted, oldest first. Columns: date, type, description, category (the top-level category),
 * sub-category (empty for an expense filed under a top-level category, D37), original amount with
 * its currency, base amount, payers, note, then one column for each member with the net effect in
 * base currency (+ is owed to the member, - means the member owes), and last "Refund of": the date
 * and description of the expense a linked refund gives money back for (D39), so the columns before
 * it keep their places. The last row holds the balances, so the file ties out with the app.
 * Amounts come from minor units with no float.
 */
export function buildExpensesCsv(state: ProjectionState): CsvResult {
  const baseCurrency = state.group?.data.base_currency ?? '';
  const entries = ledgerEntries(state);
  const balances = computeBalances(state);

  const involved = new Set<string>();
  for (const entry of entries) for (const id of entry.net.keys()) involved.add(id);
  for (const [id, amount] of balances) if (amount !== 0) involved.add(id);
  const members = columnMembers(state, involved);

  const header: CsvCell[] = [
    t.common.date,
    s.columns.type,
    t.common.description,
    t.common.category,
    s.columns.subcategory,
    s.columns.original,
    s.columns.base(baseCurrency),
    t.common.paidBy,
    t.common.note,
    ...members.map((m) => m.header),
    t.common.refundOf,
  ];
  const rows: CsvCell[][] = [header];
  for (const entry of entries) {
    rows.push([
      entry.date,
      entry.type,
      entry.description,
      entry.category,
      entry.subcategory,
      entry.original,
      csvNumber(plainDecimal(entry.base, baseCurrency)),
      entry.paidBy,
      entry.note,
      ...members.map((m) => csvNumber(plainDecimal(entry.net.get(m.id) ?? 0, baseCurrency))),
      entry.refundOf,
    ]);
  }
  rows.push([
    '',
    t.common.balance,
    s.totalBalance,
    '',
    '',
    '',
    '',
    '',
    '',
    ...members.map((m) => csvNumber(plainDecimal(balances.get(m.id) ?? 0, baseCurrency))),
    '',
  ]);
  return { text: buildCsv(rows), rowCount: entries.length };
}

/**
 * CSV of the balances (F13). One row for each member: name, balance in base currency, the
 * currency, and a status word. An archived member with no balance is left out.
 */
export function buildBalancesCsv(state: ProjectionState): CsvResult {
  const baseCurrency = state.group?.data.base_currency ?? '';
  const balances = computeBalances(state);
  const involved = new Set<string>();
  for (const [id, amount] of balances) if (amount !== 0) involved.add(id);
  const members = columnMembers(state, involved);

  const rows: CsvCell[][] = [
    [t.common.member, s.balances.balance(baseCurrency), t.common.currency, t.common.status],
  ];
  for (const m of members) {
    const amount = balances.get(m.id) ?? 0;
    rows.push([
      m.header,
      csvNumber(plainDecimal(amount, baseCurrency)),
      baseCurrency,
      amount > 0 ? s.balances.owed : amount < 0 ? s.balances.owes : t.common.settled,
    ]);
  }
  return { text: buildCsv(rows), rowCount: members.length };
}

/**
 * CSV of the monthly budgets (F15-A4). One row for each budget, the group budget first, then the
 * categories by name. `today` picks the month for the spent and left columns: the month that
 * holds it. Left is below 0 when the month is over budget. Amounts come from minor units.
 */
export function buildBudgetsCsv(state: ProjectionState, today: string): CsvResult {
  const baseCurrency = state.group?.data.base_currency ?? '';
  const { month, rows: budgets } = budgetRows(state, monthRange(today.slice(0, 7)));
  const b = s.budgets;
  const rows: CsvCell[][] = [
    [
      t.common.budgetFor,
      b.amount(baseCurrency),
      b.month,
      b.spent(baseCurrency),
      b.left(baseCurrency),
      t.common.status,
    ],
  ];
  for (const row of budgets) {
    rows.push([
      row.name,
      csvNumber(plainDecimal(row.amount, baseCurrency)),
      month ?? '',
      csvNumber(plainDecimal(row.spent ?? 0, baseCurrency)),
      csvNumber(plainDecimal(row.remaining ?? row.amount, baseCurrency)),
      row.over ? b.over : b.within,
    ]);
  }
  return { text: buildCsv(rows), rowCount: budgets.length };
}
