import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { navigateUp, originState } from '../../features/navigation/up';
import type { ExpenseRecord } from '@balance/core';
import {
  IsoDate,
  MAX_PRESET_NAME_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_YEAR,
  MIN_YEAR,
  newId,
  type PresetSplit,
} from '@balance/schema';
import { getDb } from '../../db/schema';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { CategoryPicker } from '../../components/CategoryPicker';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { loadLastCurrency, saveLastCurrency } from '../../features/currency/last';
import { baseTotalOf } from '../../features/currency/rate-text';
import { useDraftRate, type KeptRate } from '../../features/currency/use-rate';
import { dateInZone } from '../../group/events';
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
  inactiveOnDate,
  initialOf,
  membersForSplit,
  memberName,
  selectableMembers,
} from '../../features/expenses/members';
import {
  enterSeveral,
  leadPayer,
  newPayersDraft,
  type PayersDraft,
} from '../../features/expenses/payers-draft';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { namesByAmount } from '../../features/expenses/view';
import { Avatar, MoneyField, Notice, Switch } from './fields';
import { MoreOptions } from './MoreOptions';
import { RateSection } from './RateSection';
import { amountMessage, payersProblem, splitProblem, titleMessage } from './messages';
import { PayersField } from './PayersField';
import { SplitEditor } from './SplitEditor';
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
import { PresetPicker } from '../presets/PresetPicker';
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

/** Route "/expenses/:expenseId/edit". */
export function EditExpense() {
  const { expenseId = '' } = useParams();
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  const record = ctx.state.expenses[expenseId];
  if (record === undefined || record.deleted) return <NotFound />;
  return <ExpenseForm key={record.id} ctx={ctx} expense={record} />;
}

interface ExpenseFormProps {
  ctx: ExpenseScreenContext;
  /** The saved expense when editing. */
  expense?: ExpenseRecord;
}

/** First and last date the date field accepts (same range as the schema). */
const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

const FIELD_IDS = {
  amount: 'expense-amount',
  title: 'expense-title',
  date: 'expense-date',
  payer: 'expense-payer',
  split: 'expense-split-edit',
  currency: 'expense-currency',
  rate: 'expense-rate',
} as const;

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

