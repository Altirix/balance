import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from '../../app/router';
import { navigateUp, originState } from '../../features/navigation/up';
import type { ExpenseRecord } from '@balance/core';
import { IsoDate, newId, type PresetSplit } from '@balance/schema';
import { getDb } from '../../db/schema';
import { PageHeader } from '../../components/PageHeader';
import { loadLazyCopy, t } from '../../i18n';
import { recentCategories } from '../../features/categories/history';
import { isSuggestedCategory, useCategoryHistory } from '../../features/categories/history';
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
  evaluateExpense,
  type ExpenseDraft,
} from '../../features/expenses/expense-draft';
import { amountToInputText } from '../../features/expenses/format';
import { membersForSplit, selectableMembers } from '../../features/expenses/members';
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
import { RefundedNote, SaveFooter, type SaveFailure } from './ExpenseFormParts';
import { DetailsCard } from './DetailsCard';
import { DeleteAction } from './DeleteAction';
import { PayersCard } from './PayersCard';
import { absentOn } from './absent';
import { SplitSection } from './SplitSection';
import { useFormDesk } from '../scan/form-desk';
import { type ScanStep } from './scan-step';
import {
  changeDraftDate,
  changeDraftSplit,
  chooseDraftPreset,
  clearParkedAdd,
  parkAdd,
  patchDraft,
  reapplyPreset,
  startDraft,
  takeParked,
  type DraftRules,
} from './form-draft';
import { splitFooter } from './split-card-model';

// The full split editor (behind "Add a person" and an item split's Edit) loads when first opened.
// Assign items (board ScanManual) loads when first opened.
const ItemsView = lazy(() => loadLazyCopy().then(() => import('./ItemsView')));

// "Create …" in the category sheet opens the New category page; its editor loads when first used.
const NewCategoryView = lazy(() =>
  import('./NewCategoryView').then((m) => ({ default: m.NewCategoryView })),
);
import { NotFound } from './NotFound';
import type { ItemLineDraft, SplitDraft } from '../../features/expenses/split-draft';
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
import { discardDrafts, releaseDrafts, removePhoto } from '../../features/attachments/photos';
import { kickUploads } from '../../features/attachments/queue';
import { PhotoSection, type HeldPhoto } from '../attachments/PhotoSection';
import { SCAN_ROUTE } from '../../features/scan/constants';
import { Notice } from '../../components/Notice';
import { StorageFullError } from '../../sync/storage-full';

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

/** On a wide window a scan's form sits in its desk frame, beside the receipt. */
function ScanFrame(props: {
  frame: ScanStep['frame'] | undefined;
  lines: readonly ItemLineDraft[];
  onLine: () => void;
  children: ReactNode;
}) {
  return props.frame === undefined
    ? props.children
    : props.frame(props.children, props.lines, props.onLine);
}

interface ExpenseFormProps {
  ctx: ExpenseScreenContext;
  /** The saved expense when editing. */
  expense?: ExpenseRecord;
  /** The form as the last step of a scan. */
  scan?: ScanStep;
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
  const [draft, setDraft] = useState<ExpenseDraft>(() =>
    startDraft(ctx, parked, expense, scan?.draft),
  );
  const [view, setView] = useState<'form' | 'items'>('form');
  // The name "Create …" opened the New category page with; null while the form shows.
  const [creating, setCreating] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  // Why the last save failed: null while it has not failed.
  const [failed, setFailed] = useState<SaveFailure | null>(null);
  // The version the form opened with. A later change from another device makes a conflict (D07).
  const baseVersion = useRef(expense?.version ?? 0);
  // A new expense has its ID from the start, so photos picked in the form can name their owner.
  const [photoOwnerId] = useState(() => expense?.id ?? parked?.photoOwnerId ?? newId());
  const { heldPhotos, held } = useFormPhotos(photoOwnerId);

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
  // A scan's form on a wide window: the receipt and the open item beside it (ScanFormDesk).
  const deskForm = useFormDesk(scan?.frame !== undefined);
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

  const rules: DraftRules = { state, currency, categoryHistory };
  const patch = (change: Partial<ExpenseDraft>) => setDraft((d) => patchDraft(d, change, rules));
  const changeDate = (date: string) => setDraft((d) => changeDraftDate(d, date, rules));
  const choosePreset = (id: string | null) => setDraft((d) => chooseDraftPreset(d, id, rules));
  const changeSplit = (split: SplitDraft) => setDraft((d) => changeDraftSplit(d, split));

  const changeCurrency = (code: string) => {
    if (code === currency) return;
    setCurrency(code);
    // An own rate belongs to one pair of currencies.
    setManual('');
    setManualOpen(false);
    setDraft((d) => reapplyPreset(d, { ...rules, currency: code }));
  };

  // Scan keeps the form as typed, to come back to (ScanEntry).
  const park = () =>
    parkAdd({ key: location.key, groupId: ctx.groupId, draft, currency, manual, photoOwnerId });

