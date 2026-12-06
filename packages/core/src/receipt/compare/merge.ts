import { ScanDraft, type ScanDraftItem } from '@balance/schema';
import { receiptDraftFromScan } from '../draft';
import { ReceiptError } from '../errors';
import { compareScanDrafts } from './compare';
import type { CompareResult, CompareSide, MergeChoices, RowChoice } from './types';

/** Choices that take every row and the totals from one side. */
export function takeAll(side: CompareSide): MergeChoices {
  return { rows: {}, totals: side, fallback: side };
}

/**
 * Starting choices for a compare: the side that balances, else `current` (the draft the member
 * already has). A line that only the other side has is left out then.
 */
export function defaultChoices(result: CompareResult, current: CompareSide): MergeChoices {
  const side: CompareSide =
    result.suggestion === 'a' || result.suggestion === 'b' ? result.suggestion : current;
  return takeAll(side);
}

/** What a row becomes under a choice: the line of that side, or none. */
export function chosenItem(
  row: CompareResult['rows'][number],
  choice: RowChoice,
): ScanDraftItem | null {
  if (choice === 'drop') return null;
  return choice === 'a' ? row.a : row.b;
}

/** The choice of a row, with the fallback for a row that has none. */
export function choiceOf(choices: MergeChoices, id: string): RowChoice {
  return choices.rows[id] ?? choices.fallback;
}

/**
 * One draft from per-row choices. Lines come in receipt order. The totals block, the tax table,
 * and the printed counts come from `choices.totals`. The result is validated like any draft:
 * the scan schema, then the receipt draft rules of core. Throws `ReceiptError` when it is not
 * valid (for example no line is left).
 */
export function mergeScanDrafts(
  a: ScanDraft,
  b: ScanDraft,
  choices: MergeChoices,
  result: CompareResult = compareScanDrafts(a, b),
): ScanDraft {
  const items: ScanDraftItem[] = [];
  for (const row of result.rows) {
    const item = chosenItem(row, choiceOf(choices, row.id));
    if (item !== null) items.push(item);
  }
  const merged = { ...(choices.totals === 'a' ? a : b), items };
  const parsed = ScanDraft.safeParse(merged);
  if (!parsed.success) {
    throw new ReceiptError('RECEIPT_INVALID', parsed.error.issues[0]?.message ?? 'invalid draft');
  }
  receiptDraftFromScan(parsed.data, { newItemId: () => 'merge' });
  return parsed.data;
}
