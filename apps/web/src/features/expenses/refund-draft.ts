import {
  planRefund,
  type ExpenseRecord,
  type ProjectionState,
  type RefundRequest,
} from '@balance/core';
import { IsoDate, MAX_NOTE_LENGTH } from '@balance/schema';
import { t } from '../../i18n';
import { amountToInputText, formatAmount } from '../../components/money';
import { memberName, selectableMembers, type MemberOption } from './members';
import { parseAmountText } from './money-input';
import { evaluatePayers, paidByFromLines, type PaidBy } from './payers-draft';

/* The Refund step (D39): what the person typed, and what shows from it. Core plans every amount. */

type Line = { member_id: string; amount: number };

export interface RefundDraft {
  amount: string;
  date: string;
  note: string;
  /** Null: back to the payers in proportion. Otherwise the receivers picked by hand. */
  receivers: PaidBy | null;
  /** True after a save attempt: errors of empty fields show. */
  attempted: boolean;
}

/** All that is left, refunded today, to the payers in proportion. */
export function newRefundDraft(remaining: number, currency: string, today: string): RefundDraft {
  return {
    amount: amountToInputText(remaining, currency),
    date: today,
    note: '',
    receivers: null,
    attempted: false,
  };
}

export interface RefundView {
  /** The amount typed, while it is valid and not more than is left. */
  value: number | null;
  /** Signed total: the payers' lines of a refund are negative. */
  total: number | null;
  /** The check of hand-picked receivers, or null while there is one. */
  evaluation: ReturnType<typeof evaluatePayers> | null;
  /** The members, and any payer no longer in the group, so no line is lost. */
  members: MemberOption[];
  errors: { noteError: string | null; dateError: string | null; amountError: string | null };
  /** Null while a field is not valid. */
  request: RefundRequest | null;
  /** The default receivers, as core will store them: empty while hand-picked or not valid. */
  preview: Line[];
}

export function refundView(
  state: ProjectionState,
  expense: ExpenseRecord,
  remaining: number,
  draft: RefundDraft,
): RefundView {
  const { currency } = expense.data;
  const parsed = parseAmountText(draft.amount, currency);
  const value = parsed.ok && parsed.amount <= remaining ? parsed.amount : null;
  const total = value === null ? null : -value;
  const { receivers, date } = draft;
  const evaluation =
    receivers?.payers.several === true
      ? evaluatePayers(receivers.payers, {
          total,
          currency,
          groupMemberIds: Object.keys(state.members),
        })
      : null;
  const note = draft.note.trim();
  const e = t.refunds.step.errors;
  // The amount shows its error once typed in or after a save attempt.
  const errors = {
    noteError: [...note].length > MAX_NOTE_LENGTH ? e.note(MAX_NOTE_LENGTH) : null,
    dateError: IsoDate.safeParse(date).success ? null : e.date,
    amountError:
      value === null && (draft.attempted || draft.amount.trim() !== '')
        ? e.amount(formatAmount(remaining, currency))
        : null,
  };
  const fieldsOk = value !== null && errors.noteError === null && errors.dateError === null;
  const who = chosenReceivers(receivers, value, evaluation);
  const live = selectableMembers(state);
  const gone = expense.data.payers
    .map((p) => p.member_id)
    .filter((id) => !live.some((m) => m.id === id));
  return {
    value,
    total,
    evaluation,
    members: [...live, ...gone.map((id) => ({ id, name: memberName(state, id) }))],
    errors,
    request:
      !fieldsOk || who === null
        ? null
        : {
            amount: value,
            date,
            note: note === '' ? null : note,
            ...(who === undefined ? {} : { receivers: who }),
          },
    preview:
      receivers === null && value !== null && errors.dateError === null
        ? plannedReceivers(state, expense.id, value, date)
        : [],
  };
}

/** Undefined for the payers in proportion; null while the hand-picked list does not add up. */
function chosenReceivers(
  receivers: PaidBy | null,
  value: number | null,
  evaluation: RefundView['evaluation'],
): RefundRequest['receivers'] | null {
  if (receivers === null || value === null) return undefined;
  if (!receivers.payers.several) return [{ member_id: receivers.payerId, amount: value }];
  if (evaluation === null || !evaluation.valid || evaluation.lines === null) return null;
  return evaluation.lines.map((l) => ({ member_id: l.member_id, amount: -l.amount }));
}

function plannedReceivers(
  state: ProjectionState,
  expenseId: string,
  amount: number,
  date: string,
): Line[] {
  try {
    return planRefund(state, expenseId, { amount, date, note: null }).payers;
  } catch {
    return [];
  }
}

/** "Change who got it": start from the expense's payers. */
export function receiversFromPayers(payers: readonly Line[]): PaidBy {
  return paidByFromLines(payers);
}
