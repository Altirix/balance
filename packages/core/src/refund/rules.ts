import type { InvariantViolation } from '../projection/errors';
import type { ExpenseRecord, ProjectionState } from '../projection/state';

/**
 * Refunds that give money back for `originalId` and are not deleted, in log order. `next` stands
 * in for its own record: the record an event is about to store, also when it is not in the
 * index yet (a create).
 */
export function liveRefunds(
  state: ProjectionState,
  originalId: string,
  next?: ExpenseRecord,
): ExpenseRecord[] {
  const ids = state.refunds[originalId] ?? [];
  const records = ids.map((id) =>
    next !== undefined && id === next.id ? next : state.expenses[id],
  );
  if (next !== undefined && !ids.includes(next.id)) records.push(next);
  return records.filter((r): r is ExpenseRecord => r !== undefined && !r.deleted);
}

/** What one member's shares in `refunds` give back, in positive minor units. */
export function refundedByMember(
  refunds: readonly ExpenseRecord[],
  lines: 'shares' | 'payers',
): Map<string, number> {
  const out = new Map<string, number>();
  for (const refund of refunds) {
    for (const line of refund.data[lines]) {
      out.set(line.member_id, (out.get(line.member_id) ?? 0) - line.amount);
    }
  }
  return out;
}

/**
 * The amount rules of I29 for an original and its live refunds: same currency, the refunds sum
 * to at most its amount, and no member gets back more of their share than the share.
 */
function capViolations(
  original: ExpenseRecord,
  refunds: readonly ExpenseRecord[],
): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  const { data } = original;
  if (refunds.some((r) => r.data.currency !== data.currency)) {
    out.push({ invariant: 'I29', message: `a refund of ${original.id} is in another currency` });
    return out;
  }
  const total = refunds.reduce((acc, r) => acc - r.data.amount, 0);
  if (total > data.amount) {
    out.push({
      invariant: 'I29',
      message: `refunds of ${original.id} sum to ${total}, more than ${data.amount}`,
    });
  }
  const shares = new Map<string, number>(data.shares.map((s) => [s.member_id, s.amount]));
  for (const [member, back] of refundedByMember(refunds, 'shares')) {
    if (back > (shares.get(member) ?? 0)) {
      out.push({
        invariant: 'I29',
        message: `refunds of ${original.id} give ${member} back ${back}, more than the share`,
      });
    }
  }
  return out;
}

/** I29 for a refund record: a live refund names a live original that is not a refund itself. */
function refundViolations(
  state: ProjectionState,
  next: ExpenseRecord,
  link: string,
): InvariantViolation[] {
  if (next.deleted) return [];
  const original = link === next.id ? undefined : state.expenses[link];
  if (original === undefined) {
    return [{ invariant: 'I29', message: `refund ${next.id} names no expense ${link}` }];
  }
  if (original.deleted) {
    return [{ invariant: 'I29', message: `refund ${next.id} names deleted expense ${link}` }];
  }
  if (original.data.refund_of !== undefined || original.data.amount <= 0) {
    return [{ invariant: 'I29', message: `refund ${next.id} names refund ${link}` }];
  }
  return capViolations(original, liveRefunds(state, link, next));
}

/**
 * Checks I29 for one expense record that an event is about to store, replacing `prev` (undefined
 * for a create):
 * - the link (`refund_of`) is set at create and never changes;
 * - a live refund names an existing, live expense of the group that is not a refund itself
 *   (amount above 0, no link), in the same currency, and the caps hold;
 * - an expense with live refunds stays live and above 0 (delete its refunds first) and keeps the
 *   caps with its new amount and shares.
 * A `batch.rolled_back` does not come through here: it may delete an imported expense that has
 * refunds, and those refunds then stay (03 Data model, I29).
 */
export function refundLinkViolations(
  state: ProjectionState,
  next: ExpenseRecord,
  prev: ExpenseRecord | undefined,
): InvariantViolation[] {
  const link = next.data.refund_of;
  if (prev !== undefined && prev.data.refund_of !== link) {
    return [{ invariant: 'I29', message: `the refund link of ${next.id} cannot change` }];
  }
  if (link !== undefined) return refundViolations(state, next, link);
  const refunds = liveRefunds(state, next.id);
  if (refunds.length === 0) return [];
  if (next.deleted) {
    return [{ invariant: 'I29', message: `expense ${next.id} has refunds; delete them first` }];
  }
  if (next.data.amount <= 0) {
    return [{ invariant: 'I29', message: `expense ${next.id} has refunds and must stay above 0` }];
  }
  return capViolations(next, refunds);
}

/**
 * I29 on a whole state: the index holds only refunds that name the original, and an expense
 * with live refunds is not a refund, is above 0, and keeps the caps. Whether the original is live
 * is a rule of the events (`refundLinkViolations`), since an import rollback may delete it.
 */
export function stateRefundViolations(state: ProjectionState): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const [originalId, ids] of Object.entries(state.refunds)) {
    if (ids.some((id) => state.expenses[id]?.data.refund_of !== originalId)) {
      out.push({ invariant: 'I29', message: `the refund index of ${originalId} is wrong` });
      continue;
    }
    const refunds = liveRefunds(state, originalId);
    if (refunds.length === 0) continue;
    const original = state.expenses[originalId];
    if (
      original === undefined ||
      original.data.refund_of !== undefined ||
      original.data.amount <= 0
    ) {
      out.push({ invariant: 'I29', message: `live refunds of ${originalId} name no expense` });
      continue;
    }
    out.push(...capViolations(original, refunds));
  }
  return out;
}
