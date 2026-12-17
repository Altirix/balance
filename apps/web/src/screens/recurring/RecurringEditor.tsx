import { BillActions } from './BillActions';
import { BillSplit } from './BillSplit';
import { REPEATS_IDS, RepeatsCard } from './RepeatsCard';
import { AMOUNT_IDS, AmountCard } from './AmountCard';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from '../../app/router';
import {
  ESTIMATE_RUNS,
  estimateOf,
  type PresetRecord,
  type ProjectionState,
  recentRunAmounts,
  type RecurringRecord,
} from '@balance/core';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import { Card, Row, Rows } from '../../components/Card';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { PageHeader } from '../../components/PageHeader';
import { recentCategories, useCategoryHistory } from '../../features/categories/history';
import { currencySymbol } from '../../features/currency/format';
import { type MemberOption, selectableMembers } from '../../features/expenses/members';
import { newPayersDraft } from '../../features/expenses/payers-draft';
import { draftFromSplit } from '../../features/expenses/split-draft';
import { type ExpenseScreenContext, useExpenseScreenContext } from '../../features/expenses/state';
import { livePresets } from '../../features/presets';
import {
  createRecurring,
  currentStep,
  draftFromRecurring,
  evaluateRecurring,
  lastPostedRun,
  newRecurringDraft,
  pastRuns,
  type PastRuns,
  previewDates,
  type RecurringDraft,
  type RecurringEvaluation,
  RecurringInvalidError,
  updateRecurring,
} from '../../features/recurring';
import { dateInZone } from '../../group/events';
import { shortDatesFor } from '../../group/format';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { DetailsCard } from '../expenses/DetailsCard';
import { FIELD_IDS } from '../expenses/expense-form-model';
import { MoneyField } from '../expenses/fields';
import { shownAmountMessage, splitProblem, titleMessage } from '../expenses/messages';
import { PayersCard } from '../expenses/PayersCard';
import { Notice } from '../../components/Notice';
import '../../styles/details-card.css';

const NO_ABSENT: ReadonlyMap<string, string | null> = new Map();
const RECENT_CATEGORIES = 3;

const IDS = {
  title: FIELD_IDS.title,
  amount: 'recurring-amount',
  currency: 'recurring-currency',
  payer: 'recurring-payer',
} as const;

/** Routes "/more/recurring/new" and "/more/recurring/:billId". */
export function RecurringEditor() {
  const { billId } = useParams();
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  if (billId === undefined || billId === 'new') return <EditorForm ctx={ctx} />;
  const record = ctx.state.recurring[billId];
  if (record === undefined || record.deleted) {
    return (
      <section aria-labelledby="screen-title" className="stack">
        <PageHeader
          title={t.recurring.form.titleEdit}
          backTo="/more/recurring"
          backLabel={t.recurring.back}
        />
        <p role="alert" className="notice notice--warning">
          {t.recurring.form.notFound}
        </p>
      </section>
    );
  }
  return <EditorForm key={record.id} ctx={ctx} bill={record} />;
}

interface EditorFormProps {
  ctx: ExpenseScreenContext;
  bill?: RecurringRecord;
}

function initialDraft(ctx: ExpenseScreenContext, bill: EditorFormProps['bill']): RecurringDraft {
  if (bill) return withPresetSplit(draftFromRecurring(bill.data), ctx.state.presets);
  const date = dateInZone(ctx.timeZone);
  const selectable = selectableMembers(ctx.state);
  const payerId = selectable.some((m) => m.id === ctx.memberId)
    ? ctx.memberId
    : (selectable[0]?.id ?? '');
  return newRecurringDraft({
    currency: ctx.currency,
    date,
    payerId,
    // A new bill's split starts with nobody: who shares a bill is picked, not assumed.
    participantIds: [],
  });
}

/** A bill split by a preset shows the preset's shares in the split card. */
function withPresetSplit(
  draft: RecurringDraft,
  presets: Readonly<Record<string, PresetRecord>>,
): RecurringDraft {
  const preset = draft.presetId === null ? undefined : presets[draft.presetId];
  if (preset === undefined || preset.deleted) return draft;
  return { ...draft, split: draftFromSplit(preset.data.split, draft.currency, {}) };
}

/**
 * Create or edit one recurring bill (sheet 01): the Add expense form (amount, Details, Paid by,
 * the split card) with a Repeats card. A preset from Preset ▾ fills the split and splits each run;
 * a change to the split makes it the bill's own.
 */
