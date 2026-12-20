import { at } from '../../lookup';
import { allocate } from '../../money/allocate';
import type { SettleUpRow } from './parse';

type MemberAmount = { readonly member: number; readonly amount: number };

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/**
 * Lines of a row by member index, before the income sign rule (04 Algorithms section 11.3).
 * `total` is the sum paid. The owed amounts are `allocate(total, participants, weights)` with
 * the split amounts by size as weights (1 each when empty; allocate ties go to the earlier name,
 * G5), so split amounts that sum to the total come back unchanged; else `adjusted` is true.
 */
export function settleUpRowLines(row: SettleUpRow): {
  readonly total: number;
  readonly paid: readonly MemberAmount[];
  readonly owed: readonly MemberAmount[];
  readonly adjusted: boolean;
} {
  const total = sum(row.paid);
  const paid = row.payers.map((member, i) => ({ member, amount: at(row.paid, i) }));
  const split = row.splitAmounts;
  const weights = split === null ? row.participants.map(() => 1) : split.map((v) => Math.abs(v));
  const adjusted = split !== null && sum(split) !== total;
  if (total === 0) {
    return {
      total,
      paid,
      owed: row.participants.map((member) => ({ member, amount: 0 })),
      adjusted,
    };
  }
  const keys = row.participants.map((_, i) => `k${String(i).padStart(6, '0')}`);
  const parts = allocate(total, keys, weights);
  const owed = row.participants.map((member, i) => ({ member, amount: at(parts, i) }));
  return { total, paid, owed, adjusted };
}

/**
 * Net of each member for one row, straight from the file with no planner code (04 Algorithms
 * section 11.6): `paid - owed`, owed by a plain largest remainder split (ties to the earlier
 * name), negated for income with a positive total. The balance check compares the plan to this.
 */
export function settleUpRowNets(row: SettleUpRow, memberCount: number): bigint[] {
  const nets = new Array<bigint>(memberCount).fill(0n);
  let total = 0n;
  row.paid.forEach((v) => {
    total += BigInt(v);
  });
  row.payers.forEach((m, i) => {
    nets[m] = at(nets, m) + BigInt(at(row.paid, i));
  });
  if (total !== 0n) {
    const weights = row.participants.map((_, i) =>
      row.splitAmounts === null ? 1n : BigInt(Math.abs(at(row.splitAmounts, i))),
    );
    const weightSum = weights.reduce((a, b) => a + b, 0n);
    const size = total < 0n ? -total : total;
    const floors = weights.map((w) => (size * w) / weightSum);
    const rests = weights.map((w, i) => ({ i, rest: (size * w) % weightSum }));
    let left = size - floors.reduce((a, b) => a + b, 0n);
    rests.sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
    for (const r of rests) {
      if (left === 0n) break;
      floors[r.i] = at(floors, r.i) + 1n;
      left -= 1n;
    }
    row.participants.forEach((m, i) => {
      const owed = total < 0n ? -at(floors, i) : at(floors, i);
      nets[m] = at(nets, m) - owed;
    });
  }
  if (row.type === 'income' && total > 0n) return nets.map((v) => -v);
  return nets;
}
