import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from '../../app/router';
import { navigateUp, originState } from '../../features/navigation/up';
import type { ExpenseRecord } from '@balance/core';
import { IsoDate, newId, type PresetSplit } from '@balance/schema';
import { getDb } from '../../db/schema';
import { PageHeader } from '../../components/PageHeader';
import { loadLazyCopy, t } from '../../i18n';
import { recentCategories } from '../../features/categories/history';
import {
  followDescription,
  isSuggestedCategory,
  useCategoryHistory,
} from '../../features/categories/history';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { ScanIcon } from '../../components/icons';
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
import { amountToInputText } from '../../features/expenses/format';
import {
  defaultParticipantIds,
  membersForSplit,
  selectableMembers,
} from '../../features/expenses/members';
import { payerIdsOf, type PaidBy } from '../../features/expenses/payers-draft';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { MoneyField } from './fields';
import { RateCard } from './RateCard';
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
import { RefundedNote, SaveFooter } from './ExpenseFormParts';
import { DetailsCard } from './DetailsCard';
import { DeleteAction } from './DeleteAction';
import { PayersCard } from './PayersCard';
import { absentOn } from './absent';
import { SplitSection } from './SplitSection';
import { withScan, type ScanStep } from './scan-step';
import { splitFooter } from './split-card-model';

// The full split editor (behind "Add a person" and an item split's Edit) loads when first opened.
// Assign items (board ScanManual) loads when first opened.
const ItemsView = lazy(() => loadLazyCopy().then(() => import('./ItemsView')));

// "Create …" in the category sheet opens the New category page; its editor loads when first used.
const NewCategoryView = lazy(() =>
  import('./NewCategoryView').then((m) => ({ default: m.NewCategoryView })),
);
import { NotFound } from './NotFound';
import { newSplitDraft, type SplitDraft } from '../../features/expenses/split-draft';
import {
  applyPresetToExpense,
  createPreset,
  livePresets,
  type PresetApplication,
  PresetInvalidError,
  presetIssueMessage,
  presetNameProblem,
} from '../../features/presets';
import { joinNames } from '../../group/format';
import { releaseDrafts } from '../../features/attachments/photos';
import { kickUploads } from '../../features/attachments/queue';
import { PhotoSection } from '../attachments/PhotoSection';
import { SCAN_ROUTE } from '../../features/scan/constants';
import { Notice } from '../../components/Notice';

/** How many recent categories the category sheet offers first. */
const RECENT_CATEGORIES = 3;

/** Route "/group/add". */
export function AddExpense() {
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  return <ExpenseForm ctx={ctx} />;
}

/** Add expense as the last step of a scan (board ScanItemsForm). */
export function ScanExpenseForm({ ctx, scan }: { ctx: ExpenseScreenContext; scan: ScanStep }) {
  return <ExpenseForm ctx={ctx} scan={scan} />;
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
  /** Merged into a scan's form once: later visits of that form keep its own edits. */
  merged?: boolean;
}

let parkedAdd: ParkedAdd | null = null;

/** The parked form of this entry, if any. Read once when the form opens. */
function takeParked(key: string | null, groupId: string): ParkedAdd | null {
  const parked = parkedAdd;
  if (parked === null || parked.key !== key || parked.groupId !== groupId) return null;
  return parked;
}

/** The first draft of the form: the saved expense, the parked form, a scan, or a new one. */
function startDraft(
  ctx: ExpenseScreenContext,
  parked: ParkedAdd | null,
  expense?: ExpenseRecord,
  scan?: ScanStep,
): ExpenseDraft {
  if (scan === undefined) return parked?.draft ?? initialDraft(ctx, expense);
  if (parked === null || parked.merged === true) return withPeople(ctx, scan.draft);
  parkedAdd = { ...parked, merged: true };
  return withPeople(ctx, withScan(parked.draft, scan.draft));
}

/**
 * A scan names no one in the split: the Equal, Shares and Exact tabs start with the members
 * active on its date, as a new form does. Who had which item is still chosen in Items.
 */
