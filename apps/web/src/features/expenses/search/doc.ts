import { currencyExponent, type ProjectionState } from '@balance/core';
import { t } from '../../../i18n';
import { memberName } from '../members';
import type { ExpenseRow } from '../view';
import type { DocAmount, SearchDoc } from './match';
import { foldText } from './parse';

function exponentOf(code: string): number {
  try {
    return currencyExponent(code);
  } catch {
    return 2;
  }
}

/** The marks the row shows, as words. */
function markWords(row: ExpenseRow): string[] {
  const marks: [boolean, string][] = [
    [row.refund, t.expenses.common.refundBadge],
    [row.recurringBillId !== null, t.recurring.mark],
    [row.openReceipt, t.receipt.openBadge],
    [row.refunded === 'full', t.refunds.tagFull],
    [row.refunded === 'partial', t.refunds.tagPartial],
  ];
  return marks.filter(([on]) => on).map(([, word]) => word);
}

/** The row's total, and its base currency total when that differs. */
function totalsOf(row: ExpenseRow, exponent: number): DocAmount[] {
  const totals: DocAmount[] = [{ minor: Math.abs(row.amount), exponent }];
  if (row.currency !== row.baseCurrency) {
    totals.push({ minor: Math.abs(row.baseAmount), exponent: exponentOf(row.baseCurrency) });
  }
  return totals;
}

type ExpenseData = NonNullable<ProjectionState['expenses'][string]>['data'];

/** Adds the note, receipt lines, and split members of the record to the search data. */
function addRecord(
  state: ProjectionState,
  data: ExpenseData,
  exponent: number,
  out: { words: string[]; names: Set<string>; amounts: DocAmount[] },
): void {
  if (data.note !== null) out.words.push(data.note);
  for (const item of data.items) {
    out.words.push(item.label);
    if (item.amount !== 0) out.amounts.push({ minor: Math.abs(item.amount), exponent });
  }
  for (const line of [...data.payers, ...data.shares]) {
    if (line.amount === 0) continue;
    out.names.add(memberName(state, line.member_id));
    out.amounts.push({ minor: Math.abs(line.amount), exponent });
  }
}

/**
 * The words and amounts the search looks at for one row of the expense list: what the row shows
 * (name, category with its parent, payers, currency, marks), and the note, the receipt lines, and
 * the members in the split. A deleted or missing record gives what the row alone holds.
 */
export function searchDocOf(state: ProjectionState, row: ExpenseRow): SearchDoc {
  const data = state.expenses[row.id]?.data;
  const names = new Set(row.payerNames);
  const words: string[] = [row.title, row.category.label, row.currency, ...markWords(row)];
  const exponent = exponentOf(row.currency);
  const totals = totalsOf(row, exponent);
  const amounts: DocAmount[] = [...totals];
  if (data !== undefined) addRecord(state, data, exponent, { words, names, amounts });
  words.push(...names);
  return { text: foldText(words.join('\n')), date: row.date, totals, amounts };
}

/** Search data for every row, by expense ID. */
export function searchDocs(
  state: ProjectionState,
  rows: readonly ExpenseRow[],
): Map<string, SearchDoc> {
  return new Map(rows.map((r) => [r.id, searchDocOf(state, r)]));
}
