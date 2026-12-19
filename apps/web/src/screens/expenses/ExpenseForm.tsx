import { lazy, Suspense, useEffect, useEffectEvent, useState } from 'react';
import type { ExpenseRecord } from '@balance/core';
import { Navigate, useLocation, useNavigate, useParams } from '../../app/router';
import { saveLastCurrency } from '../../features/currency/last';
import type { ExpenseDraft } from '../../features/expenses/expense-draft';
import { amountToInputText } from '../../features/expenses/format';
import {
  changeDraftDate,
  changeDraftSplit,
  changeFormCurrency,
  chooseDraftPreset,
  patchDraft,
  startForm,
  withItems,
  type DraftRules,
} from '../../features/expenses/form-draft';
import { discardFormPhotos, saveFailureOf } from '../../features/expenses/form-save';
import { memberTones, membersForSplit } from '../../features/expenses/members';
import type { SplitDraft } from '../../features/expenses/split-draft';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { navigateUp } from '../../features/navigation/up';
import { loadLazyCopy } from '../../i18n';
import { FIELD_IDS } from '../../components/form/field-ids';
import { firstProblemId } from './expense-form-model';
import { ExpenseFormPage } from './ExpenseFormPage';
import { focusField } from '../../components/form/fields';
import { saveForm, useFormFacts } from './form-facts';
import { NotFound } from './NotFound';
import type { ScanStep } from './scan-step';

// The full split editor (behind "Add a person" and an item split's Edit) loads when first opened.
// Assign items (board ScanManual) loads when first opened.
const ItemsView = lazy(() =>
  loadLazyCopy()
    .then(() => import('./ItemsView'))
    .then((m) => ({ default: m.ItemsView })),
);

// "Create …" in the category sheet opens the New category page; its editor loads when first used.
const NewCategoryView = lazy(() =>
  import('./NewCategoryView').then((m) => ({ default: m.NewCategoryView })),
);

/** Route "/group/add". */
export function AddExpense() {
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  return <ExpenseForm ctx={ctx} />;
}

/**
 * Route "/expenses/:expenseId/edit". A linked refund is never edited (D39): to change it, delete
 * it and refund again, so the route shows its detail.
 */
export function EditExpense() {
  const { expenseId = '' } = useParams();
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  const record = ctx.state.expenses[expenseId];
  if (record === undefined || record.deleted) return <NotFound />;
  if (record.data.refund_of !== undefined) {
    return <Navigate to={`/expenses/${record.id}`} replace />;
  }
  return <ExpenseForm key={record.id} ctx={ctx} expense={record} />;
}

interface ExpenseFormProps {
  ctx: ExpenseScreenContext;
  /** The saved expense when editing. */
  expense?: ExpenseRecord;
  /** The form as the last step of a scan. */
  scan?: ScanStep;
}

/**
 * Add or edit expense (board AddExpense). Assign items and New category are views over it. As
 * `ScanExpenseForm`, Add expense as the last step of a scan (board ScanItemsForm).
 */