function withPeople(ctx: ExpenseScreenContext, draft: ExpenseDraft): ExpenseDraft {
  if (draft.split.included.length > 0) return draft;
  const included = defaultParticipantIds(ctx.state, draft.date);
  return { ...draft, split: { ...draft.split, included } };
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
function ExpenseForm({ ctx, expense, scan }: ExpenseFormProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const f = t.expenses.form;
  const [parked] = useState(() =>
    expense === undefined
      ? takeParked(scan === undefined ? location.key : scan.parkedKey, ctx.groupId)
      : null,
  );
  const [draft, setDraft] = useState<ExpenseDraft>(() => startDraft(ctx, parked, expense, scan));
  const [view, setView] = useState<'form' | 'items'>('form');
  // The name "Create …" opened the New category page with; null while the form shows.
  const [creating, setCreating] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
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
      expense?.data.currency ??
      scan?.currency ??
      parked?.currency ??
      loadLastCurrency(ctx.groupId) ??
      baseCurrency,
  );
  // The scan keeps each change, for Back to the Scanned receipt and for a reload.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `scan` is new on each render; the draft and currency say what changed
  useEffect(() => scan?.onChange(draft, currency), [draft, currency]);
  const foreign = currency !== baseCurrency;
  // The own rate: kept as text. A saved manual rate opens in the field.
  const [manual, setManual] = useState(
    () => parked?.manual ?? savedManualRate(expense, baseCurrency),
  );
  const [manualOpen, setManualOpen] = useState(false);
  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  // A scan may be saved before every item has someone: an open receipt, assigned later.
  const openReceipt = scan !== undefined;
  const payers = useMemo(() => selectableMembers(state), [state]);
  // The list of payers also shows a payer who is no longer selectable, so no line is lost.
  const payerOptions = useMemo(() => payerOptionsOf(payers, draft, state), [payers, draft, state]);
  const evaluation = useMemo(
    () => evaluateExpense(draft, { currency, groupMemberIds, openReceipt }),
    [draft, currency, groupMemberIds, openReceipt],
  );
  const today = dateInZone(ctx.timeZone);
  const tones = useMemo(() => memberTones(state), [state]);
  const payersAbsent = useMemo(() => {
    const ids = payerIdsOf({ payerId: draft.payerId, payers: draft.payers }, []);
    return absentOn(state, draft.date, ids, today);
  }, [state, draft.date, draft.payerId, draft.payers, today]);
  // A saved rate stays while the date and the currency stay the same.
  const kept = useMemo(() => keptRateOf(expense, baseCurrency), [expense, baseCurrency]);
  const rate = useDraftRate({ date: draft.date, currency, baseCurrency, manual, kept });
  const rateReady = rate.status === 'ready' ? rate : null;
  const rateBlocked = rateBlocks(currency, baseCurrency, rateReady, evaluation.total);

  const categoryHistory = useCategoryHistory(state);
  const recentCategoryIds = useMemo(
    () => recentCategories(categoryHistory, RECENT_CATEGORIES),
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
        : t.common.changeNotSaved;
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
          openReceipt,
          ...(foreign && rateReady !== null ? { foreign: { baseCurrency, rate: rateReady } } : {}),
        },
        expense?.data,
      );
      const to = await storeExpense(
        ctx,
        { expense, baseVersion: baseVersion.current, scan },
        payload,
        photoOwnerId,
      );
      saveLastCurrency(ctx.groupId, currency);
      scan?.onSaved();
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

  // The items total becomes the amount when none is typed, and on a scanned or saved receipt, whose
  // amount is its items (I14). A typed amount waits for the items to reach it (board ScanManual).
  const amountFollowsItems =
    draft.amount.trim() === '' || scan !== undefined || expense?.data.split.method === 'item';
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
          peekOf={scan?.peekOf}
          desk={scan?.desk}
          stored={{ groupId: ctx.groupId, state }}
          presets={presets}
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
        title={expense ? t.common.editExpense : f.titleAdd}
        backLabel={t.common.back}
        {...(scan === undefined
          ? { backTo: expense ? `/expenses/${expense.id}` : '/expenses' }
          : { onBack: scan.onBack })}
        action={
          scan !== undefined ? (
            <ScanEntry location={location} onBack={scan.onBack} />
          ) : expense ? (
            <DeleteAction
              groupId={ctx.groupId}
              memberId={ctx.memberId}
              state={state}
              record={expense}
              today={today}
            />
          ) : (
            <ScanEntry location={location} onPark={park} />
          )
        }
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        {expense === undefined ? null : (
          <RefundedNote state={state} expense={expense} today={today} />
        )}
        {/* The amount leads, big and centred, with the currency as a pill under it (board AddExpense). */}
        <div className="amount-hero">
          <MoneyField
            id={FIELD_IDS.amount}
            hero
            label={t.common.amount}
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

        <DetailsCard
          title={draft.title}
          date={draft.date}
          categoryId={draft.categoryId}
          errors={{ title: errors.title, date: errors.date }}
          today={today}
          state={state}
          recent={recentCategoryIds}
          suggested={isSuggestedCategory(draft)}
          onTitle={(title) => patch({ title })}
          onDate={changeDate}
          onCategory={(categoryId) => patch({ categoryId, categoryTouched: true })}
          onCreate={setCreating}
        />

        <RateCard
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
          date={draft.date}
          attempted={attempted}
        />
        <PayersCard
          value={{ payerId: draft.payerId, payers: draft.payers }}
          evaluation={payersEvaluation}
          total={evaluation.total}
          currency={currency}
          members={payerOptions}
          addable={payers}
          pickerId={FIELD_IDS.payer}
          error={errors.payer}
          absent={payersAbsent}
          tones={tones}
          onChange={(next: PaidBy) => patch({ payerId: next.payerId, payers: next.payers })}
        />

        {/* A refund entered on its own before linked refunds (D39) keeps its sign: shown, not
            changed here. New refunds start from Refund on a saved expense. */}
        {draft.refund ? <p className="field__hint">{t.refunds.formNote}</p> : null}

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
          scan={
            expense || scan !== undefined ? null : (
              <ScanEntry location={location} row onPark={park} />
            )
          }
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
            {t.expenses.inactiveWarning(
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
  { expense, baseVersion, scan }: { expense?: ExpenseRecord; baseVersion: number; scan?: ScanStep },
  payload: ReturnType<typeof buildExpensePayload>,
  photoOwnerId: string,
): Promise<string> {
  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  if (expense) {
    await updateExpense(who, expense.id, baseVersion, payload);
    return `/expenses/${expense.id}`;
  }
  // A scan keeps its pictures: named in the payload, stored once the expense is queued.
  const kept = scan === undefined ? null : await scan.keep(payload);
  await addExpense(who, kept?.payload ?? payload, getDb(), photoOwnerId);
  await kept?.store({ ...who, expenseId: photoOwnerId });
  parkedAdd = null;
  // The expense is queued: its photos may upload now. The expense never waits for them.
  await releaseDrafts(getDb(), photoOwnerId);
  kickUploads(ctx.groupId);
  return '/expenses';
}

/**
 * Scan from the form: the "Scan" pill in the header, or the "Scan the receipt" row on the Items
 * tab (board AddExpenseItemsNew). Both keep the form as typed. On the form of a scan, the pill
 * goes back to its Scanned receipt.
 */
function ScanEntry({
  location,
  row = false,
  onPark,
  onBack,
}: {
  location: ReturnType<typeof useLocation>;
  row?: boolean;
  onPark?: () => void;
  onBack?: () => void;
}) {
  // The scan merges the form it was opened from: this entry names it.
  const state = { ...originState(location), parkedKey: location.key };
  if (onBack !== undefined) {
    return (
      <button type="button" className="page-header__pill" onClick={onBack}>
        <ScanIcon className="icon" />
        {t.expenses.scanEntry.pill}
      </button>
    );
  }
  if (row) {
    return (
      <Link className="add-row" to={SCAN_ROUTE} state={state} onClick={onPark}>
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
        state={state}
        aria-label={t.common.scanReceipt}
        aria-describedby="scan-entry-hint"
        onClick={onPark}
      >
        <ScanIcon className="icon" />
        {t.expenses.scanEntry.pill}
      </Link>
      <span id="scan-entry-hint" className="sr-only">
        {t.expenses.scanEntry.hint}
      </span>
    </>
  );
}
