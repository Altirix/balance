import { lazy, Suspense, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { navigateUp, originState } from '../../features/navigation/up';
import { refundStatus, type ExpenseRecord } from '@balance/core';
import { IsoDate, newId, type PresetSplit } from '@balance/schema';
import { getDb } from '../../db/schema';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { CategoryChips, CHIP_COUNT } from '../../components/CategoryChips';
import { recentCategories } from '../../features/categories/recent';
import {
  followDescription,
  isSuggestedCategory,
  useCategoryHistory,
} from '../../features/categories/suggest';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { ScanIcon, TrashIcon } from '../../components/icons';
import { currencySymbol } from '../../features/currency/format';
import { loadLastCurrency, saveLastCurrency } from '../../features/currency/last';
import { rateBlocks } from '../../features/currency/rate-text';
import { useDraftRate } from '../../features/currency/use-rate';
import { dateInZone } from '../../group/events';
import { memberTones } from '../../group/local';
import { formatShortDate } from '../../group/format';
import { addExpense, updateExpense } from '../../features/expenses/actions';
import {
  buildExpensePayload,
  draftFromExpense,
  evaluateExpense,
  newExpenseDraft,
  type ExpenseDraft,
} from '../../features/expenses/expense-draft';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import {
  defaultParticipantIds,
  membersForSplit,
  selectableMembers,
} from '../../features/expenses/members';
import type { PaidBy } from '../../features/expenses/payers-draft';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { MoneyField, Notice } from './fields';
import { RateSection } from './RateSection';
import {
  FIELD_IDS,
  expenseErrors,
  firstProblemId,
  inactiveNamesOf,
  keptRateOf,
  payerOptionsOf,
  presetNameMessage,
  savedManualRate,
} from './expense-form-model';
import { DateField, SaveFooter, TitleField } from './ExpenseFormParts';
import { DeleteExpenseConfirm } from './DeleteExpenseConfirm';
import { PaidByField } from './PaidByField';
import { PaidAndDate } from './PayersCard';
import { SplitSection } from './SplitSection';
import { splitFooter } from './split-card-model';

// The full split editor (behind "Add a person" and an item split's Edit) loads when first opened.
// Assign items (board ScanManual) loads when first opened.
const ItemsView = lazy(() => import('./ItemsView'));

// "Create …" in the category sheet opens the New category page; its editor loads when first used.
const NewCategoryView = lazy(() =>
  import('./NewCategoryView').then((m) => ({ default: m.NewCategoryView })),
);
import { NotFound } from './NotFound';
import { newSplitDraft, type SplitDraft } from '../../features/expenses/split-draft';
import {
  PresetInvalidError,
  applyPresetToExpense,
  createPreset,
  livePresets,
  presetNameProblem,
  type PresetApplication,
} from '../../features/presets';
import { joinNames } from '../../features/roster';
import { releaseDrafts } from '../../features/attachments/local';
import { kickUploads } from '../../features/attachments/queue';
import { PhotoSection } from '../attachments/PhotoSection';
import { SCAN_ROUTE } from '../../features/scan/constants';
import { presetIssueMessage } from '../presets/messages';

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
}

/**
 * What was typed in Add expense when the member opened Scan receipt. Back from Scan pops to the
 * same history entry (same location key), and the form opens with it again. A new visit to Add
 * (another key) starts empty. Kept in memory only: a reload starts the form again.
 */
interface ParkedAdd {
  key: string;
  groupId: string;
  draft: ExpenseDraft;
  currency: string;
  manual: string;
  photoOwnerId: string;
}

let parkedAdd: ParkedAdd | null = null;

/** The parked form of this entry, if any. Read once when the form opens. */
function takeParked(key: string, groupId: string): ParkedAdd | null {
  const parked = parkedAdd;
  if (parked === null || parked.key !== key || parked.groupId !== groupId) return null;
  return parked;
}

function initialDraft(ctx: ExpenseScreenContext, expense?: ExpenseRecord): ExpenseDraft {
  if (expense) return draftFromExpense(expense.data, expense.data.currency);
  const date = dateInZone(ctx.timeZone);
  const selectable = selectableMembers(ctx.state);
  const payerId = selectable.some((m) => m.id === ctx.memberId)
    ? ctx.memberId
    : (selectable[0]?.id ?? '');
  return newExpenseDraft({
    date,
    payerId,
    participantIds: defaultParticipantIds(ctx.state, date),
  });
}