export function ExpenseForm({ ctx, expense, scan }: ExpenseFormProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const [form, setForm] = useState(() =>
    startForm(ctx, {
      groupId: ctx.groupId,
      baseCurrency: ctx.currency,
      expense,
      scan,
      parkedKey: scan === undefined ? location.key : scan.parkedKey,
    }),
  );
  // The scan keeps each change, for Back to the Scanned receipt and for a reload.
  const keepInScan = useEffectEvent(() => scan?.onChange(form.draft, form.currency));
  useEffect(() => keepInScan(), [form.draft, form.currency]);
  // Leaving the form (not only its Items or New category view) drops its unsaved photos.
  useEffect(() => () => discardFormPhotos(form.photoOwnerId), [form.photoOwnerId]);

  const facts = useFormFacts(ctx, form, { expense, scan });
  const { evaluation } = facts;
  const rules: DraftRules = {
    state: ctx.state,
    currency: form.currency,
    categoryHistory: facts.categoryHistory,
  };
  const draftTo = (change: (draft: ExpenseDraft) => ExpenseDraft) =>
    setForm((f) => ({ ...f, draft: change(f.draft) }));
  const patch = (change: Partial<ExpenseDraft>) => draftTo((d) => patchDraft(d, change, rules));
  const changeSplit = (split: SplitDraft) => draftTo((d) => changeDraftSplit(d, split));
  // The items total becomes the amount when none is typed, and on a scanned or saved receipt, whose
  // amount is its items (I14). A typed amount waits for the items to reach it (board ScanManual).
  const amountFollowsItems =
    form.draft.amount.trim() === '' || scan !== undefined || expense?.data.split.method === 'item';
  const items = (inline: boolean) => (
    <ItemsView
      items={form.draft.split.items}
      members={membersForSplit(ctx.state, form.draft.date, [
        ...form.draft.split.included,
        ...form.draft.split.items.lines.flatMap((l) => l.assignees),
      ])}
      tones={memberTones(ctx.state)}
      meId={ctx.memberId}
      evaluation={evaluation.split}
      total={amountFollowsItems ? null : evaluation.total}
      currency={form.currency}
      peekOf={scan?.peekOf}
      desk={scan?.desk}
      stored={{ groupId: ctx.groupId, state: ctx.state }}
      presets={facts.presets}
      inline={inline}
      onChange={(next) => {
        const split: SplitDraft = { ...form.draft.split, method: 'item', items: next };
        // In place, the amount follows the items as they change, as Done does on a phone.
        const receipt = inline && amountFollowsItems ? facts.receiptOf(split) : null;
        draftTo((d) => withItems(d, split, receipt, rules));
      }}
      onDone={() => {
        if (inline) return;
        const receipt = evaluation.split.receiptTotal;
        setForm((f) => ({
          ...f,
          view: { kind: 'form' },
          draft:
            amountFollowsItems && receipt !== null && receipt > 0
              ? patchDraft(f.draft, { amount: amountToInputText(receipt, f.currency) }, rules)
              : f.draft,
        }));
      }}
    />
  );

  if (form.view.kind === 'category') {
    return (
      <Suspense fallback={null}>
        <NewCategoryView
          ctx={ctx}
          name={form.view.name}
          onBack={() => setForm((f) => ({ ...f, view: { kind: 'form' } }))}
          onCreated={(categoryId) =>
            setForm((f) => ({
              ...f,
              view: { kind: 'form' },
              draft: patchDraft(f.draft, { categoryId, categoryTouched: true }, rules),
            }))
          }
        />
      </Suspense>
    );
  }
  if (form.view.kind === 'items') return <Suspense fallback={null}>{items(false)}</Suspense>;
  return (
    <ExpenseFormPage
      ctx={ctx}
      form={form}
      facts={facts}
      expense={expense}
      scan={scan}
      itemsInline={facts.deskForm ? items(true) : undefined}
      onForm={setForm}
      onPatch={patch}
      onDate={(date) => draftTo((d) => changeDraftDate(d, date, rules))}
      onPreset={(id) => draftTo((d) => chooseDraftPreset(d, id, rules))}
      onSplit={changeSplit}
      onCurrency={(code) => setForm((f) => changeFormCurrency(f, code, rules))}
      onSave={async (target) => {
        setForm((f) => ({ ...f, attempted: true, save: 'idle' }));
        const blocked = facts.rateBlocked && evaluation.valid;
        if (blocked || !evaluation.valid) {
          focusField(target, blocked ? `${FIELD_IDS.rate}-own` : firstProblemId(evaluation));
          return;
        }
        setForm((f) => ({ ...f, save: 'saving' }));
        try {
          const to = await saveForm(ctx, form, { expense, scan, facts });
          saveLastCurrency(ctx.groupId, form.currency);
          scan?.onSaved();
          navigateUp(navigate, to);
        } catch (error) {
          setForm((f) => ({ ...f, save: saveFailureOf(error) }));
        }
      }}
    />
  );
}

export { ExpenseForm as ScanExpenseForm };
