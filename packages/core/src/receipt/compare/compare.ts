import { ScanDraft, type ScanDraftItem } from '@balance/schema';
import { checkReceiptTotal, receiptDraftFromScan } from '../draft';
import { ReceiptError } from '../errors';
import { scanTaxWarnings } from '../tax';
import { alignLines, differingTotals } from './align';
import type {
  CompareResult,
  CompareSide,
  CompareSuggestion,
  DraftChecks,
  MergeChoices,
  RowChoice,
} from './types';

/**
 * Compares two readings of one receipt. The lines are aligned in receipt order (order matters:
 * nothing is shuffled), the totals blocks are compared, and each draft is checked against its
 * own printed total, tax table and counts. `suggestion` says which draft balances.
 */
export function compareScanDrafts(a: ScanDraft, b: ScanDraft): CompareResult {
  const rows = alignLines(a.items, b.items);
  const fields = differingTotals(a, b);
  const checks = { a: checkScanDraft(a), b: checkScanDraft(b) };
  const suggestion: CompareSuggestion =
    checks.a.balanced && checks.b.balanced
      ? 'both'
      : checks.a.balanced
        ? 'a'
        : checks.b.balanced
          ? 'b'
          : 'neither';
  const count = (kind: string) => rows.filter((r) => r.kind === kind).length;
  return {
    rows,
    totals: { differs: fields.length > 0, fields },
    checks,
    suggestion,
    counts: {
      equal: count('equal'),
      different: count('different'),
      onlyA: count('only_a'),
      onlyB: count('only_b'),
    },
  };
}

/** The checks of one draft, with the functions the review uses: the receipt draft and the tax checks. */
export function checkScanDraft(draft: ScanDraft): DraftChecks {
  const linesTotal = draft.items.reduce((n, i) => n + i.line_minor - (i.coupon_minor ?? 0), 0);
  // `tax_code_unknown` is a hint about one line, not a check of the receipt numbers.
  const warnings = scanTaxWarnings(draft).filter((w) => w.code !== 'tax_code_unknown');
  let n = 0;
  try {
    const built = receiptDraftFromScan(draft, { newItemId: () => `compare-${(n += 1)}` });
    const check = checkReceiptTotal(built);
    const printed = check.kind === 'no_stated_total' ? null : check.stated;
    return {
      lineCount: draft.items.length,
      linesTotal,
      computedTotal: check.computed,
      printedTotal: printed,
      difference: printed === null ? null : printed - check.computed,
      total: check.kind === 'no_stated_total' ? 'no_total' : check.kind,
      warnings,
      balanced: check.kind === 'match' && warnings.length === 0,
    };
  } catch (error) {
    if (!(error instanceof ReceiptError)) throw error;
    return {
      lineCount: draft.items.length,
      linesTotal,
      computedTotal: null,
      printedTotal: draft.total_minor,
      difference: null,
      total: 'unreadable',
      warnings,
      balanced: false,
    };
  }
}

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
