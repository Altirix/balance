import { at } from '../lookup';
import { allocate } from '../money/allocate';

/**
 * Paid and owed amounts of a row by member column: `paid[i] - owed[i] == nets[i]` and
 * `sum(paid) == sum(owed) == amount`, every non-zero value with the sign of `amount` (D31).
 * `adjusted`: the cost could not hold the nets, so the amount is the sum of the positive nets.
 */
export interface RebuiltLines {
  readonly kind: 'lines';
  readonly amount: number;
  readonly paid: readonly number[];
  readonly owed: readonly number[];
  readonly adjusted: boolean;
}

/** Tie-break keys for `allocate`: column order (G5 on a fixed key). */
const columnKey = (index: number) => `c${String(index).padStart(6, '0')}`;

/**
 * Rebuilds who paid and who owes from one Splitwise row (04 Algorithms section 10.3). Splitwise
 * exports only each member's net for the row, so the rule picks the simplest lines that give
 * every net exactly:
 *
 * 1. Let `s` be the sign of the cost (1 when the cost is 0 or more, -1 for a refund) and
 *    `m[i] = s * net[i]`. P is the set of columns with `m[i] > 0`, and `S = sum(m[i] for P)`.
 * 2. `S == 0`: no balance changes. The row is skipped (`ZERO_NET`, or `ZERO_COST` if the cost is 0).
 * 3. `|cost| >= S`: the members in P paid. The extra `E = |cost| - S` is what P members owe
 *    themselves; it is allocated over P in proportion to `m[i]` (largest remainder, ties by
 *    column). `paid[i] = m[i] + e[i]`, `owed[i] = e[i]` for P, `owed[j] = -m[j]` for the others.
 *    One payer gets `paid = cost`, `owed = cost - net`.
 * 4. `|cost| < S` (the row does not add up): the amount becomes S, `paid[i] = m[i]` for P,
 *    `owed[j] = -m[j]` for the others. `adjusted` is true, and the plan warns.
 * 5. Every value is multiplied by `s`.
 * The nets must sum to 0 (the parser checks this).
 */
export function rebuildExpense(
  cost: number,
  nets: readonly number[],
): RebuiltLines | { readonly kind: 'none'; readonly reason: 'ZERO_NET' | 'ZERO_COST' } {
  const sign = cost < 0 ? -1 : 1;
  const m = nets.map((n) => sign * n);
  const positive: number[] = [];
  let sum = 0;
  m.forEach((v, i) => {
    if (v > 0) {
      positive.push(i);
      sum += v;
    }
  });
  if (sum === 0) return { kind: 'none', reason: cost === 0 ? 'ZERO_COST' : 'ZERO_NET' };

  const magnitude = Math.abs(cost);
  const adjusted = magnitude < sum;
  const amount = adjusted ? sum : magnitude;
  const extra = new Array<number>(m.length).fill(0);
  if (!adjusted && amount > sum) {
    const parts = allocate(
      amount - sum,
      positive.map(columnKey),
      positive.map((i) => at(m, i)),
    );
    positive.forEach((col, k) => {
      extra[col] = at(parts, k);
    });
  }
  const paid = m.map((v, i) => (v > 0 ? v + at(extra, i) : 0));
  const owed = m.map((v, i) => (v > 0 ? at(extra, i) : -v));
  const flip = (v: number): number => (v === 0 ? 0 : sign * v);
  return {
    kind: 'lines',
    amount: sign * amount,
    paid: paid.map(flip),
    owed: owed.map(flip),
    adjusted,
  };
}

/**
 * A payment row is a transfer from the one positive net to the one negative net of the same size:
 * Splitwise writes "A paid B" as A `+x`, B `-x`, as a settlement A to B changes them (04 section
 * 5.2). Any other payment row gives null and is imported as an expense.
 */
export function rebuildTransfer(nets: readonly number[]): {
  readonly kind: 'transfer';
  readonly from: number;
  readonly to: number;
  readonly amount: number;
} | null {
  let from = -1;
  let to = -1;
  for (let i = 0; i < nets.length; i++) {
    const v = at(nets, i);
    if (v > 0) {
      if (from !== -1) return null;
      from = i;
    } else if (v < 0) {
      if (to !== -1) return null;
      to = i;
    }
  }
  if (from === -1 || to === -1) return null;
  const amount = at(nets, from);
  if (amount !== -at(nets, to)) return null;
  return { kind: 'transfer', from, to, amount };
}
