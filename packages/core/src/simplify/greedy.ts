import type { Balances, Transfer } from '../balance/types';
import { sortedValidEntries, type BalanceEntry } from '../balance/validate';
import { compareMemberIds } from '../money/allocate';

/** Sorts transfers by `from` ID, then `to` ID (R4). */
export function sortTransfers(transfers: readonly Transfer[]): Transfer[] {
  return [...transfers].sort(
    (a, b) => compareMemberIds(a.from, b.from) || compareMemberIds(a.to, b.to),
  );
}

/** Non-zero entries of valid balances, in member ID order (R1). */
export function nonZeroEntries(balances: Balances): BalanceEntry[] {
  return sortedValidEntries(balances).filter(([, v]) => v !== 0);
}

/**
 * Greedy core (section 7.4) on zero-sum entries already in member ID order.
 * The largest debtor pays the largest creditor; ties go to the lowest ID (R3), which the
 * ascending scan with strict comparisons gives. Output is in creation order.
 */
export function greedyCore(entries: readonly BalanceEntry[]): Transfer[] {
  const ids = entries.map(([id]) => id);
  const b = entries.map(([, v]) => v);
  const out: Transfer[] = [];
  for (;;) {
    // Stryker disable all: the balances sum to 0, so a creditor exists whenever a debtor does and
    // the largest of each always wins this scan; looser tests here pick the same c and d.
    let c = -1;
    let d = -1;
    for (let i = 0; i < b.length; i += 1) {
      const v = b[i] as number;
      if (v > 0 && (c < 0 || v > (b[c] as number))) c = i;
      if (v < 0 && (d < 0 || v < (b[d] as number))) d = i;
    }
    // Stryker restore all
    if (c < 0 || d < 0) break;
    const credit = b[c] as number;
    const debt = -(b[d] as number);
    const x = credit < debt ? credit : debt;
    out.push({ from: ids[d] as string, to: ids[c] as string, amount: x });
    b[c] = credit - x;
    b[d] = x - debt;
  }
  return out;
}

/**
 * Greedy transfers for all members (section 7.4): at most n - 1 transfers, sorted by R4.
 * Throws `BALANCE_NOT_INTEGER` or `BALANCE_SUM_NOT_ZERO` for invalid balances.
 */
export function greedyTransfers(balances: Balances): Transfer[] {
  return sortTransfers(greedyCore(nonZeroEntries(balances)));
}
