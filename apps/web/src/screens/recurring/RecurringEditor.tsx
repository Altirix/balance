import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { PresetRecord, RecurringRecord } from '@balance/core';
import {
  MAX_TITLE_LENGTH,
  MAX_YEAR,
  MIN_YEAR,
  type Frequency,
  type SplitMethod,
} from '@balance/schema';
import { CategoryPicker } from '../../components/CategoryPicker';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { PageHeader } from '../../components/PageHeader';
import { SegmentedControl } from '../../components/SegmentedControl';
import {
  defaultParticipantIds,
  memberName,
  selectableMembers,
  type MemberOption,
} from '../../features/expenses/members';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import type { SplitDraft } from '../../features/expenses/split-draft';
import { livePresets } from '../../features/presets';
import {
  RecurringInvalidError,
  createRecurring,
  draftFromRecurring,
  evaluateRecurring,
  lastPostedRun,
  newRecurringDraft,
  pastRuns,
  previewDates,
  updateRecurring,
  type PastRuns,
  type RecurringDraft,
  type RecurringEvaluation,
} from '../../features/recurring';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { MoneyField, Notice, Switch } from '../expenses/fields';
import { SplitEditor } from '../expenses/SplitEditor';
import { BillActions } from './BillActions';
import { recurrenceIssueMessage } from './messages';
import { HintedField } from '../../components/HintedField';
import { recurringErrors, RunPreview, SplitCard } from './RecurringParts';

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;
const FREQUENCIES: readonly Frequency[] = ['weekly', 'monthly', 'yearly'];
/** A bill has no Item split: a receipt does not repeat. */
/** Equal, Shares, Exact, as in the expense editor (D50). */
const ALL_METHODS: readonly SplitMethod[] = ['equal', 'weight', 'exact'];
/** Exact amounts cannot follow the days of a member, so pro-rata leaves Exact out. */
const PRO_RATA_METHODS: readonly SplitMethod[] = ['equal', 'weight'];

const IDS = {
  title: 'recurring-title',
  amount: 'recurring-amount',
  currency: 'recurring-currency',
  payer: 'recurring-payer',
  anchor: 'recurring-anchor',
  day: 'recurring-day',
  end: 'recurring-end',
  split: 'recurring-split-edit',
  preset: 'recurring-preset',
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
  if (bill) return draftFromRecurring(bill.data);
  const date = dateInZone(ctx.timeZone);
  const selectable = selectableMembers(ctx.state);
  const payerId = selectable.some((m) => m.id === ctx.memberId)
    ? ctx.memberId
    : (selectable[0]?.id ?? '');
  return newRecurringDraft({
    currency: ctx.currency,
    date,
    payerId,
    participantIds: defaultParticipantIds(ctx.state, date),
  });
}

