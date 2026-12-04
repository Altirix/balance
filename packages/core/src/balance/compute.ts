import type { ProjectionState } from '../projection/state';
import { BalanceError } from './errors';
import type { Balances } from './types';
import { toBalances } from './validate';

/** The parts of the projection that balances read. */
export type BalanceSource = Pick<ProjectionState, 'members' | 'expenses' | 'settlements'>;

function addTo(totals: Map<string, bigint>, id: string, delta: number): void {
  totals.set(id, (totals.get(id) ?? 0n) + BigInt(delta));
}

/**
 * Balance of every member from the current projection (section 5.1), in base minor units.
 * Counts non-deleted expenses (payer base amounts minus share base amounts, refunds included)
 * and non-deleted settlements (`from` goes up, `to` goes down; partial and over-payments as is).
 * Every member appears, archived or inactive ones too; the map is in member ID order.
 * Throws `BALANCE_INVARIANT` when the balances do not sum to exactly 0.
 */
export function computeBalances(state: BalanceSource): Balances {
  const totals = new Map<string, bigint>();
  for (const id of Object.keys(state.members)) totals.set(id, 0n);

  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    for (const payer of expense.data.payers) addTo(totals, payer.member_id, payer.base_amount);
    for (const share of expense.data.shares) addTo(totals, share.member_id, -share.base_amount);
  }

  for (const settlement of Object.values(state.settlements)) {
    if (settlement.deleted) continue;
    const { from_member_id: from, to_member_id: to, base_amount: amount } = settlement.data;
    addTo(totals, from, amount);
    addTo(totals, to, -amount);
  }

  let sum = 0n;
  for (const value of totals.values()) sum += value;
  if (sum !== 0n) {
    throw new BalanceError('BALANCE_INVARIANT', `balances sum to ${sum}, not 0`);
  }
  return toBalances(totals);
}
