import { type AmountError, type PayersEvaluation, type TitleError } from '@balance/core';
import type { SplitErrorCode } from '@balance/core';
import {
  MAX_ITEM_LABEL_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_PRESET_NAME_LENGTH,
  MAX_TITLE_LENGTH,
} from '@balance/schema';
import { t } from '../../i18n';
import { formatAmount, formatScaled } from '../money';
import type {
  ItemLineProblems,
  SplitBalance,
  SplitEvaluation,
} from '../../features/expenses/split';
import type { ExpenseDraft, ExpenseEvaluation, RefundView } from '../../features/expenses/form';
import type { RecurringDraft, RecurringEvaluation } from '../../features/recurring';
import type { presetNameProblem } from '../../features/presets';

/*
 * Every form's field problems as text: Add and Edit expense, Refund, the recurring bill, the
 * preset, and the parts they share. A problem is checked once (features, core); this file only
 * says it, and says when it shows.
 */

const f = t.expenses.form.errors;

/** Message for an amount field. Names the field and says what to do. */
export function amountMessage(error: AmountError, digits: number, currency: string): string {
  switch (error) {
    case 'empty':
    case 'zero':
    case 'invalid':
      return f.amount;
    case 'negative':
      return f.amountNegative;
    case 'range':
      return f.amountRange;
    case 'precision':
      return f.amountPrecision(digits, currency);
  }
}

/**
 * The message of an amount field as it shows now: an empty field only after a save, a bad
 * amount already while typing. Null when the amount is fine or not shown yet.
 */
export function shownAmountMessage(
  issue: { error: AmountError; digits: number } | null,
  text: string,
  attempted: boolean,
  currency: string,
): string | null {
  if (issue === null) return null;
  const shown = attempted || (text.trim() !== '' && issue.error !== 'empty');
  return shown ? amountMessage(issue.error, issue.digits, currency) : null;
}

export function titleMessage(error: TitleError): string {
  if (error === 'title') return f.title;
  return error === 'titleChars' ? f.titleChars : f.titleLong(MAX_TITLE_LENGTH);
}

function splitErrorMessage(code: SplitErrorCode): string {
  return t.expenses.split.errors[code];
}

/** Text of the totals bar for a balance that is not 0. Null when balanced or pending. */
function gapMessage(balance: SplitBalance, currency: string): string | null {
  const s = t.expenses.split;
  if (balance.kind === 'short' || balance.kind === 'over') {
    const short = balance.kind === 'short';
    if (balance.unit === 'percent') {
      const text = formatScaled(balance.gap, 2);
      return short ? s.shortPercent(text) : s.overPercent(text);
    }
    const text = formatAmount(balance.gap, currency);
    return short ? s.shortMoney(text) : s.overMoney(text);
  }
  return null;
}

/** The one message that explains why a split is not valid, or null. */
export function splitProblem(evaluation: SplitEvaluation, currency: string): string | null {
  const gap = gapMessage(evaluation.balance, currency);
  if (gap !== null) return gap;
  if (evaluation.error !== null) return splitErrorMessage(evaluation.error);
  return null;
}

function payerErrorMessage(code: SplitErrorCode): string {
  const known: Partial<Record<SplitErrorCode, string>> = t.expenses.form.payers.errors;
  return known[code] ?? t.expenses.form.payers.errors.PAYERS_SUM_MISMATCH;
}

/**
 * The one message that explains why the payer lines are not valid, or null. A difference to the
 * total comes first, because it is the common case and says what to do.
 */
export function payersProblem(
  evaluation: PayersEvaluation,
  currency: string,
  hasAmount: boolean,
): string | null {
  const p = t.expenses.form.payers;
  if (!hasAmount) return t.common.enterTheAmountFirst;
  if (Object.keys(evaluation.fieldErrors).length > 0) return p.fieldInvalid;
  const { kind, gap } = evaluation.balance;
  if (kind === 'short') return p.short(formatAmount(gap, currency));
  if (kind === 'over') return p.over(formatAmount(gap, currency));
  if (evaluation.error !== null) return payerErrorMessage(evaluation.error);
  return null;
}

