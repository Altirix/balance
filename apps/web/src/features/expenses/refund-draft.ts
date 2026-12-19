import {
  planRefund,
  type ExpenseRecord,
  type ProjectionState,
  type RefundRequest,
} from '@balance/core';
import { IsoDate, MAX_NOTE_LENGTH } from '@balance/schema';
import { t } from '../../i18n';
import { amountToInputText, formatAmount } from './format';
import { memberName, selectableMembers, type MemberOption } from './members';
import { parseAmountText } from './money-input';
import { evaluatePayers, leadPayer, newPayersDraft, type PaidBy } from './payers-draft';

/*
 * The Refund step (D39) as data: what the person typed, and what the screen shows from it. Core
 * plans every amount (`planRefund`).
 */

type Evaluation = ReturnType<typeof evaluatePayers> | null;
type Line = { member_id: string; amount: number };

/** What the person typed on the Refund step. */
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

/** What the Refund step shows for a draft. */
export interface RefundView {
  /** The amount typed, while it is valid and not more than is left. */
  value: number | null;
  /** Signed total: refunds count as money paid back, so the payers' lines are negative. */
  total: number | null;
  /** The check of hand-picked receivers, or null while there is one. */
  evaluation: Evaluation;
  /** Who can get the money back: the members, and any payer no longer in the group. */
  members: MemberOption[];
  errors: { noteError: string | null; dateError: string | null; amountError: string | null };
  /** The refund for core, or null while a field is not valid. */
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
    receivers !== null && receivers.payers.several
      ? evaluatePayers(receivers.payers, {
          total,
          currency,
          groupMemberIds: Object.keys(state.members),
        })
      : null;
  const noteText = draft.note.trim();
  const errors = refundErrors({
    amount: draft.amount,
    value,
    attempted: draft.attempted,
    date,
    noteText,
    remainingText: formatAmount(remaining, currency),
  });
  const { noteError, dateError } = errors;
  return {
    value,
    total,
    evaluation,
    members: receiverOptions(state, expense),
    errors,
    request: refundRequest({ value, date, noteText, noteError, dateError, receivers, evaluation }),
    preview: receivers === null ? defaultReceivers(state, expense.id, value, date, dateError) : [],
  };
}

/** The members, and any payer of the expense who is no longer one, so no line is lost. */
function receiverOptions(state: ProjectionState, expense: ExpenseRecord): MemberOption[] {
  const live = selectableMembers(state);
  const extra = expense.data.payers
    .map((p) => p.member_id)
    .filter((id) => !live.some((m) => m.id === id));
  return [...live, ...extra.map((id) => ({ id, name: memberName(state, id) }))];
}

/**
 * What the receivers give core: undefined for the payers in proportion, or null while the
 * hand-picked list does not add up.
 */
function chosenReceivers(
  receivers: PaidBy | null,
  value: number | null,
  evaluation: Evaluation,
): RefundRequest['receivers'] | null {
  if (receivers === null || value === null) return undefined;
  if (!receivers.payers.several) return [{ member_id: receivers.payerId, amount: value }];
  if (evaluation === null || !evaluation.valid || evaluation.lines === null) return null;
  return evaluation.lines.map((l) => ({ member_id: l.member_id, amount: -l.amount }));
}

interface RequestInput {
  value: number | null;
  date: string;
  noteText: string;
  noteError: string | null;
  dateError: string | null;
  receivers: PaidBy | null;
  evaluation: Evaluation;
}

/** The refund for core, or null while a field is not valid. */
function refundRequest(input: RequestInput): RefundRequest | null {
  const who = chosenReceivers(input.receivers, input.value, input.evaluation);
  if (input.value === null || who === null) return null;
  if (input.noteError !== null || input.dateError !== null) return null;
  return {
    amount: input.value,
    date: input.date,
    note: input.noteText === '' ? null : input.noteText,
    ...(who === undefined ? {} : { receivers: who }),
  };
}

/** The default receivers, as core will store them; empty while the amount or date is not valid. */
function defaultReceivers(
  state: ProjectionState,
  expenseId: string,
  value: number | null,
  date: string,
  dateError: string | null,
): Line[] {
  if (value === null || dateError !== null) return [];
  try {
    return planRefund(state, expenseId, { amount: value, date, note: null }).payers;
  } catch {
    return [];
  }
}

/** "Change who got it": start from the expense's payers. */
export function receiversFromPayers(payers: readonly Line[]): PaidBy {
  const lead = leadPayer(payers) ?? payers[0]?.member_id ?? '';
  return {
    payerId: lead,
    payers:
      payers.length > 1
        ? { several: true, included: payers.map((p) => p.member_id), amounts: {} }
        : newPayersDraft(),
  };
}

interface ErrorsInput {
  amount: string;
  value: number | null;
  attempted: boolean;
  date: string;
  noteText: string;
  /** The amount left to refund, formatted, for the amount error. */
  remainingText: string;
}

/** The field errors. The amount shows its error once typed in or after a save attempt. */
function refundErrors(input: ErrorsInput) {
  const e = t.refunds.step.errors;
  const noteError = [...input.noteText].length > MAX_NOTE_LENGTH ? e.note(MAX_NOTE_LENGTH) : null;
  const dateError = IsoDate.safeParse(input.date).success ? null : e.date;
  const shown = input.attempted || input.amount.trim() !== '';
  const amountError = input.value === null && shown ? e.amount(input.remainingText) : null;
  return { noteError, dateError, amountError };
}
