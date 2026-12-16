import type { ExpenseRecord, PresetRecord, ProjectionState } from '@balance/core';
import { MAX_PRESET_NAME_LENGTH } from '@balance/schema';
import type { KeptRate } from '../../features/currency/use-rate';
import { formatAmount } from '../../features/expenses/format';
import type { ExpenseDraft, ExpenseEvaluation } from '../../features/expenses/expense-draft';
import { inactiveOnDate, memberName, type MemberOption } from '../../features/expenses/members';
import type { presetNameProblem } from '../../features/presets';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { payersProblem, shownAmountMessage, splitProblem, titleMessage } from './messages';

/*
 * What the expense form (`ExpenseForm`) derives from its draft: messages, notes and the lists it
 * shows. Plain functions, so the form stays a layout.
 */

const f = t.expenses.form;

export const FIELD_IDS = {
  amount: 'expense-amount',
  title: 'expense-title',
  date: 'expense-date',
  payer: 'expense-payer',
  split: 'expense-split-edit',
  currency: 'expense-currency',
  rate: 'expense-rate',
} as const;

/** The own rate of a saved expense opens in the field. */
export function savedManualRate(expense: ExpenseRecord | undefined, baseCurrency: string): string {
  if (expense?.data.rate_source !== 'manual') return '';
  return expense.data.currency !== baseCurrency ? expense.data.rate : '';
}

/** A saved rate stays while the date and the currency stay the same. */
export function keptRateOf(
  expense: ExpenseRecord | undefined,
  baseCurrency: string,
): KeptRate | undefined {
  if (expense === undefined || expense.data.currency === baseCurrency) return undefined;
  return {
    currency: expense.data.currency,
    date: expense.data.expense_date,
    rate: {
      status: 'ready',
      rate: expense.data.rate,
      source: expense.data.rate_source,
      rateDate: expense.data.rate_date ?? null,
    },
  };
}

/** The payers to pick from, plus a payer who is no longer selectable, so no line is lost. */
export function payerOptionsOf(
  payers: readonly MemberOption[],
  draft: ExpenseDraft,
  state: ProjectionState,
): MemberOption[] {
  const extra = [
    ...new Set([...Object.keys(draft.payers.amounts), ...draft.payers.included, draft.payerId]),
  ].filter((id) => id !== '' && !payers.some((m) => m.id === id));
  return [...payers, ...extra.map((id) => ({ id, name: memberName(state, id) }))];
}

/** Members named by the expense who are not active on its date: allowed, with a soft warning. */
export function inactiveNamesOf(
  state: ProjectionState,
  draft: ExpenseDraft,
  shares: ExpenseEvaluation['split']['shares'],
): string[] {
  const payerIds = draft.payers.several ? draft.payers.included : [draft.payerId];
  const shareIds =
    shares?.filter((x) => x.amount !== 0).map((x) => x.member_id) ?? draft.split.included;
  return inactiveOnDate(state, draft.date, [...payerIds, ...shareIds]).map((id) =>
    memberName(state, id),
  );
}

/** Message for a preset name the group cannot take. */
export function presetNameMessage(
  problem: NonNullable<ReturnType<typeof presetNameProblem>>,
): string {
  const p = t.presets.form;
  if (problem === 'duplicate') return p.errorDuplicate;
  return problem === 'chars' ? p.errorChars : p.errorName(MAX_PRESET_NAME_LENGTH);
}

export interface ExpenseErrors {
  amount: string | null;
  title: string | null;
  date: string | null;
  payer: string | null;
  /** Why several payers block the save, or null. */
  payers: string | null;
  split: string | null;
}

/** The messages of the form. Some show only once the person tried to save. */
export function expenseErrors(
  draft: ExpenseDraft,
  evaluation: ExpenseEvaluation,
  attempted: boolean,
  currency: string,
): ExpenseErrors {
  const { payers, total } = evaluation;
  return {
    amount: shownAmountMessage(evaluation.amountError, draft.amount, attempted, currency),
    title: attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null,
    date: attempted && evaluation.dateError ? f.errors.date : null,
    payer: attempted && evaluation.payerError ? f.errors.payer : null,
    payers:
      payers !== null && total !== null && !payers.valid
        ? payersProblem(payers, currency, true)
        : null,
    split:
      total !== null || draft.split.method === 'item'
        ? splitProblem(evaluation.split, currency)
        : null,
  };
}

/** The first field with a problem, in the order of the form. */
export function firstProblemId(evaluation: ExpenseEvaluation): string {
  const order: readonly [boolean, string][] = [
    [evaluation.amountError !== null, FIELD_IDS.amount],
    [evaluation.titleError !== null, FIELD_IDS.title],
    [evaluation.dateError, FIELD_IDS.date],
    [evaluation.payerError, FIELD_IDS.payer],
  ];
  return order.find(([problem]) => problem)?.[1] ?? FIELD_IDS.split;
}

/** The note under the split: changed by hand, filled by a preset, or the default. */
export function splitNote(
  draft: ExpenseDraft,
  livePreset: PresetRecord | undefined,
  today: string,
): string {
  const presetFills = livePreset !== undefined && !draft.presetEdited;
  const date = formatShortDate(draft.date, today);
  if (draft.splitTouched && !presetFills) return f.splitCustomNote;
  if (livePreset !== undefined && presetFills) {
    return t.presets.picker.appliedNote(livePreset.data.name, date);
  }
  return f.splitDefaultNote(date);
}

/** The line above Save: the total, how many people share it, and each share when all are equal. */
export function footerSummary(
  total: number | null,
  shares: readonly { amount: number }[] | null,
  currency: string,
): string {
  const s = t.sheets.expense;
  if (total === null || shares === null) return s.noAmount;
  const parts = shares.filter((x) => x.amount !== 0);
  const amount = formatAmount(total, currency);
  if (parts.length === 0) return s.noAmount;
  const first = parts[0]?.amount ?? 0;
  return parts.every((x) => x.amount === first)
    ? s.even(amount, parts.length, formatAmount(first, currency))
    : s.uneven(amount, parts.length);
}
