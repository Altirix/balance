import { ReceiptError, buildReceiptExpense, receiptDraftFromScan } from '@balance/core';
import { CategoryId, MemberId, newId } from '@balance/schema';
import { getDb, type BalanceDb } from '../../db/schema';
import { t } from '../../i18n';
import { addPhoto } from '../attachments/local';
import { kickUploads } from '../attachments/queue';
import { saveLastCurrency } from '../currency/last';
import { addExpense } from '../expenses/actions';
import type { ReadyRate } from '../expenses/rate-draft';
import { clearReviewDraft } from './draft-store';
import { evaluateReview, type ReviewState } from './review';

/** Why a receipt was not saved. `invalid`: the review is not ready. `receipt`: core refused it. */
export class ScanSaveError extends Error {
  readonly reason: 'invalid' | 'rate' | 'receipt' | 'queue';

  constructor(reason: ScanSaveError['reason'], message: string) {
    super(message);
    this.name = 'ScanSaveError';
    this.reason = reason;
  }
}

/** What a save needs from the screen. */
export interface SaveReceiptInput {
  state: ReviewState;
  groupId: string;
  memberId: string;
  baseCurrency: string;
  groupMemberIds: readonly string[];
  /** The rate of a foreign receipt. Null for the group currency, or while no rate is ready. */
  rate: ReadyRate | null;
  /** The picked photo, when "Keep the photo with the expense" is on. Uploaded through the queue. */
  photo: Blob | null;
}

/**
 * Saves the reviewed receipt (05 User flows g). Core builds the draft (`receiptDraftFromScan`)
 * and the `expense.created` payload (`buildReceiptExpense`). The event goes to the outbox through
 * the same path as the expense form (`addExpense`). A line with no member gives an open receipt
 * (I21), so the expense is stored and the members tap their items on the assign screen. The scan
 * image is never uploaded here. Only when "Keep the photo" is on, the photo joins the existing
 * attachment queue after the expense is queued. Returns the ID of the new expense.
 */
export async function saveReceipt(
  input: SaveReceiptInput,
  db: BalanceDb = getDb(),
): Promise<string> {
  const { state } = input;
  const evaluation = evaluateReview(state, { groupMemberIds: input.groupMemberIds });
  if (!evaluation.ready || evaluation.input === null) {
    throw new ScanSaveError('invalid', 'The receipt is not ready to save');
  }
  const foreign = state.currency !== input.baseCurrency;
  if (foreign && input.rate === null) throw new ScanSaveError('rate', 'No rate for this receipt');

  const payersLines = evaluation.payers?.lines;
  const payers =
    evaluation.payers === null
      ? MemberId.parse(state.payerId)
      : (payersLines ?? []).map((p) => ({
          member_id: MemberId.parse(p.member_id),
          amount: p.amount,
        }));
  const expenseId = newId();
  let payload;
  try {
    const draft = receiptDraftFromScan(evaluation.input, { newItemId: newId });
    payload = buildReceiptExpense(draft, {
      title: state.title.trim(),
      expenseDate: state.date,
      categoryId: CategoryId.parse(state.categoryId),
      payers,
      baseCurrency: input.baseCurrency,
      ...(foreign && input.rate !== null
        ? {
            rate: {
              rate: input.rate.rate,
              source: input.rate.source,
              rateDate: input.rate.rateDate,
            },
          }
        : {}),
      labels: {
        unnamedItem: t.scan.rowLabels.unnamedItem,
        discount: t.scan.rowLabels.discount,
        tax: t.scan.rowLabels.tax,
        service: t.scan.rowLabels.service,
        tip: t.scan.rowLabels.tip,
      },
      newItemId: newId,
    });
  } catch (error) {
    if (error instanceof ReceiptError) throw new ScanSaveError('receipt', error.code);
    throw error;
  }

  const who = { groupId: input.groupId, memberId: input.memberId };
  try {
    await addExpense(who, payload, db, expenseId);
  } catch {
    throw new ScanSaveError('queue', 'The expense could not be queued');
  }
  saveLastCurrency(input.groupId, state.currency);
  clearReviewDraft(input.groupId);

  if (state.keepPhoto && input.photo !== null) {
    try {
      await addPhoto({ ...who, ownerType: 'expense', ownerId: expenseId }, input.photo, {
        draft: false,
        db,
      });
      kickUploads(input.groupId);
    } catch {
      // The expense is saved. A photo that cannot be prepared is left out; the member can add one
      // on the expense later.
    }
  }
  return expenseId;
}
