import type { ExpenseRecord, ProjectionState } from '@balance/core';
import { IsoDate } from '@balance/schema';
import { FIELD_IDS } from '../../components/form/field-ids';
import { recentCategories, useCategoryHistory } from '../../features/categories/history';
import { rateBlocks } from '../../components/rate-text';
import { useDraftRate } from '../../features/currency/use-rate';
import {
  evaluateExpense,
  type ExpenseDraft,
  type ExpenseEvaluation,
  type ExpenseForm,
} from '../../features/expenses/form';
import {
  inactiveOnDate,
  memberName,
  type MemberOption,
  selectableMembers,
} from '../../features/expenses/data';
import type { GroupView } from '../../features/settlements/group-view';
import type { SplitDraft } from '../../features/expenses/split';
import { applyPresetToExpense, livePresets } from '../../features/presets';
import { dateInZone } from '../../group/events';
import { useFormDesk } from '../scan/form-desk';
import type { ScanStep } from './scan-step';

/* What the expense form derives from its state while rendering, so its parts stay layout. */

export function useFormFacts(
  ctx: GroupView,
  form: ExpenseForm,
  opened: { expense: ExpenseRecord | undefined; scan: ScanStep | undefined },
) {
  const { state } = ctx;
  const { draft, currency } = form;
  const { expense } = opened;
  const categoryHistory = useCategoryHistory(state);
  // A scan may be saved before every item has someone: an open receipt, assigned later.
  const evalCtx = {
    currency,
    groupMemberIds: Object.keys(state.members),
    openReceipt: opened.scan !== undefined,
  };
  const evaluation = evaluateExpense(draft, evalCtx);
  const rate = useDraftRate({
    date: draft.date,
    currency,
    baseCurrency: ctx.currency,
    manual: form.manual,
    // A saved rate stays while the date and the currency stay the same.
    kept:
      expense === undefined || expense.data.currency === ctx.currency
        ? undefined
        : {
            currency: expense.data.currency,
            date: expense.data.expense_date,
            rate: {
              status: 'ready',
              rate: expense.data.rate,
              source: expense.data.rate_source,
              rateDate: expense.data.rate_date ?? null,
            },
          },
  });
  const rateReady = rate.status === 'ready' ? rate : null;
  const chosen = draft.presetId === null ? undefined : state.presets[draft.presetId];
  const livePreset = chosen !== undefined && !chosen.deleted ? chosen : undefined;
  return {
    categoryHistory,
    recentCategories: recentCategories(categoryHistory, 3),
    evaluation,
    today: dateInZone(ctx.timeZone),
    rate,
    rateReady,
    rateBlocked: rateBlocks(currency, ctx.currency, rateReady, evaluation.total),
    // A scan's form on a wide window: the receipt and the open item beside it (ScanFormDesk).
    deskForm: useFormDesk(opened.scan?.frame !== undefined),
    payers: selectableMembers(state),
    presets: livePresets(state),
    livePreset,
    // Notes and errors of the chosen preset; `reapplyPreset` fills the split itself.
    application:
      livePreset === undefined || draft.presetEdited || !IsoDate.safeParse(draft.date).success
        ? null
        : applyPresetToExpense(livePreset, {
            state,
            date: draft.date,
            total: evaluation.total,
            currency,
          }),
    receiptOf: (split: SplitDraft) =>
      evaluateExpense({ ...draft, split }, evalCtx).split.receiptTotal,
    evalCtx,
  };
}

export type FormFacts = ReturnType<typeof useFormFacts>;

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

/** Payers not active on the date: allowed, with a soft warning. */
export function inactivePayerNames(state: ProjectionState, draft: ExpenseDraft): string[] {
  const payerIds = draft.payers.several ? draft.payers.included : [draft.payerId];
  return inactiveOnDate(state, draft.date, payerIds).map((id) => memberName(state, id));
}

/** The first field with a problem, in the order of the form. */
export function firstProblemId(evaluation: ExpenseEvaluation): string {
  if (evaluation.amountError !== null) return FIELD_IDS.amount;
  if (evaluation.titleError !== null) return FIELD_IDS.title;
  if (evaluation.dateError) return FIELD_IDS.date;
  return evaluation.payerError ? FIELD_IDS.payer : FIELD_IDS.split;
}
