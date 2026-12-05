import { compareMemberIds } from '../money/allocate';
import type { BalanceSource } from '../balance/compute';

/** Balance of each member in one currency, in minor units of that currency, in member ID order. */
export type CurrencyBalances = ReadonlyMap<string, ReadonlyMap<string, number>>;

function addTo(totals: Map<string, Map<string, bigint>>, currency: string, id: string, v: number) {
  let byMember = totals.get(currency);
  if (byMember === undefined) {
    byMember = new Map();
    totals.set(currency, byMember);
  }
  byMember.set(id, (byMember.get(id) ?? 0n) + BigInt(v));
}

/**
 * Balance of each member per original currency, from the projection (04 Algorithms section 10.6).
 * Same rule as `computeBalances` (section 5.1) but on original amounts, not base amounts:
 * non-deleted expenses add payer amounts and subtract share amounts; non-deleted settlements add
 * the amount to `from` and subtract it from `to`. Only members with a line in a currency appear
 * in its map. Rates never enter, so the result matches a Splitwise total balance row exactly.
 */
export function balancesByCurrency(state: BalanceSource): CurrencyBalances {
  const totals = new Map<string, Map<string, bigint>>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const { currency, payers, shares } = expense.data;
    for (const p of payers) addTo(totals, currency, p.member_id, p.amount);
    for (const s of shares) addTo(totals, currency, s.member_id, -s.amount);
  }
  for (const settlement of Object.values(state.settlements)) {
    if (settlement.deleted) continue;
    const { currency, from_member_id: from, to_member_id: to, amount } = settlement.data;
    addTo(totals, currency, from, amount);
    addTo(totals, currency, to, -amount);
  }
  const out = new Map<string, ReadonlyMap<string, number>>();
  for (const code of [...totals.keys()].sort()) {
    const byMember = totals.get(code) as Map<string, bigint>;
    const ids = [...byMember.keys()].sort(compareMemberIds);
    out.set(code, new Map(ids.map((id) => [id, Number(byMember.get(id))])));
  }
  return out;
}
