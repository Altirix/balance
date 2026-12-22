import { ownEntry } from '../lookup';
import type { InvariantViolation } from '../projection/errors';
import type { ExpenseRecord, ProjectionState } from '../projection/state';
import { copyTally, countRefund, tallyRefunds, type RefundTally } from './tally';

/** Refunds that give money back for `originalId` and are not deleted, in log order. */
export function liveRefunds(state: ProjectionState, originalId: string): ExpenseRecord[] {
  return (ownEntry(state.refunds, originalId) ?? [])
    .map((id) => ownEntry(state.expenses, id))
    .filter((r): r is ExpenseRecord => r !== undefined && !r.deleted);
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
 * The amount rules of I29 for an original and the sums of its live refunds: same currency, the
 * refunds sum to at most its amount, and no member gets back more of their share than the share.
 */
export function capViolations(original: ExpenseRecord, tally: RefundTally): InvariantViolation[] {
  const { data, id } = original;
  const violation = (message: string) => ({ invariant: 'I29' as const, message });
  if ([...tally.currencies].some(([currency, n]) => n > 0 && currency !== data.currency)) {
    return [violation(`a refund of ${id} is in another currency`)];
  }
  const out: InvariantViolation[] = [];
  if (tally.total > data.amount) {
    out.push(violation(`refunds of ${id} sum to ${tally.total}, more than ${data.amount}`));
  }
  const shares = new Map<string, number>(data.shares.map((s) => [s.member_id, s.amount]));
  for (const [member, back] of tally.back) {
    if (back > (shares.get(member) ?? 0)) {
      out.push(violation(`refunds of ${id} give ${member} back ${back}, more than the share`));
    }
  }
  return out;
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
 *
 * `tallyOf` gives the sums of the live refunds of an original in `state`; the fold passes the
 * tallies it keeps, so a check costs O(members), not O(refunds) (Fable review S2).
 */
export function refundLinkViolations(
  state: ProjectionState,
  next: ExpenseRecord,
  prev: ExpenseRecord | undefined,
  tallyOf: (originalId: string) => RefundTally = (id) => tallyRefunds(liveRefunds(state, id)),
): InvariantViolation[] {
  const link = next.data.refund_of;
  if (prev !== undefined && prev.data.refund_of !== link) {
    return [{ invariant: 'I29', message: `the refund link of ${next.id} cannot change` }];
  }
  if (link !== undefined) return refundViolations(state, next, link, tallyOf);
  const tally = tallyOf(next.id);
  if (tally.count === 0) return [];
  if (next.deleted) {
    return [{ invariant: 'I29', message: `expense ${next.id} has refunds; delete them first` }];
  }
  if (next.data.amount <= 0) {
    return [{ invariant: 'I29', message: `expense ${next.id} has refunds and must stay above 0` }];
  }
  return capViolations(next, tally);
}

/** `refundLinkViolations` for a refund record `next` that names `link`. */
function refundViolations(
  state: ProjectionState,
  next: ExpenseRecord,
  link: string,
  tallyOf: (originalId: string) => RefundTally,
): InvariantViolation[] {
  if (next.deleted) return [];
  const original = link === next.id ? undefined : ownEntry(state.expenses, link);
  if (original === undefined) {
    return [{ invariant: 'I29', message: `refund ${next.id} names no expense ${link}` }];
  }
  if (original.deleted) {
    return [{ invariant: 'I29', message: `refund ${next.id} names deleted expense ${link}` }];
  }
  if (original.data.refund_of !== undefined || original.data.amount <= 0) {
    return [{ invariant: 'I29', message: `refund ${next.id} names refund ${link}` }];
  }
  // The sums with `next` in place of the stored record of its ID.
  const tally = copyTally(tallyOf(link));
  const stored = ownEntry(state.expenses, next.id);
  if (stored !== undefined && stored.data.refund_of === link && !stored.deleted) {
    countRefund(tally, stored, -1);
  }
  countRefund(tally, next, 1);
  return capViolations(original, tally);
}
