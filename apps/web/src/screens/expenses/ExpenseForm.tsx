import { lazy, Suspense, useEffect, useEffectEvent, useState } from 'react';
import type { ExpenseRecord } from '@balance/core';
import { Navigate, useLocation, useNavigate, useParams } from '../../app/router';
import {
  changeDraftDate,
  changeDraftSplit,
  changeFormCurrency,
  chooseDraftPreset,
  discardFormPhotos,
  type DraftRules,
  type ExpenseDraft,
  itemsDone,
  patchDraft,
  saveExpenseForm,
  saveFailureOf,
  startForm,
} from '../../features/expenses/form';
import { itemMembers } from '../../features/expenses/form';
import { type GroupView, useGroupView } from '../../features/settlements/group-view';
import { navigateUp } from '../../app/up';
import { loadLazyCopy } from '../../i18n';
import { FIELD_IDS } from '../../components/form/field-ids';
import { ExpenseFormPage } from './ExpenseFormPage';
import { useSubmit } from '../../components/useSubmit';
import { firstProblemId, useFormFacts } from './form-model';
import { EXPENSE_GONE, live, useRecord } from '../RecordPage';
import type { ScanStep } from './scan-step';

// Assign items (board ScanManual) loads when first opened.
const FormItems = lazy(() =>
  loadLazyCopy()
    .then(() => import('./AssignItems'))
    .then((m) => ({ default: m.FormItems })),
);

// "Create …" in the category sheet opens the New category page; its editor loads when first used.
const NewCategoryView = lazy(() =>
  import('./NewCategoryView').then((m) => ({ default: m.NewCategoryView })),
);

/** Route "/group/add". */
export function AddExpense() {
  const ctx = useGroupView();
  if (ctx === null) return null;
  return <ExpenseForm ctx={ctx} />;
}

/** Route "/expenses/:expenseId/edit". A linked refund is never edited (D39): its detail shows. */
export function EditExpense() {
  const { expenseId = '' } = useParams();
  const found = useRecord((g) => live(g.state.expenses[expenseId]), EXPENSE_GONE);
  if (found.page !== undefined) return found.page;
  const { g: ctx, record } = found;
  if (record.data.refund_of !== undefined) {
    return <Navigate to={`/expenses/${record.id}`} replace />;
  }
  return <ExpenseForm key={record.id} ctx={ctx} expense={record} />;
}

/**
 * Add or edit expense (board AddExpense); Assign items and New category are views over it. As
 * `ScanExpenseForm`, the last step of a scan (board ScanItemsForm).
 */
function ExpenseForm({
  ctx,
  expense,
  scan,
}: {
  ctx: GroupView;
  expense?: ExpenseRecord;
  scan?: ScanStep;
}) {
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
  const saving = useSubmit(saveFailureOf, () => {
    const blocked = facts.rateBlocked && evaluation.valid;
    if (blocked) return `${FIELD_IDS.rate}-own`;
    if (!evaluation.valid) return firstProblemId(evaluation);
    return async () => {
      const { evalCtx, rateReady: rate } = facts;
      const to = await saveExpenseForm(ctx, form, { expense, keep: scan?.keep, evalCtx, rate });
      scan?.onSaved();
      navigateUp(navigate, to);
    };
  });
  const rules: DraftRules = {
    state: ctx.state,
    currency: form.currency,
    categoryHistory: facts.categoryHistory,
  };
  const draftTo = (change: (draft: ExpenseDraft) => ExpenseDraft) =>
    setForm((f) => ({ ...f, draft: change(f.draft) }));
  // The items total becomes the amount when none is typed, and on a saved receipt, whose amount is
  // its items (I14). A typed amount waits for the items to reach it (board ScanManual).
  const amountFollowsItems =
    form.draft.amount.trim() === '' || expense?.data.split.method === 'item';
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
  if (form.view.kind === 'items') {
    return (
      <Suspense fallback={null}>
        <FormItems
          items={form.draft.split.items}
          members={itemMembers(ctx.state, form.draft)}
          tones={ctx.tones}
          meId={ctx.memberId}
          evaluation={evaluation.split}
          total={amountFollowsItems ? null : evaluation.total}
          currency={form.currency}
          stored={{ groupId: ctx.groupId, state: ctx.state }}
          presets={facts.presets}
          onChange={(items) =>
            draftTo((d) => changeDraftSplit(d, { ...d.split, method: 'item', items }))
          }
          onDone={() => {
            const receipt = amountFollowsItems ? evaluation.split.receiptTotal : null;
            setForm((f) => itemsDone(f, receipt, rules));
          }}
        />
      </Suspense>
    );
  }
  return (
    <ExpenseFormPage
      ctx={ctx}
      form={form}
      facts={facts}
      expense={expense}
      scan={scan}
      onForm={setForm}
      onPatch={(change) => draftTo((d) => patchDraft(d, change, rules))}
      onDate={(date) => draftTo((d) => changeDraftDate(d, date, rules))}
      onPreset={(id) => draftTo((d) => chooseDraftPreset(d, id, rules))}
      onSplit={(split) => draftTo((d) => changeDraftSplit(d, split))}
      onCurrency={(code) => setForm((f) => changeFormCurrency(f, code, rules))}
      saving={saving}
    />
  );
}

export { ExpenseForm as ScanExpenseForm };
