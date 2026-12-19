import type { ExpenseRecord } from '@balance/core';
import { IsoDate } from '@balance/schema';
import { recentCategories, useCategoryHistory } from '../../features/categories/history';
import { rateBlocks } from '../../features/currency/rate-text';
import { useDraftRate } from '../../features/currency/use-rate';
import { buildExpensePayload, evaluateExpense } from '../../features/expenses/expense-draft';
import type { ExpenseForm as Form } from '../../features/expenses/form-draft';
import { storeExpense } from '../../features/expenses/form-save';
import { selectableMembers } from '../../features/expenses/members';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import type { SplitDraft } from '../../features/expenses/split-draft';
import { applyPresetToExpense, livePresets } from '../../features/presets';
import { dateInZone } from '../../group/events';
import { useFormDesk } from '../scan/form-desk';
import { keptRateOf } from './expense-form-model';
import type { ScanStep } from './scan-step';

/** How many recent categories the category sheet offers first. */
const RECENT_CATEGORIES = 3;

/*
 * What the expense form (`ExpenseForm`) derives from its state while rendering, and its save.
 */

/** What the form shows of its state: the checks, the rate, the lists to pick from. */
export function useFormFacts(
  ctx: ExpenseScreenContext,
  form: Form,
  opened: { expense: ExpenseRecord | undefined; scan: ScanStep | undefined },
) {
  const { state } = ctx;
  const { draft, currency } = form;
  const categoryHistory = useCategoryHistory(state);
  const groupMemberIds = Object.keys(state.members);
  // A scan may be saved before every item has someone: an open receipt, assigned later.
  const evalCtx = { currency, groupMemberIds, openReceipt: opened.scan !== undefined };
  const evaluation = evaluateExpense(draft, evalCtx);
  const today = dateInZone(ctx.timeZone);
  // A saved rate stays while the date and the currency stay the same.
  const rate = useDraftRate({
    date: draft.date,
    currency,
    baseCurrency: ctx.currency,
    manual: form.manual,
    kept: keptRateOf(opened.expense, ctx.currency),
  });
  const rateReady = rate.status === 'ready' ? rate : null;
  const chosenPreset = draft.presetId === null ? undefined : state.presets[draft.presetId];
  const livePreset = chosenPreset !== undefined && !chosenPreset.deleted ? chosenPreset : undefined;
  return {
    categoryHistory,
    recentCategories: recentCategories(categoryHistory, RECENT_CATEGORIES),
    evaluation,
    today,
    rate,
    rateReady,
    rateBlocked: rateBlocks(currency, ctx.currency, rateReady, evaluation.total),
    // A scan's form on a wide window: the receipt and the open item beside it (ScanFormDesk).
    deskForm: useFormDesk(opened.scan?.frame !== undefined),
    payers: selectableMembers(state),
    presets: livePresets(state),
    livePreset,
    // Notes and errors of the chosen preset. The split itself is filled in `reapplyPreset`.
    application:
      livePreset === undefined || draft.presetEdited || !IsoDate.safeParse(draft.date).success
        ? null
        : applyPresetToExpense(livePreset, {
            state,
            date: draft.date,
            total: evaluation.total,
            currency,
          }),
    /** The receipt total of another item split. */
    receiptOf: (split: SplitDraft) =>
      evaluateExpense({ ...draft, split }, evalCtx).split.receiptTotal,
    evalCtx,
  };
}

export type FormFacts = ReturnType<typeof useFormFacts>;

/** Builds the payload of a valid draft and saves it with its photos; says where to go next. */
export function saveForm(
  ctx: ExpenseScreenContext,
  form: Form,
  step: { expense: ExpenseRecord | undefined; scan: ScanStep | undefined; facts: FormFacts },
): Promise<string> {
  const { rateReady, evalCtx } = step.facts;
  const foreign = form.currency !== ctx.currency && rateReady !== null;
  const payload = buildExpensePayload(
    form.draft,
    {
      ...evalCtx,
      ...(foreign ? { foreign: { baseCurrency: ctx.currency, rate: rateReady } } : {}),
    },
    step.expense?.data,
  );
  return storeExpense(
    { groupId: ctx.groupId, memberId: ctx.memberId },
    {
      expense:
        step.expense === undefined
          ? undefined
          : { record: step.expense, baseVersion: form.baseVersion },
      keep: step.scan?.keep,
      held: form.held,
      photoOwnerId: form.photoOwnerId,
    },
    payload,
  );
}
