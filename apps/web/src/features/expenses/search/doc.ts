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

/**
 * The words and amounts the search looks at for one row of the expense list: what the row shows
 * (name, category with its parent, payers, currency, marks), and the note, the receipt lines, and
 * the members in the split. A deleted or missing record gives what the row alone holds.
 */
export function searchDocOf(state: ProjectionState, row: ExpenseRow): SearchDoc {
  const data = state.expenses[row.id]?.data;
  const names = new Set(row.payerNames);
  const words: string[] = [row.title, row.category.label, row.currency];
  if (row.refund) words.push(t.expenses.common.refundBadge);
  if (row.recurringBillId !== null) words.push(t.recurring.mark);
  if (row.openReceipt) words.push(t.receipt.openBadge);
  if (row.refunded === 'full') words.push(t.refunds.tagFull);
  if (row.refunded === 'partial') words.push(t.refunds.tagPartial);

  const exponent = exponentOf(row.currency);
  const totals: DocAmount[] = [{ minor: Math.abs(row.amount), exponent }];
  if (row.currency !== row.baseCurrency) {
    totals.push({ minor: Math.abs(row.baseAmount), exponent: exponentOf(row.baseCurrency) });
  }
  const amounts: DocAmount[] = [...totals];
  if (data !== undefined) {
    if (data.note !== null) words.push(data.note);
    for (const item of data.items) {
      words.push(item.label);
      if (item.amount !== 0) amounts.push({ minor: Math.abs(item.amount), exponent });
    }
    for (const line of [...data.payers, ...data.shares]) {
      if (line.amount === 0) continue;
      names.add(memberName(state, line.member_id));
      amounts.push({ minor: Math.abs(line.amount), exponent });
    }
  }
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
