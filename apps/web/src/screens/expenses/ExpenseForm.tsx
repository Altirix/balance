import { lazy, Suspense, useEffect, useEffectEvent, useState } from 'react';
import type { ExpenseRecord } from '@balance/core';
import { Navigate, useLocation, useNavigate, useParams } from '../../app/router';
import type { ExpenseDraft } from '../../features/expenses/expense-draft';
import {
  changeDraftDate,
  changeDraftSplit,
  changeFormCurrency,
  chooseDraftPreset,
  discardFormPhotos,
  itemsDone,
  patchDraft,
  saveExpenseForm,
  saveFailureOf,
  startForm,
  withItems,
  type DraftRules,
} from '../../features/expenses/form-draft';
import { memberTones, membersForSplit } from '../../features/expenses/members';
import type { SplitDraft } from '../../features/expenses/split-draft';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { navigateUp } from '../../features/navigation/up';
import { loadLazyCopy } from '../../i18n';
import { FIELD_IDS } from '../../components/form/field-ids';
import { ExpenseFormPage } from './ExpenseFormPage';
import { focusField } from '../../components/form/fields';
import { firstProblemId, useFormFacts } from './form-model';
import { NotFound } from './NotFound';
import type { ScanStep } from './scan-step';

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

/** Route "/expenses/:expenseId/edit". A linked refund is never edited (D39): its detail shows. */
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

/**
 * Add or edit expense (board AddExpense); Assign items and New category are views over it. As
 * `ScanExpenseForm`, the last step of a scan (board ScanItemsForm).
 */
function ExpenseForm({
  ctx,
  expense,
  scan,
}: {
  ctx: ExpenseScreenContext;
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
  const rules: DraftRules = {
    state: ctx.state,
    currency: form.currency,
    categoryHistory: facts.categoryHistory,
  };
  const draftTo = (change: (draft: ExpenseDraft) => ExpenseDraft) =>
    setForm((f) => ({ ...f, draft: change(f.draft) }));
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
        const receipt = amountFollowsItems ? evaluation.split.receiptTotal : null;
        if (!inline) setForm((f) => itemsDone(f, receipt, rules));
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
      onPatch={(change) => draftTo((d) => patchDraft(d, change, rules))}
      onDate={(date) => draftTo((d) => changeDraftDate(d, date, rules))}
      onPreset={(id) => draftTo((d) => chooseDraftPreset(d, id, rules))}
      onSplit={(split) => draftTo((d) => changeDraftSplit(d, split))}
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
          const { evalCtx, rateReady: rate } = facts;
          const to = await saveExpenseForm(ctx, form, { expense, keep: scan?.keep, evalCtx, rate });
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