  const errors = expenseErrors(draft, evaluation, attempted, currency);
  const payersEvaluation = evaluation.payers;

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(null);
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
        { expense, baseVersion: baseVersion.current, scan, heldPhotos },
        payload,
        photoOwnerId,
      );
      saveLastCurrency(ctx.groupId, currency);
      scan?.onSaved();
      navigateUp(navigate, to);
    } catch (error) {
      setFailed(error instanceof StorageFullError ? 'storageFull' : 'error');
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
  const itemsProps = {
    items: draft.split.items,
    members: membersForSplit(state, draft.date, [
      ...draft.split.included,
      ...draft.split.items.lines.flatMap((l) => l.assignees),
    ]),
    tones,
    meId: ctx.memberId,
    evaluation: evaluation.split,
    total: amountFollowsItems ? null : evaluation.total,
    currency,
    peekOf: scan?.peekOf,
    desk: scan?.desk,
    stored: { groupId: ctx.groupId, state },
    presets,
  };
  if (view === 'items') {
    return (
      <Suspense fallback={null}>
        <ItemsView
          {...itemsProps}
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
  // A scan's form on a wide window gives out the items in place (board DesktopScanForm): the
  // amount follows them as they change, as Done does on a phone.
  const itemsInline = deskForm ? (
    <ItemsView
      {...itemsProps}
      inline
      onChange={(items) => {
        const split: SplitDraft = { ...draft.split, method: 'item', items };
        const receipt = evaluateExpense(
          { ...draft, split },
          { currency, groupMemberIds, openReceipt },
        ).split.receiptTotal;
        setDraft((d) => withItems(d, split, amountFollowsItems ? receipt : null, rules));
      }}
      onDone={() => undefined}
    />
  ) : undefined;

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

      <ScanFrame
        frame={scan?.frame}
        lines={draft.split.items.lines}
        onLine={lineOpener(
          deskForm,
          () => setView('items'),
          () => changeSplit({ ...draft.split, method: 'item' }),
        )}
      >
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
              value={draft.amount}
              onChange={(amount) => patch({ amount })}
              error={errors.amount}
            />
            <CurrencyPicker
              id={FIELD_IDS.currency}
              pill
              value={currency}
              onChange={changeCurrency}
            />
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
            itemsInline={itemsInline}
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
            draft
            discardOnLeave={false}
            held={held}
            coming={scan?.kept}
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
      </ScanFrame>
    </section>
  );
}

/**
 * What a tap on a read line of the receipt does besides opening its item: on a scan's form with
 * the items in place, show the Items tab; otherwise open Assign items.
 */
function lineOpener(inPlace: boolean, openItems: () => void, itemsTab: () => void) {
  return inPlace ? itemsTab : openItems;
}

/** The draft with a new item split; the amount follows a receipt total given, as Done does. */
function withItems(
  draft: ExpenseDraft,
  split: SplitDraft,
  receipt: number | null,
  rules: DraftRules,
): ExpenseDraft {
  const next = changeDraftSplit(draft, split);
  if (receipt === null || receipt <= 0) return next;
  return patchDraft(next, { amount: amountToInputText(receipt, rules.currency) }, rules);
}

/**
 * Photos picked in the form wait as drafts until Save, on a new expense and on an edit alike.
 * Leaving the form (not only its Items or New category view) drops them; saved ones are queued by
 * then. Photos of the saved expense that the member removes are held and go when it is saved.
 */
function useFormPhotos(photoOwnerId: string) {
  useEffect(
    () => () => void discardDrafts(getDb(), photoOwnerId).catch(() => undefined),
    [photoOwnerId],
  );
  const [heldPhotos, setHeldPhotos] = useState<readonly HeldPhoto[]>([]);
  const held = useMemo(
    () => ({
      ids: new Set(heldPhotos.map((p) => p.id)),
      onHold: (photo: HeldPhoto) => setHeldPhotos((was) => [...was, photo]),
    }),
    [heldPhotos],
  );
  return { heldPhotos, held };
}

/** Saves the expense and says where to go next: its detail after an edit, the list after an add. */
async function storeExpense(
  ctx: ExpenseScreenContext,
  step: {
    expense?: ExpenseRecord;
    baseVersion: number;
    scan?: ScanStep;
    heldPhotos: readonly HeldPhoto[];
  },
  payload: ReturnType<typeof buildExpensePayload>,
  photoOwnerId: string,
): Promise<string> {
  const { expense, baseVersion, scan } = step;
  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  if (expense) {
    await updateExpense(who, expense.id, baseVersion, payload);
    // The photo changes of the edit land with it: removals, then the new photos upload.
    for (const photo of step.heldPhotos) {
      await removePhoto(who, photo.id, photo.version === null ? null : { version: photo.version });
    }
    await releaseDrafts(getDb(), photoOwnerId);
    kickUploads(ctx.groupId);
    return `/expenses/${expense.id}`;
  }
  // A scan keeps its pictures: named in the payload, stored once the expense is queued.
  const kept = scan === undefined ? null : await scan.keep(payload);
  await addExpense(who, kept?.payload ?? payload, getDb(), photoOwnerId);
  await kept?.store({ ...who, expenseId: photoOwnerId });
  clearParkedAdd();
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
