import type { ScanDraft } from '@balance/schema';
import { alignLines, differingTotals } from './align';
import { checkScanDraft } from './checks';
import type { CompareResult, CompareSuggestion } from './types';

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
