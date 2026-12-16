import type { PaymentHandle } from '@balance/schema';
import type { ProjectionState } from './projection/state';
import { categoryParentId } from './summary';

type Source = Pick<ProjectionState, 'expenses' | 'categories'>;

/**
 * Which of a payee's accounts to suggest to a payer: the one whose "Use for" category holds the
 * most of the payer's shares in expenses the payee paid for. A sub-category counts towards its
 * parent. Null when no account names a category, or none of those categories has a share.
 */
export function suggestHandle(
  state: Source,
  handles: readonly PaymentHandle[],
  payerId: string,
  payeeId: string,
): PaymentHandle | null {
  const wanted = new Set<string>(
    handles.flatMap((h) => (h.use_for === undefined ? [] : [h.use_for])),
  );
  if (wanted.size === 0) return null;
  const owed = new Map<string, number>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const { data } = expense;
    if (!data.payers.some((p) => p.member_id === payeeId)) continue;
    const share = data.shares.find((s) => s.member_id === payerId)?.base_amount ?? 0;
    if (share <= 0) continue;
    for (const id of [data.category_id, categoryParentId(state, data.category_id)]) {
      if (id !== null && wanted.has(id)) owed.set(id, (owed.get(id) ?? 0) + share);
    }
  }
  let best: PaymentHandle | null = null;
  let most = 0;
  for (const h of handles) {
    const amount = h.use_for === undefined ? 0 : (owed.get(h.use_for) ?? 0);
    if (amount > most) {
      best = h;
      most = amount;
    }
  }
  return best;
}