function EditorForm({ ctx, bill }: EditorFormProps) {
  const f = t.recurring.form;
  const navigate = useNavigate();
  const { state } = ctx;
  const categoryHistory = useCategoryHistory(state);
  const [draft, setDraft] = useState<RecurringDraft>(() => initialDraft(ctx, bill));
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const baseVersion = useRef(bill?.version ?? 0);
  const today = dateInZone(ctx.timeZone);

  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  const members = useMemo(() => selectableMembers(state), [state]);
  const tones = useMemo(() => memberTones(state), [state]);
  const livePresetIds = useMemo(() => livePresets(state).map((p) => p.id), [state]);
  const evaluation = useMemo(
    () => evaluateRecurring(draft, { groupMemberIds, livePresetIds }),
    [draft, groupMemberIds, livePresetIds],
  );

  const patch = (change: Partial<RecurringDraft>) => setDraft((d) => ({ ...d, ...change }));

  const errors = recurringErrors(draft, evaluation, attempted);

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(null);
    const payload = evaluation.payload;
    if (!evaluation.valid || payload === null) {
      document.getElementById(firstProblemId(evaluation))?.focus();
      return;
    }
    setBusy(true);
    const who = { groupId: ctx.groupId, memberId: ctx.memberId };
    try {
      if (bill) await updateRecurring(who, bill.id, baseVersion.current, payload);
      else await createRecurring(who, payload);
      void navigate('/more/recurring', {
        replace: true,
        state: { notice: t.recurring.saved(payload.title) },
      });
    } catch (error) {
      setFailed(failureMessage(error));
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader
        title={bill ? f.titleEdit : t.common.newRecurringBill}
        backTo="/more/recurring"
        backLabel={t.recurring.back}
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <BillAmount
          draft={draft}
          today={today}
          error={errors.amount}
          groupCurrency={ctx.currency}
          onChange={patch}
        />

        <DetailsCard
          title={draft.title}
          categoryId={draft.categoryId}
          errors={{ title: errors.title }}
          titleHint={f.descriptionHint}
          today={today}
          state={state}
          recent={recentCategories(categoryHistory, RECENT_CATEGORIES)}
          suggested={false}
          onTitle={(title) => patch({ title })}
          onCategory={(categoryId) => patch({ categoryId })}
        />

        <AmountCard
          draft={draft}
          today={today}
          state={state}
          stepsError={evaluation.stepsError}
          estimate={billEstimate(state, bill, draft, evaluation.total, today)}
          onChange={patch}
        />

        <RepeatsCard
          draft={draft}
          today={today}
          state={state}
          endError={errors.end}
          ruleError={errors.rule}
          onChange={patch}
        />

        <BillPayer
          draft={draft}
          total={evaluation.total}
          members={members}
          tones={tones}
          error={errors.payer}
          onChange={patch}
        />

        <BillSplit
          draft={draft}
          evaluation={evaluation}
          state={state}
          members={members}
          tones={tones}
          error={errors.split}
          onChange={patch}
        />

        <RunPreview rule={evaluation.rule} bill={bill} state={state} today={today} />

        <Notice tone="error" role="alert">
          {attempted && !evaluation.valid && f.fixErrors}
        </Notice>
        <Notice tone="error" role="alert">
          {failed}
        </Notice>

        <button type="submit" className="button button--block" disabled={busy}>
          {busy ? t.common.saving : f.save}
        </button>
      </form>
      {bill ? <BillActions ctx={ctx} bill={bill} /> : null}
    </section>
  );
}

/**
 * What a varying bill counts for each run: the average of its last real bills, else its amount;
 * always its amount when the estimate comes from a set amount (a Direct Debit).
 */
function billEstimate(
  state: ProjectionState,
  bill: RecurringRecord | undefined,
  draft: RecurringDraft,
  total: number | null,
  today: string,
): { amount: number | null; from: number } {
  if (draft.estimateFrom === 'amount') return { amount: total, from: 0 };
  const recent = bill === undefined ? [] : recentRunAmounts(state, bill.id, today);
  const from = Math.min(recent.length, ESTIMATE_RUNS);
  if (from === 0) return { amount: total, from };
  return { amount: estimateOf(recent, total ?? 0), from };
}

/**
 * The amount, big and centred, with the currency as a pill under it (as on Add expense). With
 * steps it edits the step in force today; a varying bill names it an estimate.
 */
function BillAmount(props: {
  draft: RecurringDraft;
  today: string;
  error: string | null;
  groupCurrency: string;
  onChange: (change: Partial<RecurringDraft>) => void;
}) {
  const { draft, onChange } = props;
  const f = t.recurring.form;
  const step = draft.amountMode === 'steps' ? currentStep(draft.steps, props.today) : null;
  const value = step === null ? draft.amount : (draft.steps[step]?.amount ?? '');
  const setValue = (amount: string) =>
    step === null
      ? onChange({ amount })
      : onChange({ steps: draft.steps.map((s, i) => (i === step ? { ...s, amount } : s)) });
  return (
    <>
      <div className="amount-hero">
        <MoneyField
          id={IDS.amount}
          hero
          label={draft.amountMode === 'varies' ? f.amountEstimate : t.common.amount}
          unit=""
          prefix={currencySymbol(draft.currency)}
          placeholder="0.00"
          value={value}
          onChange={setValue}
          error={props.error}
        />
        <CurrencyPicker
          id={IDS.currency}
          pill
          value={draft.currency}
          onChange={(currency) => onChange({ currency })}
        />
      </div>
      {draft.currency === props.groupCurrency ? null : (
        <p className="field__hint">{f.foreignHint}</p>
      )}
    </>
  );
}

