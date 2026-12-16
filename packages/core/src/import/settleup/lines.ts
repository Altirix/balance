import { allocate } from '../../money/allocate';
import type { SettleUpRow } from './parse';

/** Who paid and who owes in one row, by member index, before the sign rule for income. */
export interface SettleUpRowLines {
  /** Sum of the payer amounts, signed as in the file. */
  readonly total: number;
  /** Member index and amount of each payer, in file order. */
  readonly paid: readonly { readonly member: number; readonly amount: number }[];
  /** Member index and owed amount of each participant, in file order. Sums to `total`. */
  readonly owed: readonly { readonly member: number; readonly amount: number }[];
  /** True when the split amounts in the file did not sum to `total` and were rescaled. */
  readonly adjusted: boolean;
}

/** Allocation keys that sort in list order, so allocate ties go to the earlier name (G5). */
function keys(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `k${String(i).padStart(6, '0')}`);
}

/**
 * Lines of a row (04 Algorithms section 11.3). The payer amounts are the money that was paid, so
 * their sum is the total. The owed amounts are `allocate(total, participants, weights)`, where the
 * weights are the split amounts by size, or 1 each when the cell is empty. When the split amounts
 * already sum to the total, `allocate` gives them back unchanged; otherwise they are rescaled to
 * the total and `adjusted` is true.
 */
export function settleUpRowLines(row: SettleUpRow): SettleUpRowLines {
  let total = 0;
  for (const p of row.paid) total += p;
  const paid = row.payers.map((member, i) => ({ member, amount: row.paid[i] as number }));
  const split = row.splitAmounts;
  const weights = split === null ? row.participants.map(() => 1) : split.map((v) => Math.abs(v));
  let splitSum = 0;
  for (const v of split ?? []) splitSum += v;
  const adjusted = split !== null && splitSum !== total;
  if (total === 0) {
    return {
      total,
      paid,
      owed: row.participants.map((member) => ({ member, amount: 0 })),
      adjusted,
    };
  }
  const parts = allocate(total, keys(row.participants.length), weights);
  const owed = row.participants.map((member, i) => ({ member, amount: parts[i] as number }));
  return { total, paid, owed, adjusted };
}

/**
 * Net of each member for one row, computed straight from the file values with no planner code
 * (04 Algorithms section 11.6): `paid - owed`, with the owed amounts from a plain largest
 * remainder split (ties to the earlier name), times -1 for an income row with a positive total.
 * The planner must reproduce these nets exactly; the balance check compares the two.
 */
export function settleUpRowNets(row: SettleUpRow, memberCount: number): bigint[] {
  const nets = new Array<bigint>(memberCount).fill(0n);
  let total = 0n;
  row.paid.forEach((v) => {
    total += BigInt(v);
  });
  row.payers.forEach((m, i) => {
    nets[m] = (nets[m] as bigint) + BigInt(row.paid[i] as number);
  });
  if (total !== 0n) {
    const weights = row.participants.map((_, i) =>
      row.splitAmounts === null ? 1n : BigInt(Math.abs(row.splitAmounts[i] as number)),
    );
    const weightSum = weights.reduce((a, b) => a + b, 0n);
    const size = total < 0n ? -total : total;
    const floors = weights.map((w) => (size * w) / weightSum);
    const rests = weights.map((w, i) => ({ i, rest: (size * w) % weightSum }));
    let left = size - floors.reduce((a, b) => a + b, 0n);
    rests.sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
    for (const r of rests) {
      if (left === 0n) break;
      floors[r.i] = (floors[r.i] as bigint) + 1n;
      left -= 1n;
    }
    row.participants.forEach((m, i) => {
      const owed = total < 0n ? -(floors[i] as bigint) : (floors[i] as bigint);
      nets[m] = (nets[m] as bigint) - owed;
    });
  }
  if (row.type === 'income' && total > 0n) return nets.map((v) => -v);
  return nets;
}
