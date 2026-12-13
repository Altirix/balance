import { planRefund, type RefundRequest } from '@balance/core';
import { IsoDate, MAX_NOTE_LENGTH } from '@balance/schema';
import { t } from '../../i18n';
import type { evaluatePayers, PaidBy } from '../../features/expenses/payers-draft';
import { leadPayer, newPayersDraft } from '../../features/expenses/payers-draft';
import type { useExpenseScreenContext } from '../../features/expenses/state';

type State = NonNullable<ReturnType<typeof useExpenseScreenContext>>['state'];
type Evaluation = ReturnType<typeof evaluatePayers> | null;
type Line = { member_id: string; amount: number };

/**
 * What the receivers give core: undefined for the payers in proportion, or null while the
 * hand-picked list does not add up.
 */
export function chosenReceivers(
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
export function refundRequest(input: RequestInput): RefundRequest | null {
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
export function defaultReceivers(
  state: State,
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
export function refundErrors(input: ErrorsInput) {
  const e = t.refunds.step.errors;
  const noteError = [...input.noteText].length > MAX_NOTE_LENGTH ? e.note(MAX_NOTE_LENGTH) : null;
  const dateError = IsoDate.safeParse(input.date).success ? null : e.date;
  const shown = input.attempted || input.amount.trim() !== '';
  const amountError = input.value === null && shown ? e.amount(input.remainingText) : null;
  return { noteError, dateError, amountError };
}