/** Create or edit one recurring bill. The split editor is a second view, like Add expense. */
function EditorForm({ ctx, bill }: EditorFormProps) {
  const f = t.recurring.form;
  const navigate = useNavigate();
  const { state } = ctx;
  const [draft, setDraft] = useState<RecurringDraft>(() => initialDraft(ctx, bill));
  const [view, setView] = useState<'form' | 'split'>('form');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const baseVersion = useRef(bill?.version ?? 0);
  const currency = draft.currency;
  const foreign = currency !== ctx.currency;
  const today = dateInZone(ctx.timeZone);

  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  const payers = useMemo(() => selectableMembers(state), [state]);
  const presets = useMemo(() => livePresets(state), [state]);
  const livePresetIds = useMemo(() => presets.map((p) => p.id), [presets]);
  const evaluation = useMemo(
    () => evaluateRecurring(draft, { groupMemberIds, livePresetIds }),
    [draft, groupMemberIds, livePresetIds],
  );

  const patch = (change: Partial<RecurringDraft>) => setDraft((d) => ({ ...d, ...change }));
  const preset = draft.presetId === null ? undefined : state.presets[draft.presetId];

  // Past runs and the next dates come from core, from the draft as it is now.
  const lastPosted = bill ? lastPostedRun(state, bill.id) : null;
  const notice = useMemo(
    () => runNotice(evaluation.payload, bill, lastPosted, today),
    [evaluation.payload, bill, lastPosted, today],
  );

  const errors = recurringErrors(draft, evaluation, attempted);

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(null);
    const payload = evaluation.payload;
    if (!evaluation.valid || payload === null) {
      const first = firstProblemId(evaluation);
      document.getElementById(first)?.focus();
      return;
    }
    setBusy(true);
    const who = { groupId: ctx.groupId, memberId: ctx.memberId };
    try {
      await storeBill(who, bill, baseVersion.current, payload);
      void navigate('/more/recurring', {
        replace: true,
        state: { notice: t.recurring.saved(payload.title) },
      });
    } catch (error) {
      setFailed(failureMessage(error));
      setBusy(false);
    }
  }

  const methods = draft.proRata ? PRO_RATA_METHODS : ALL_METHODS;

  if (view === 'split') {
    return (
      <SplitView
        state={state}
        draft={draft}
        total={evaluation.total}
        methods={methods}
        payers={payers}
        groupMemberIds={groupMemberIds}
        today={today}
        onApply={(split) => {
          patch({ split });
          setView('form');
        }}
        onCancel={() => setView('form')}
      />
    );
  }

  return (
    <section aria-labelledby="screen-title" className="stack recurring-form">
      <PageHeader
        title={bill ? f.titleEdit : f.titleNew}
        backTo="/more/recurring"
        backLabel={t.recurring.back}
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <div className="amount-row">
          <div className="amount-row__amount">
            <MoneyField
              id={IDS.amount}
              large
              label={f.amount}
              unit=""
              hint={f.amountHint}
              hintWhen="focus"
              value={draft.amount}
              onChange={(amount) => patch({ amount })}
              error={errors.amount}
            />
          </div>
          <div className="amount-row__currency">
            <CurrencyPicker
              id={IDS.currency}
              label={f.currency}
              value={currency}
              onChange={(code) => patch({ currency: code })}
            />
          </div>
        </div>
        {foreign ? (
          <p id="recurring-currency-hint" className="field__hint amount-row__hint">
            {f.foreignHint}
          </p>
        ) : null}

        <TitleField
          value={draft.title}
          error={errors.title}
          onChange={(title) => patch({ title })}
        />

        <PayerField
          payers={payers}
          value={draft.payerId}
          error={errors.payer}
          onChange={(payerId) => patch({ payerId })}
        />

        <CategoryPicker
          legend={f.category}
          name="recurring-category"
          state={state}
          value={draft.categoryId}
          onChange={(categoryId) => patch({ categoryId })}
        />

        <SegmentedControl<Frequency>
          name="recurring-frequency"
          legend={f.frequency}
          options={FREQUENCIES.map((q) => ({ value: q, label: f.frequencies[q] }))}
          value={draft.frequency}
          onChange={(frequency) => patch({ frequency })}
        />

        <HintedField id={IDS.anchor} label={f.anchor} hint={f.anchorHint} error={errors.anchor}>
          {(aria) => (
            <input
              id={IDS.anchor}
              className="input"
              type="date"
              min={MIN_DATE}
              max={MAX_DATE}
              value={draft.anchor}
              onChange={(e) => patch({ anchor: e.target.value })}
              {...aria}
            />
          )}
        </HintedField>

        {draft.frequency !== 'weekly' ? (
          <HintedField id={IDS.day} label={f.dayOfMonth} hint={f.dayOfMonthHint} error={errors.day}>
            {(aria) => (
              <input
                id={IDS.day}
                className="input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={draft.dayOfMonth}
                onChange={(e) =>
                  patch({ dayOfMonth: e.target.value.replace(/\D/g, '').slice(0, 2) })
                }
                {...aria}
              />
            )}
          </HintedField>
        ) : null}

        <HintedField id={IDS.end} label={f.endDate} hint={f.endDateHint} error={errors.end}>
          {(aria) => (
            <input
              id={IDS.end}
              className="input"
              type="date"
              min={MIN_DATE}
              max={MAX_DATE}
              value={draft.endDate}
              onChange={(e) => patch({ endDate: e.target.value })}
              {...aria}
            />
          )}
        </HintedField>

        <PresetField
          presets={presets}
          value={draft.presetId}
          onChange={(presetId) => patch({ presetId })}
        />

        <SplitCard
          state={state}
          draft={draft}
          evaluation={evaluation}
          preset={preset}
          buttonId={IDS.split}
          error={errors.split}
          onEdit={() => setView('split')}
        />

        <Switch
          label={f.proRata}
          hint={f.proRataHint}
          hintWhen="focus"
          checked={draft.proRata}
          onChange={(proRata) => patch({ proRata })}
        />
        {errors.rule !== null ? (
          <p role="alert" className="field__error" id="recurring-rule-error">
            {errors.rule}
          </p>
        ) : null}

        <RunPreview
          past={notice.past}
          dates={evaluation.payload === null ? null : notice.dates}
          today={today}
        />

        {attempted && !evaluation.valid ? (
          <Notice tone="error" role="alert">
            {f.fixErrors}
          </Notice>
        ) : null}
        {failed ? (
          <Notice tone="error" role="alert">
            {failed}
          </Notice>
        ) : null}

        <div className="button-row button-row--end">
          <Link className="button button--secondary" to="/more/recurring">
            {f.cancel}
          </Link>
          <button type="submit" className="button" disabled={busy}>
            {busy ? f.saving : f.save}
          </button>
        </div>
      </form>
      {bill ? <BillActions ctx={ctx} bill={bill} /> : null}
    </section>
  );
}

