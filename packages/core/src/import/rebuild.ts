import { allocate } from '../money/allocate';

/**
 * Paid and owed amounts of one Splitwise row, by member column, in minor units of the row
 * currency. For each column `paid[i] - owed[i] == nets[i]`, and `sum(paid) == sum(owed) == amount`.
 * Every non-zero value has the sign of `amount` (no mixed signs, D31).
 */
export interface RebuiltLines {
  readonly kind: 'lines';
  /** Expense amount. Equals the row cost unless `adjusted`. */
  readonly amount: number;
  readonly paid: readonly number[];
  readonly owed: readonly number[];
  /** True when the cost could not hold the nets, so the amount is the sum of the positive nets. */
  readonly adjusted: boolean;
}

/** A transfer between two member columns, for a clean payment row. `amount` is above 0. */
export interface RebuiltTransfer {
  readonly kind: 'transfer';
  /** Column whose net is positive: the member who paid. */
  readonly from: number;
  /** Column whose net is negative: the member who got the money. */
  readonly to: number;
  readonly amount: number;
}

/** A row that changes no balance. */
export interface RebuiltNothing {
  readonly kind: 'none';
  readonly reason: 'ZERO_NET' | 'ZERO_COST';
}

/** Result of `rebuildExpense`. */
export type RebuiltExpense = RebuiltLines | RebuiltNothing;

/** Tie-break keys for `allocate`: column order (G5 on a fixed key). */
function columnKey(index: number): string {
  return `c${String(index).padStart(6, '0')}`;
}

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
export function rebuildExpense(cost: number, nets: readonly number[]): RebuiltExpense {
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
      positive.map((i) => m[i] as number),
    );
    positive.forEach((col, k) => {
      extra[col] = parts[k] as number;
    });
  }
  const paid = m.map((v, i) => (v > 0 ? v + (extra[i] as number) : 0));
  const owed = m.map((v, i) => (v > 0 ? (extra[i] as number) : -v));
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
 * A payment row is a transfer when exactly one net is positive, exactly one is negative, and the
 * two are equal in size. Splitwise writes "A paid B" with A's net `+x` and B's net `-x`, and in
 * Balance a settlement from A to B changes A by `+x` and B by `-x` (04 section 5.2). Any other
 * payment row returns null and is imported as an expense.
 */
export function rebuildTransfer(nets: readonly number[]): RebuiltTransfer | null {
  let from = -1;
  let to = -1;
  for (let i = 0; i < nets.length; i++) {
    const v = nets[i] as number;
    if (v > 0) {
      if (from !== -1) return null;
      from = i;
    } else if (v < 0) {
      if (to !== -1) return null;
      to = i;
    }
  }
  if (from === -1 || to === -1) return null;
  const amount = nets[from] as number;
  if (amount !== -(nets[to] as number)) return null;
  return { kind: 'transfer', from, to, amount };
}