/** The Paid by card with one payer: a bill stores one payer, picked in the row. */
function BillPayer(props: {
  draft: RecurringDraft;
  total: number | null;
  members: readonly MemberOption[];
  tones: ReadonlyMap<string, number>;
  error: string | null;
  onChange: (change: Partial<RecurringDraft>) => void;
}) {
  const { draft } = props;
  return (
    <PayersCard
      value={{ payerId: draft.payerId, payers: newPayersDraft() }}
      evaluation={null}
      total={props.total}
      currency={draft.currency}
      members={props.members}
      addable={props.members}
      pickerId={IDS.payer}
      error={props.error}
      absent={NO_ABSENT}
      tones={props.tones}
      single
      onChange={(next) => props.onChange({ payerId: next.payerId })}
    />
  );
}

/** The first field with a problem, in the order of the form. */
function firstProblemId(evaluation: RecurringEvaluation): string {
  const order: readonly [boolean, string][] = [
    [evaluation.amountError !== null, IDS.amount],
    [evaluation.titleError !== null, IDS.title],
    [evaluation.stepsError !== null, AMOUNT_IDS.steps],
    [evaluation.endError !== null, REPEATS_IDS.end],
    [evaluation.payerError, IDS.payer],
  ];
  return order.find(([problem]) => problem)?.[1] ?? FIELD_IDS.split;
}

/** Past runs and the next dates. */
function runNotice(
  rule: RecurringEvaluation['rule'],
  bill: RecurringRecord | undefined,
  lastPosted: string | null,
  today: string,
): { past: PastRuns | null; dates: string[] } {
  if (rule === null) return { past: null, dates: [] };
  const status = bill
    ? { paused: bill.paused, resumeFrom: bill.resumeFrom }
    : { paused: false, resumeFrom: null };
  return {
    past: pastRuns(rule, status, lastPosted, today),
    dates: previewDates(rule, lastPosted, today),
  };
}

function failureMessage(error: unknown): string {
  return error instanceof RecurringInvalidError
    ? t.recurring.issues[error.code]
    : t.common.changeNotSaved;
}

interface RecurringErrors {
  amount: string | null;
  title: string | null;
  end: string | null;
  payer: string | null;
  split: string | null;
  rule: string | null;
}

/** The messages of the form. Some show only once the person tried to save. */
function recurringErrors(
  draft: RecurringDraft,
  evaluation: RecurringEvaluation,
  attempted: boolean,
): RecurringErrors {
  const f = t.recurring.form;
  return {
    amount: shownAmountMessage(evaluation.amountError, draft.amount, attempted, draft.currency),
    title: attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null,
    end: evaluation.endError === null ? null : f.errors.endBefore,
    payer: attempted && evaluation.payerError ? f.errors.payer : null,
    split: splitErrorOf(draft, evaluation, attempted),
    rule: evaluation.ruleError !== null ? t.recurring.issues[evaluation.ruleError] : null,
  };
}

function splitErrorOf(
  draft: RecurringDraft,
  evaluation: RecurringEvaluation,
  attempted: boolean,
): string | null {
  const f = t.recurring.form;
  if (draft.presetId !== null) return evaluation.presetError ? f.errors.preset : null;
  if (evaluation.total === null) return attempted ? f.errors.needAmount : null;
  // A new bill starts with nobody: that is no problem until Save.
  if (draft.split.included.length === 0 && !attempted) return null;
  return splitProblem(evaluation.split, draft.currency);
}

interface RunPreviewProps {
  /** The bill's schedule, or null while its dates are not valid. */
  rule: RecurringEvaluation['rule'];
  bill: RecurringRecord | undefined;
  state: ProjectionState;
  today: string;
}

/** Runs that post at once, and the next dates of the bill, from core and the draft as it is now. */
function RunPreview({ rule, bill, state, today }: RunPreviewProps) {
  const f = t.recurring.form;
  const lastPosted = bill ? lastPostedRun(state, bill.id) : null;
  const { past, dates } = useMemo(
    () => runNotice(rule, bill, lastPosted, today),
    [rule, bill, lastPosted, today],
  );
  const day = shortDatesFor(dates, today);
  return (
    <>
      {past !== null && past.count > 0 ? (
        <Notice role="status" id="recurring-past">
          {f.past(past.count)}
          {past.capped ? ` ${f.pastCapped(MAX_RECURRING_CATCH_UP)}` : ''}
        </Notice>
      ) : null}
      {rule !== null ? (
        <Card id="recurring-preview-title" title={f.previewHeading}>
          <Rows label={f.previewLabel}>
            {dates.length === 0 ? (
              <Row label={f.previewNone} />
            ) : (
              dates.map((d) => <Row key={d} label={day(d)} />)
            )}
          </Rows>
        </Card>
      ) : null}
    </>
  );
}