/** The first field with a problem, in the order of the form. */
function firstProblemId(evaluation: RecurringEvaluation): string {
  const order: readonly [boolean, string][] = [
    [evaluation.amountError !== null, IDS.amount],
    [evaluation.titleError !== null, IDS.title],
    [evaluation.anchorError, IDS.anchor],
    [evaluation.dayError !== null, IDS.day],
    [evaluation.endError !== null, IDS.end],
    [evaluation.payerError, IDS.payer],
  ];
  return order.find(([problem]) => problem)?.[1] ?? IDS.split;
}

/** Past runs and the next dates come from core, from the draft as it is now. */
function runNotice(
  payload: RecurringEvaluation['payload'],
  bill: RecurringRecord | undefined,
  lastPosted: string | null,
  today: string,
): { past: PastRuns | null; dates: string[] } {
  if (payload === null) return { past: null, dates: [] };
  const status = bill
    ? { paused: bill.paused, resumeFrom: bill.resumeFrom }
    : { paused: false, resumeFrom: null };
  return {
    past: pastRuns(payload, status, lastPosted, today),
    dates: previewDates(payload, lastPosted, today),
  };
}

interface SplitViewProps {
  state: ExpenseScreenContext['state'];
  draft: RecurringDraft;
  total: number | null;
  methods: readonly SplitMethod[];
  payers: MemberOption[];
  groupMemberIds: string[];
  today: string;
  onApply: (split: SplitDraft) => void;
  onCancel: () => void;
}

/** The split editor of the bill, a second view like in Add expense. */
function SplitView({
  state,
  draft,
  total,
  methods,
  payers,
  groupMemberIds,
  today,
  onApply,
  onCancel,
}: SplitViewProps) {
  // Pro-rata has no Exact tab, so a draft on Exact opens on Equal.
  const initial: SplitDraft = methods.includes(draft.split.method)
    ? draft.split
    : { ...draft.split, method: 'equal' };
  const wanted = new Set([...payers.map((m) => m.id)]);
  const members = [
    ...payers,
    ...draft.split.included
      .filter((id) => !wanted.has(id) && state.members[id] !== undefined)
      .map((id) => ({ id, name: memberName(state, id) })),
  ];
  return (
    <SplitEditor
      initial={initial}
      total={total}
      refund={false}
      currency={draft.currency}
      groupMemberIds={groupMemberIds}
      members={members}
      dateLabel={formatShortDate(draft.anchor, today)}
      payerName={memberName(state, draft.payerId)}
      methods={methods}
      membersHeading={t.recurring.form.splitMembersHeading}
      onApply={onApply}
      onCancel={onCancel}
    />
  );
}

type Who = Parameters<typeof createRecurring>[0];
type Payload = NonNullable<RecurringEvaluation['payload']>;

/** Creates the bill, or updates it from the version the form opened with. */
async function storeBill(
  who: Who,
  bill: RecurringRecord | undefined,
  baseVersion: number,
  payload: Payload,
): Promise<void> {
  if (bill) await updateRecurring(who, bill.id, baseVersion, payload);
  else await createRecurring(who, payload);
}

function failureMessage(error: unknown): string {
  return error instanceof RecurringInvalidError
    ? recurrenceIssueMessage(error.code)
    : t.recurring.errorFailed;
}

interface PayerFieldProps {
  payers: MemberOption[];
  value: string;
  error: string | null;
  onChange: (payerId: string) => void;
}

function PayerField({ payers, value, error, onChange }: PayerFieldProps) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={IDS.payer}>
        {t.recurring.form.paidBy}
      </label>
      <select
        id={IDS.payer}
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${IDS.payer}-error` : undefined}
      >
        {payers.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      {error ? (
        <p id={`${IDS.payer}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function TitleField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | null;
  onChange: (title: string) => void;
}) {
  const f = t.recurring.form;
  return (
    <div className="field">
      <label className="field__label" htmlFor={IDS.title}>
        {f.description}
      </label>
      <input
        id={IDS.title}
        className="input"
        value={value}
        maxLength={MAX_TITLE_LENGTH}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        placeholder={f.descriptionHint}
        aria-describedby={error ? `${IDS.title}-error` : undefined}
      />
      {error ? (
        <p id={`${IDS.title}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** "Split like a preset": shown only when the group has presets. */
function PresetField({
  presets,
  value,
  onChange,
}: {
  presets: readonly PresetRecord[];
  value: string | null;
  onChange: (presetId: string | null) => void;
}) {
  const f = t.recurring.form;
  if (presets.length === 0) return null;
  return (
    <div className="field">
      <label className="field__label" htmlFor={IDS.preset}>
        {f.presetLabel}
      </label>
      <select
        id={IDS.preset}
        className="input"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
      >
        <option value="">{f.presetNone}</option>
        {presets.map((p) => (
          <option key={p.id} value={p.id}>
            {p.data.name}
          </option>
        ))}
      </select>
    </div>
  );
}