/** Message for a receipt line name that is not accepted. */
export function itemNameMessage(problem: NonNullable<ItemLineProblems['name']>): string {
  const s = t.expenses.items;
  if (problem === 'empty') return s.errorName;
  return problem === 'chars' ? s.errorNameChars : s.errorNameLong(MAX_ITEM_LABEL_LENGTH);
}

export function presetNameMessage(
  problem: NonNullable<ReturnType<typeof presetNameProblem>>,
): string {
  const p = t.presets.form;
  if (problem === 'duplicate') return p.errorDuplicate;
  return problem === 'chars' ? p.errorChars : p.errorName(MAX_PRESET_NAME_LENGTH);
}

/** The checks every expense-like form shares, as text. An empty field speaks after Save only. */
interface SharedChecks {
  amountError: { error: AmountError; digits: number } | null;
  titleError: TitleError | null;
  dateError?: boolean;
  payerError: boolean;
}

function sharedMessages(
  checks: SharedChecks,
  amountText: string,
  attempted: boolean,
  currency: string,
) {
  return {
    amount: shownAmountMessage(checks.amountError, amountText, attempted, currency),
    title: attempted && checks.titleError ? titleMessage(checks.titleError) : null,
    date: attempted && checks.dateError === true ? f.date : null,
    payer: attempted && checks.payerError ? f.payer : null,
  };
}

export type ExpenseErrors = ReturnType<typeof expenseErrors>;

/** The messages of the expense form. */
export function expenseErrors(
  draft: ExpenseDraft,
  evaluation: ExpenseEvaluation,
  attempted: boolean,
  currency: string,
) {
  const { payers, total, split } = evaluation;
  const item = draft.split.method === 'item';
  // A split with nobody yet (a new expense) says nothing until Save: people come with the chips.
  const splitSilent =
    !item && (total === null || (draft.split.included.length === 0 && !attempted));
  return {
    ...sharedMessages(evaluation, draft.amount, attempted, currency),
    /** Why several payers block the save. */
    payers:
      payers !== null && total !== null && !payers.valid
        ? payersProblem(payers, currency, true)
        : null,
    split: splitSilent ? null : splitProblem(split, currency),
  };
}

/** The messages of the recurring bill form. */
export function recurringErrors(
  draft: RecurringDraft,
  evaluation: RecurringEvaluation,
  attempted: boolean,
) {
  const r = t.recurring.form.errors;
  return {
    ...sharedMessages(evaluation, draft.amount, attempted, draft.currency),
    end: evaluation.endError === null ? null : r.endBefore,
    split: recurringSplitMessage(draft, evaluation, attempted),
    rule: evaluation.ruleError !== null ? t.recurring.issues[evaluation.ruleError] : null,
  };
}

function recurringSplitMessage(
  draft: RecurringDraft,
  evaluation: RecurringEvaluation,
  attempted: boolean,
): string | null {
  const r = t.recurring.form.errors;
  if (draft.presetId !== null) return evaluation.presetError ? r.preset : null;
  if (evaluation.total === null) return attempted ? r.needAmount : null;
  // A new bill starts with nobody: that is no problem until Save.
  if (draft.split.included.length === 0 && !attempted) return null;
  return splitProblem(evaluation.split, draft.currency);
}

/** The messages of the Refund step. The amount speaks once typed in, or after Save. */
export function refundErrors(
  view: RefundView,
  draft: { amount: string },
  attempted: boolean,
  left: { remaining: number; currency: string },
) {
  const r = t.refunds.step.errors;
  const { problems } = view;
  return {
    amount:
      problems.amount && (attempted || draft.amount.trim() !== '')
        ? r.amount(formatAmount(left.remaining, left.currency))
        : null,
    date: attempted && problems.date ? f.date : null,
    note: problems.note ? r.note(MAX_NOTE_LENGTH) : null,
  };
}