/** Add or edit expense (wireframe wf-add-expense). The split editor is a second view. */
export function ExpenseForm({ ctx, expense }: ExpenseFormProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const f = t.expenses.form;
  const [parked] = useState(() =>
    expense === undefined ? takeParked(location.key, ctx.groupId) : null,
  );
  const [draft, setDraft] = useState<ExpenseDraft>(
    () => parked?.draft ?? initialDraft(ctx, expense),
  );
  const [view, setView] = useState<'form' | 'split'>('form');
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
      expense?.data.currency ?? parked?.currency ?? loadLastCurrency(ctx.groupId) ?? baseCurrency,
  );
  const foreign = currency !== baseCurrency;
  // The own rate: kept as text. A saved manual rate opens in the field.
  const [manual, setManual] = useState(() =>
    parked !== null
      ? parked.manual
      : expense?.data.rate_source === 'manual' && expense.data.currency !== baseCurrency
        ? expense.data.rate
        : '',
  );
  const [manualOpen, setManualOpen] = useState(false);
  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  const payers = useMemo(() => selectableMembers(state), [state]);
  // The list of payers also shows a payer who is no longer selectable, so no line is lost.
  const payerOptions = useMemo(() => {
    const extra = Object.keys(draft.payers.amounts).filter(
      (id) => !payers.some((m) => m.id === id),
    );
    return [...payers, ...extra.map((id) => ({ id, name: memberName(state, id) }))];
  }, [payers, draft.payers.amounts, state]);
  const evaluation = useMemo(
    () => evaluateExpense(draft, { currency, groupMemberIds }),
    [draft, currency, groupMemberIds],
  );
  const today = dateInZone(ctx.timeZone);
  // A saved rate stays while the date and the currency stay the same.
  const kept = useMemo<KeptRate | undefined>(
    () =>
      expense === undefined || expense.data.currency === baseCurrency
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
    [expense, baseCurrency],
  );
  const rate = useDraftRate({ date: draft.date, currency, baseCurrency, manual, kept });
  const rateReady = rate.status === 'ready' ? rate : null;
  const convertible =
    rateReady === null || evaluation.total === null
      ? true
      : baseTotalOf(evaluation.total, rateReady.rate, currency, baseCurrency).ok;
  const rateBlocked = foreign && (rateReady === null || !convertible);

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
  const sharesNow = evaluation.split.shares;
  const inactiveNames = useMemo(() => {
    const payerIds = draft.payers.several ? draft.payers.included : [draft.payerId];
    const shareIds =
      sharesNow?.filter((x) => x.amount !== 0).map((x) => x.member_id) ?? draft.split.included;
    return inactiveOnDate(state, draft.date, [...payerIds, ...shareIds]).map((id) =>
      memberName(state, id),
    );
  }, [state, draft.date, draft.payers, draft.payerId, draft.split.included, sharesNow]);

  const savePreset = async (name: string, split: PresetSplit): Promise<string | null> => {
    const problem = presetNameProblem(name, state, null);
    if (problem !== null) {
      return problem === 'duplicate'
        ? t.presets.form.errorDuplicate
        : problem === 'chars'
          ? t.presets.form.errorChars
          : t.presets.form.errorName(MAX_PRESET_NAME_LENGTH);
    }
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
      const next = { ...d, ...change };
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

  const setSeveral = (several: boolean) => {
    if (several) {
      patch({ payers: enterSeveral(draft.payerId, evaluation.total, currency) });
      return;
    }
    // Back to one payer: the payer who paid most gets the whole amount.
    patch({
      payerId: leadPayer(draft.payers, currency) ?? draft.payerId,
      payers: newPayersDraft(),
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

  const applySplit = (split: SplitDraft, receiptTotal: number | null) => {
    setDraft((d) => ({
      ...d,
      split,
      splitTouched: true,
      // A change of the split by hand stops the preset from filling it again.
      presetEdited: d.presetEdited || JSON.stringify(split) !== JSON.stringify(d.split),
      // The Item method sets the amount to the receipt total (I14).
      ...(receiptTotal === null
        ? {}
        : { amount: amountToInputText(receiptTotal, currency), refund: false }),
    }));
    setView('form');
  };

  const amountError =
    evaluation.amountError &&
    (attempted || draft.amount.trim() !== '') &&
    (attempted || evaluation.amountError.error !== 'empty')
      ? amountMessage(evaluation.amountError.error, evaluation.amountError.digits, currency)
      : null;
  const titleError =
    attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null;
  const dateError = attempted && evaluation.dateError ? f.errors.date : null;
  const payerError = attempted && evaluation.payerError ? f.errors.payer : null;
  const payersEvaluation = evaluation.payers;
  const payersReason =
    payersEvaluation !== null && evaluation.total !== null && !payersEvaluation.valid
      ? payersProblem(payersEvaluation, currency, true)
      : null;
  const splitError =
    evaluation.total !== null || draft.split.method === 'item'
      ? splitProblem(evaluation.split, currency)
      : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(false);
    if (rateBlocked && evaluation.valid) {
      document.getElementById(`${FIELD_IDS.rate}-own`)?.focus();
      return;
    }
    if (!evaluation.valid) {
      const first = evaluation.amountError
        ? FIELD_IDS.amount
        : evaluation.titleError
          ? FIELD_IDS.title
          : evaluation.dateError
            ? FIELD_IDS.date
            : evaluation.payerError
              ? FIELD_IDS.payer
              : FIELD_IDS.split;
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
      const who = { groupId: ctx.groupId, memberId: ctx.memberId };
      if (expense) {
        await updateExpense(who, expense.id, baseVersion.current, payload);
        saveLastCurrency(ctx.groupId, currency);
        navigateUp(navigate, `/expenses/${expense.id}`);
      } else {
        await addExpense(who, payload, getDb(), photoOwnerId);
        parkedAdd = null;
        // The expense is queued: its photos may upload now. The expense never waits for them.
        await releaseDrafts(getDb(), photoOwnerId);
        kickUploads(ctx.groupId);
        saveLastCurrency(ctx.groupId, currency);
        navigateUp(navigate, '/expenses');
      }
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  if (view === 'split') {
    const alsoIds = draft.split.included;
    return (
      <SplitEditor
        initial={draft.split}
        total={evaluation.total}
        refund={draft.refund}
        currency={currency}
        groupMemberIds={groupMemberIds}
        members={membersForSplit(state, draft.date, alsoIds)}
        dateLabel={formatShortDate(draft.date, today)}
        payerName={
          payersEvaluation === null
            ? memberName(state, draft.payerId)
            : f.payers.names(namesByAmount(state, payersEvaluation.amounts))
        }
        onApply={applySplit}
        onCancel={() => setView('form')}
        onSavePreset={savePreset}
      />
    );
  }

  const shares = evaluation.split.shares;
  const severalCount =
    draft.payers.entry === 'equal'
      ? draft.payers.included.length
      : Object.values(draft.payers.amounts).filter((v) => v.trim() !== '').length;
  const methodLabel = t.expenses.methods[draft.split.method];

  const dateField = (
    <div className="field">
      <label className="field__label" htmlFor={FIELD_IDS.date}>
        {f.date}
      </label>
      <input
        id={FIELD_IDS.date}
        className="input"
        type="date"
        min={MIN_DATE}
        max={MAX_DATE}
        value={draft.date}
        onChange={(e) => changeDate(e.target.value)}
        aria-invalid={dateError ? true : undefined}
        aria-describedby={dateError ? `${FIELD_IDS.date}-error` : undefined}
      />
      {dateError ? (
        <p id={`${FIELD_IDS.date}-error`} className="field__error">
          {dateError}
        </p>
      ) : null}
    </div>
  );

  return (
    <section aria-labelledby="screen-title">
      <PageHeader
        title={expense ? f.titleEdit : f.titleAdd}
        backLabel={t.expenses.common.back}
        backTo={expense ? `/expenses/${expense.id}` : '/expenses'}
        action={
          expense ? undefined : (
            <>
              <Link
                className="button button--secondary page-header__button"
                to={SCAN_ROUTE}
                state={originState(location)}
                aria-describedby="scan-entry-hint"
                onClick={() => {
                  parkedAdd = {
                    key: location.key,
                    groupId: ctx.groupId,
                    draft,
                    currency,
                    manual,
                    photoOwnerId,
                  };
                }}
              >
                {t.scan.entry.button}
              </Link>
              <span id="scan-entry-hint" className="sr-only">
                {t.scan.entry.hint}
              </span>
            </>
          )
        }
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <div className="amount-row">
          <div className="amount-row__amount">
            <MoneyField
              id={FIELD_IDS.amount}
              large
              label={f.amount}
              unit=""
              hint={f.amountHint}
              hintWhen="focus"
              value={draft.amount}
              onChange={(amount) => patch({ amount })}
              error={amountError}
            />
          </div>
          <div className="amount-row__currency">
            <CurrencyPicker
              id={FIELD_IDS.currency}
              label={f.currency}
              value={currency}
              onChange={changeCurrency}
            />
          </div>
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

        <div className="field">
          <label className="field__label" htmlFor={FIELD_IDS.title}>
            {f.description}
          </label>
          <input
            id={FIELD_IDS.title}
            className="input"
            value={draft.title}
            maxLength={MAX_TITLE_LENGTH}
            autoComplete="off"
            onChange={(e) => patch({ title: e.target.value })}
            aria-invalid={titleError ? true : undefined}
            placeholder={f.descriptionHint}
            aria-describedby={titleError ? `${FIELD_IDS.title}-error` : undefined}
          />
          {titleError ? (
            <p id={`${FIELD_IDS.title}-error`} className="field__error">
              {titleError}
            </p>
          ) : null}
        </div>

        {draft.payers.several ? (
          dateField
        ) : (
          <div className="two-col">
            <div className="field">
              <label className="field__label" htmlFor={FIELD_IDS.payer}>
                {f.paidBy}
              </label>
              <select
                id={FIELD_IDS.payer}
                className="input"
                value={draft.payerId}
                onChange={(e) => patch({ payerId: e.target.value })}
                aria-invalid={payerError ? true : undefined}
                aria-describedby={payerError ? `${FIELD_IDS.payer}-error` : undefined}
              >
                {payers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              {payerError ? (
                <p id={`${FIELD_IDS.payer}-error`} className="field__error">
                  {payerError}
                </p>
              ) : null}
            </div>
            {dateField}
          </div>
        )}

        <MoreOptions
          active={draft.refund || draft.payers.several}
          summary={f.optionsOn(draft.refund, draft.payers.several, severalCount)}
        >
          <Switch
            label={f.refund}
            hint={f.refundHint}
            hintWhen="focus"
            checked={draft.refund}
            onChange={(refund) => patch({ refund })}
          />
          <Switch
            label={f.payers.several}
            hint={f.payers.severalHint}
            hintWhen="focus"
            checked={draft.payers.several}
            onChange={setSeveral}
          />
        </MoreOptions>
        {payersEvaluation !== null ? (
          <PayersField
            draft={draft.payers}
            evaluation={payersEvaluation}
            total={evaluation.total}
            currency={currency}
            groupMemberIds={groupMemberIds}
            members={payerOptions}
            onChange={(next: PayersDraft) => patch({ payers: next })}
          />
        ) : null}

        <CategoryPicker
          legend={f.category}
          name="expense-category"
          memberId={ctx.memberId}
          state={state}
          value={draft.categoryId}
          onChange={(categoryId) => patch({ categoryId })}
        />

        {presets.length > 0 ? (
          <PresetPicker
            presets={presets}
            chosenId={livePreset?.id ?? null}
            edited={draft.presetEdited}
            application={application}
            dateLabel={formatShortDate(draft.date, today)}
            memberName={(id) => memberName(state, id)}
            onChoose={choosePreset}
          />
        ) : null}

        <section className="card" aria-labelledby="split-card-title">
          <div className="card__head">
            <h2 id="split-card-title" className="card__title">
              {f.splitSummary(methodLabel)}
            </h2>
            <button
              id={FIELD_IDS.split}
              type="button"
              className="button button--secondary"
              aria-label={f.splitEditLabel}
              aria-describedby={splitError ? 'split-card-error' : undefined}
              onClick={() => setView('split')}
            >
              {f.splitEdit}
            </button>
          </div>
          <p className="field__hint">
            {draft.splitTouched && !(livePreset !== undefined && !draft.presetEdited)
              ? f.splitCustomNote
              : livePreset !== undefined && !draft.presetEdited
                ? t.presets.picker.appliedNote(
                    livePreset.data.name,
                    formatShortDate(draft.date, today),
                  )
                : f.splitDefaultNote(formatShortDate(draft.date, today))}
          </p>
          {shares !== null ? (
            <ul className="card__rows" aria-label={f.sharesLabel}>
              {shares
                .filter((s) => s.amount !== 0)
                .map((s) => (
                  <li key={s.member_id} className="card__row">
                    <span className="card__who">
                      <Avatar letter={initialOf(memberName(state, s.member_id))} />
                      {memberName(state, s.member_id)}
                    </span>
                    <span>{formatAmount(s.amount, currency)}</span>
                  </li>
                ))}
            </ul>
          ) : evaluation.total === null && draft.split.method !== 'item' ? (
            <p className="field__hint">{t.expenses.split.amountNote}</p>
          ) : null}
          {splitError ? (
            <p id="split-card-error" className="field__error">
              {splitError}
            </p>
          ) : null}
        </section>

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

        {attempted && !evaluation.valid ? (
          <Notice tone="error" role="alert">
            {f.fixErrors}
          </Notice>
        ) : null}
        {failed ? (
          <Notice tone="error" role="alert">
            {f.saveFailed}
          </Notice>
        ) : null}

        {attempted && rateBlocked && evaluation.valid ? (
          <p role="alert" className="field__error">
            {t.currency.rate.saveBlocked}
          </p>
        ) : null}
        {payersReason ? (
          <p id="save-blocked" className="field__error">
            {f.payers.saveBlocked(payersReason)}
          </p>
        ) : null}
        <div className="form-actions">
          <button
            type="submit"
            className="button button--block"
            disabled={busy || payersReason !== null}
            aria-describedby={payersReason ? 'save-blocked' : undefined}
          >
            {busy ? f.saving : f.save}
          </button>
        </div>
      </form>
    </section>
  );
}
