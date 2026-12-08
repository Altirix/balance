import { ExpenseCreatedPayload, type ExpenseId } from '@balance/schema';
import { convertExpenseLines } from '../fx/lines';
import { allocate } from '../money/allocate';
import type { ProjectionState } from '../projection/state';
import { liveRefunds, refundedByMember } from './rules';
import { refundStatus } from './status';

/** Why a refund cannot be planned. */
export type RefundPlanErrorCode =
  /** The expense is missing, deleted, a refund itself, or has nothing left to refund. */
  | 'NOT_REFUNDABLE'
  /** The amount is not above 0, or more than what is left to refund. */
  | 'AMOUNT_INVALID'
  /** The receivers do not sum to the amount, or one of them is not above 0. */
  | 'RECEIVERS_INVALID';

/** Error thrown by `planRefund`. Read `code` for a stable reason. */
export class RefundPlanError extends Error {
  readonly code: RefundPlanErrorCode;

  constructor(code: RefundPlanErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'RefundPlanError';
    this.code = code;
  }
}

/** What the person chose in the refund step. */
export interface RefundRequest {
  /** Amount given back, positive minor units of the original's currency. */
  readonly amount: number;
  /** Refund date, `YYYY-MM-DD` in the group time zone. */
  readonly date: string;
  readonly note: string | null;
  /**
   * Who got the money back, positive minor units summing to `amount`. Absent: the payers of the
   * original, in proportion to what each still has to get back.
   */
  readonly receivers?: readonly { readonly member_id: string; readonly amount: number }[];
}

/**
 * Parts of `-amount` over `lines` in proportion to `weights` (`allocate`, largest remainder,
 * D10), with the refund sign. Lines whose part is 0 are left out. When every weight is 0, the
 * fallback weights are used.
 */
function negativeParts(
  amount: number,
  ids: readonly string[],
  weights: readonly number[],
  fallback: readonly number[],
): { member_id: string; amount: number }[] {
  const use = weights.some((w) => w > 0) ? weights : fallback;
  const parts = allocate(-amount, ids, use);
  return ids
    .map((member_id, i) => ({ member_id, amount: parts[i] as number }))
    .filter((line) => line.amount !== 0);
}

/**
 * The `expense.created` payload of a refund of `originalId` (I29, D39, 04 Algorithms 2.7). The
 * original is never changed. The refund is in the original's currency, category, and title,
 * with `refund_of` set and an exact split.
 * - Shares: `allocate(-amount)` with each member's weight the part of their share not refunded
 *   yet. The first refund is the original's shares scaled by amount / original amount; a refund
 *   of all that is left gives back exactly the rest, so a full refund brings balances back.
 * - Payers: the request's receivers, or the original's payers weighted the same way by what
 *   each still has to get back (the original's paid amounts when that is 0 for all).
 * - Rate: the original's rate. In another currency than the group's it is stored as an own rate
 *   (`manual`), so a later rate update never changes it; base amounts follow from it (4.3).
 * Throws `RefundPlanError`.
 */
export function planRefund(
  state: ProjectionState,
  originalId: string,
  request: RefundRequest,
): ExpenseCreatedPayload {
  const status = refundStatus(state, originalId);
  const original = state.expenses[originalId];
  if (status === null || original === undefined || status.remaining === 0) {
    throw new RefundPlanError('NOT_REFUNDABLE', `expense ${originalId} cannot be refunded`);
  }
  const { amount } = request;
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > status.remaining) {
    throw new RefundPlanError('AMOUNT_INVALID', `amount ${amount} is not 1 to ${status.remaining}`);
  }
  const { data } = original;
  const refunds = liveRefunds(state, originalId);

  const backShares = refundedByMember(refunds, 'shares');
  const shareIds = data.shares.map((s) => s.member_id);
  const shareLeft = data.shares.map((s) => s.amount - (backShares.get(s.member_id) ?? 0));
  const shares = negativeParts(amount, shareIds, shareLeft, shareLeft);

  let payers: { member_id: string; amount: number }[];
  if (request.receivers === undefined) {
    const backPaid = refundedByMember(refunds, 'payers');
    const payerIds = data.payers.map((p) => p.member_id);
    const paid = data.payers.map((p) => p.amount);
    const paidLeft = data.payers.map((p) =>
      Math.max(0, p.amount - (backPaid.get(p.member_id) ?? 0)),
    );
    payers = negativeParts(amount, payerIds, paidLeft, paid);
  } else {
    const receivers = request.receivers.filter((r) => r.amount !== 0);
    const total = receivers.reduce((acc, r) => acc + r.amount, 0);
    if (receivers.length === 0 || receivers.some((r) => r.amount < 0) || total !== amount) {
      throw new RefundPlanError('RECEIVERS_INVALID', `receivers sum to ${total}, not ${amount}`);
    }
    payers = receivers.map((r) => ({ member_id: r.member_id, amount: -r.amount }));
  }

  const baseCurrency = state.group?.data.base_currency ?? data.currency;
  const foreign = data.currency !== baseCurrency;
  const converted = convertExpenseLines({
    amount: -amount,
    currency: data.currency,
    baseCurrency,
    rate: data.rate,
    payers,
    shares,
  });
  return ExpenseCreatedPayload.parse({
    title: data.title,
    expense_date: request.date,
    category_id: data.category_id,
    amount: -amount,
    currency: data.currency,
    rate: data.rate,
    rate_source: foreign ? 'manual' : data.rate_source,
    base_amount: converted.base_amount,
    payers: converted.payers,
    split: { method: 'exact', inputs: { participants: shares } },
    shares: converted.shares,
    items: [],
    preset_id: null,
    recurring_bill_id: null,
    occurrence_date: null,
    note: request.note,
    refund_of: originalId as ExpenseId,
  });
}