/** Add or edit expense (board AddExpense). Assign items is a second view. */
function ExpenseForm({ ctx, expense }: ExpenseFormProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const f = t.expenses.form;
  const [parked] = useState(() =>
    expense === undefined ? takeParked(location.key, ctx.groupId) : null,
  );
  const [draft, setDraft] = useState<ExpenseDraft>(
    () => parked?.draft ?? initialDraft(ctx, expense),
  );
  const [view, setView] = useState<'form' | 'items'>('form');
  // The name "Create …" opened the New category page with; null while the form shows.
  const [creating, setCreating] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The version the form opened with. A later change from another device makes a conflict (D07).
  const baseVersion = useRef(expense?.version ?? 0);
  // A new expense has its ID from the start, so photos picked in the form can name their owner.
  const [photoOwnerId] = useState(() => expense?.id ?? parked?.photoOwnerId ?? newId());

  const { state } = ctx;
  /** The group currency. `currency` below is the currency of this expense. */
  const baseCurrency = ctx.currency;
  const [currency, setCurrency] = useState(
    () =>
      expense?.data.currency ?? parked?.currency ?? loadLastCurrency(ctx.groupId) ?? baseCurrency,
  );
  const foreign = currency !== baseCurrency;
  // The own rate: kept as text. A saved manual rate opens in the field.
  const [manual, setManual] = useState(
    () => parked?.manual ?? savedManualRate(expense, baseCurrency),
  );
  const [manualOpen, setManualOpen] = useState(false);
  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  const payers = useMemo(() => selectableMembers(state), [state]);
  // The list of payers also shows a payer who is no longer selectable, so no line is lost.
  const payerOptions = useMemo(() => payerOptionsOf(payers, draft, state), [payers, draft, state]);
  const evaluation = useMemo(
    () => evaluateExpense(draft, { currency, groupMemberIds }),
    [draft, currency, groupMemberIds],
  );
  const today = dateInZone(ctx.timeZone);
  const tones = useMemo(() => memberTones(state), [state]);
  // What linked refunds gave back (D39): an edit must still cover it (I29).
  const refundedSoFar = expense ? (refundStatus(state, expense.id)?.refunded ?? 0) : 0;
  // A saved rate stays while the date and the currency stay the same.
  const kept = useMemo(() => keptRateOf(expense, baseCurrency), [expense, baseCurrency]);
  const rate = useDraftRate({ date: draft.date, currency, baseCurrency, manual, kept });
  const rateReady = rate.status === 'ready' ? rate : null;
  const rateBlocked = rateBlocks(currency, baseCurrency, rateReady, evaluation.total);

  const categoryHistory = useCategoryHistory(state);
  const recentCategoryIds = useMemo(
    () => recentCategories(categoryHistory, CHIP_COUNT),
    [categoryHistory],
  );
  const presets = useMemo(() => livePresets(state), [state]);
  const chosenPreset = draft.presetId === null ? undefined : state.presets[draft.presetId];
  const livePreset = chosenPreset !== undefined && !chosenPreset.deleted ? chosenPreset : undefined;
  // Notes and errors of the chosen preset. The split itself is filled in `reapplyPreset`.
  const application = useMemo<PresetApplication | null>(
    () =>
      livePreset === undefined || draft.presetEdited || !IsoDate.safeParse(draft.date).success
        ? null
        : applyPresetToExpense(livePreset, {
            state,
            date: draft.date,
            total: evaluation.total,
            currency,
          }),
    [livePreset, draft.presetEdited, draft.date, evaluation.total, state, currency],
  );

  // Members named by the expense who are not active on its date: allowed, with a soft warning.
  const inactiveNames = useMemo(
    // Payers only: the split card marks the people in the split itself (board AddExpenseExact).
    () => inactiveNamesOf(state, draft, []),
    [state, draft],
  );

  const savePreset = async (name: string, split: PresetSplit): Promise<string | null> => {
    const problem = presetNameProblem(name, state, null);
    if (problem !== null) return presetNameMessage(problem);
    try {
      await createPreset({ groupId: ctx.groupId, memberId: ctx.memberId }, { name, split });
      return null;
    } catch (error) {
      return error instanceof PresetInvalidError
        ? presetIssueMessage(error.issue)
        : t.presets.errorFailed;
    }
  };

  /** Fields that change what a preset fills in: the preset, the amount, the sign, the date. */
  const presetInputs = ['presetId', 'amount', 'refund', 'date'] as const;

  /** While a preset is chosen and the split is not changed by hand, fill the split from it. */
  const reapplyPreset = (next: ExpenseDraft, cur: string = currency): ExpenseDraft => {
    if (next.presetId === null || next.presetEdited) return next;
    const preset = state.presets[next.presetId];
    if (preset === undefined || preset.deleted || !IsoDate.safeParse(next.date).success) {
      return next;
    }
    const { total } = evaluateExpense(next, { currency: cur, groupMemberIds });
    const applied = applyPresetToExpense(preset, {
      state,
      date: next.date,
      total,
      currency: cur,
    });
    return applied.ok ? { ...next, split: applied.split, splitTouched: true } : next;
  };

  const patch = (change: Partial<ExpenseDraft>) =>
    setDraft((d) => {
      let next = { ...d, ...change };
      // A new description picks the category, until one is chosen by hand (D41).
      if ('title' in change) next = followDescription(next, categoryHistory);
      return presetInputs.some((key) => key in change) ? reapplyPreset(next) : next;
    });

  const changeCurrency = (code: string) => {
    if (code === currency) return;
    setCurrency(code);
    // An own rate belongs to one pair of currencies.
    setManual('');
    setManualOpen(false);
    setDraft((d) => reapplyPreset(d, code));
  };

  const choosePreset = (id: string | null) => {
    if (id !== null) return patch({ presetId: id, presetEdited: false });
    // No preset: back to the default split among the members active on the date.
    patch({
      presetId: null,
      presetEdited: false,
      splitTouched: false,
      split: newSplitDraft(defaultParticipantIds(state, draft.date)),
    });
  };

  const changeDate = (date: string) => {
    // A chosen preset re-applies in `patch`. A split changed by hand stays as it is.
    if (draft.splitTouched || draft.presetId !== null) return patch({ date });
    patch({
      date,
      split: {
        ...draft.split,
        included: defaultParticipantIds(state, date),
      },
    });
  };

  // A change in the split card or in Assign items.
  const changeSplit = (split: SplitDraft) =>
    setDraft((d) => ({
      ...d,
      split,
      splitTouched: true,
      presetEdited: d.presetEdited || JSON.stringify(split) !== JSON.stringify(d.split),
    }));

  // Scan keeps the form as typed, to come back to (ScanEntry).
  const park = () => {
    parkedAdd = { key: location.key, groupId: ctx.groupId, draft, currency, manual, photoOwnerId };
  };

  const errors = expenseErrors(draft, evaluation, attempted, currency);
  const payersEvaluation = evaluation.payers;

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(false);
    if (rateBlocked && evaluation.valid) {
      document.getElementById(`${FIELD_IDS.rate}-own`)?.focus();
      return;
    }
    if (!evaluation.valid) {
      const first = firstProblemId(evaluation);
      document.getElementById(first)?.focus();
      return;
    }
    setBusy(true);
    try {
      const payload = buildExpensePayload(
        draft,
        {
          currency,
          groupMemberIds,
          ...(foreign && rateReady !== null ? { foreign: { baseCurrency, rate: rateReady } } : {}),
        },
        expense?.data,
      );
      const to = await storeExpense(ctx, expense, baseVersion.current, payload, photoOwnerId);
      saveLastCurrency(ctx.groupId, currency);
      navigateUp(navigate, to);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  if (creating !== null) {
    return (
      <Suspense fallback={null}>
        <NewCategoryView
          ctx={ctx}
          name={creating}
          onBack={() => setCreating(null)}
          onCreated={(categoryId) => {
            setCreating(null);
            patch({ categoryId, categoryTouched: true });
          }}
        />
      </Suspense>
    );
  }

  // The items total becomes the amount when none is typed, and on a saved receipt, whose amount is
  // its items (I14). A typed amount waits for the items to reach it (board ScanManual).
  const amountFollowsItems = draft.amount.trim() === '' || expense?.data.split.method === 'item';
  if (view === 'items') {
    return (
      <Suspense fallback={null}>
        <ItemsView
          items={draft.split.items}
          members={membersForSplit(state, draft.date, [
            ...draft.split.included,
            ...draft.split.items.lines.flatMap((l) => l.assignees),
          ])}
          tones={tones}
          meId={ctx.memberId}
          evaluation={evaluation.split}
          total={amountFollowsItems ? null : evaluation.total}
          currency={currency}
          onChange={(items) => changeSplit({ ...draft.split, method: 'item', items })}
          onDone={() => {
            setView('form');
            const receipt = evaluation.split.receiptTotal;
            if (amountFollowsItems && receipt !== null && receipt > 0) {
              patch({ amount: amountToInputText(receipt, currency) });
            }
          }}
        />
      </Suspense>
    );
  }

  // The line above Save. Exact amounts that do not add up say so there and in the card, not again
  // as an error under the card (board AddExpenseExact).
  const footer = splitFooter(
    draft.split,
    evaluation.split,
    evaluation.total,
    currency,
    draft.amount.trim() === '',
  );
  return (
    <section aria-labelledby="screen-title">
      <PageHeader
        title={expense ? f.titleEdit : f.titleAdd}
        backLabel={t.expenses.common.back}
        backTo={expense ? `/expenses/${expense.id}` : '/expenses'}
        action={
          expense ? (
            <button
              type="button"
              className="icon-button icon-button--framed header-delete"
              aria-label={t.expenses.detail.delete}
              aria-expanded={deleting}
              onClick={() => setDeleting(true)}
            >
              <TrashIcon className="icon" />
            </button>
          ) : (
            <ScanEntry location={location} onPark={park} />
          )
        }
      />
      {expense && deleting ? (
        <DeleteExpenseConfirm
          groupId={ctx.groupId}
          memberId={ctx.memberId}
          record={expense}
          refundCount={refundStatus(state, expense.id)?.refunds.length ?? 0}
          onKeep={() => setDeleting(false)}
        />
      ) : null}

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        {/* The amount leads, big and centred, with the currency as a pill under it (board AddExpense). */}
        <div className="amount-hero">
          <MoneyField
            id={FIELD_IDS.amount}
            hero
            label={f.amount}
            unit=""
            prefix={currencySymbol(currency)}
            placeholder="0.00"
            hint={f.amountHint}
            hintWhen="focus"
            value={draft.amount}
            onChange={(amount) => patch({ amount })}
            error={errors.amount}
          />
          <CurrencyPicker id={FIELD_IDS.currency} pill value={currency} onChange={changeCurrency} />
        </div>

        <RateSection
          id={FIELD_IDS.rate}
          currency={currency}
          baseCurrency={baseCurrency}
          rate={rate}
          total={evaluation.total}
          manual={manual}
          onManual={setManual}
          manualOpen={manualOpen}
          onManualOpen={setManualOpen}
          today={today}
          attempted={attempted}
        />

        <TitleField
          value={draft.title}
          error={errors.title}
          onChange={(title) => patch({ title })}
        />

        {/* Paid by and Date (board AddExpense), or the Paid by card (board AddExpenseMore). */}
        <PaidAndDate
          value={{ payerId: draft.payerId, payers: draft.payers }}
          evaluation={payersEvaluation}
          total={evaluation.total}
          currency={currency}
          members={payerOptions}
          addable={payers}
          onChange={(next: PaidBy) => patch({ payerId: next.payerId, payers: next.payers })}
          single={
            <PaidByField
              tones={tones}
              hideAdd
              value={{ payerId: draft.payerId, payers: draft.payers }}
              evaluation={payersEvaluation}
              total={evaluation.total}
              currency={currency}
              groupMemberIds={groupMemberIds}
              members={payerOptions}
              addable={payers}
              pickerId={FIELD_IDS.payer}
              error={errors.payer}
              onChange={(next: PaidBy) => patch({ payerId: next.payerId, payers: next.payers })}
            />
          }
          date={
            <DateField value={draft.date} error={errors.date} onChange={changeDate} today={today} />
          }
        />

        {/* A refund entered on its own before linked refunds (D39) keeps its sign: shown, not
            changed here. New refunds start from Refund on a saved expense. */}
        {draft.refund ? <p className="field__hint">{t.refunds.formNote}</p> : null}
        {refundedSoFar > 0 ? (
          <Notice role="status">
            {t.refunds.formHasRefunds(
              formatAmount(refundedSoFar, expense?.data.currency ?? currency),
            )}
          </Notice>
        ) : null}

        <CategoryChips
          legend={f.category}
          name="expense-category"
          recent={recentCategoryIds}
          state={state}
          value={draft.categoryId}
          suggested={isSuggestedCategory(draft)}
          onChange={(categoryId) => patch({ categoryId, categoryTouched: true })}
          onCreate={setCreating}
        />

        <SplitSection
          draft={draft}
          evaluation={evaluation}
          state={state}
          meId={ctx.memberId}
          currency={currency}
          today={today}
          presets={presets}
          livePreset={livePreset}
          application={application}
          error={footer.blocked ? null : errors.split}
          onChange={changeSplit}
          onChoosePreset={choosePreset}
          onSavePreset={savePreset}
          onOpenItems={() => setView('items')}
          scan={expense ? null : <ScanEntry location={location} row onPark={park} />}
        />

        <PhotoSection
          groupId={ctx.groupId}
          memberId={ctx.memberId}
          state={state}
          ownerType="expense"
          ownerId={photoOwnerId}
          draft={!expense}
        />

        {inactiveNames.length > 0 ? (
          <Notice role="status" id="inactive-warning">
            {t.members.inactiveWarning(
              joinNames(inactiveNames),
              inactiveNames.length,
              formatShortDate(draft.date, today),
            )}
          </Notice>
        ) : null}

        <SaveFooter
          attempted={attempted}
          valid={evaluation.valid}
          failed={failed}
          rateBlocked={rateBlocked}
          busy={busy}
          errors={errors}
          footer={footer}
          editing={expense !== undefined}
        />
      </form>
    </section>
  );
}

/** Saves the expense and says where to go next: its detail after an edit, the list after an add. */
async function storeExpense(
  ctx: ExpenseScreenContext,
  expense: ExpenseRecord | undefined,
  baseVersion: number,
  payload: ReturnType<typeof buildExpensePayload>,
  photoOwnerId: string,
): Promise<string> {
  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  if (expense) {
    await updateExpense(who, expense.id, baseVersion, payload);
    return `/expenses/${expense.id}`;
  }
  await addExpense(who, payload, getDb(), photoOwnerId);
  parkedAdd = null;
  // The expense is queued: its photos may upload now. The expense never waits for them.
  await releaseDrafts(getDb(), photoOwnerId);
  kickUploads(ctx.groupId);
  return '/expenses';
}

/** "Scan receipt" in the header of Add expense. The form is parked first, to come back to. */
/**
 * Scan from the form: the "Scan" pill in the header, or the "Scan the receipt" row on the Items
 * tab (board AddExpenseItemsNew). Both keep the form as typed.
 */
function ScanEntry({
  location,
  row = false,
  onPark,
}: {
  location: ReturnType<typeof useLocation>;
  row?: boolean;
  onPark: () => void;
}) {
  if (row) {
    return (
      <Link
        className="items-card__action"
        to={SCAN_ROUTE}
        state={originState(location)}
        onClick={onPark}
      >
        <ScanIcon className="icon" />
        {t.sheets.items.scan}
      </Link>
    );
  }
  return (
    <>
      <Link
        className="page-header__pill"
        to={SCAN_ROUTE}
        state={originState(location)}
        aria-label={t.scan.entry.button}
        aria-describedby="scan-entry-hint"
        onClick={onPark}
      >
        <ScanIcon className="icon" />
        {t.scan.entry.pill}
      </Link>
      <span id="scan-entry-hint" className="sr-only">
        {t.scan.entry.hint}
      </span>
    </>
  );
}
