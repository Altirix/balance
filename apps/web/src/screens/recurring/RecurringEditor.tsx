import { BillActions } from './BillActions';
import { type FormEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from '../../app/router';
import type { PresetRecord, ProjectionState, RecurringRecord } from '@balance/core';
import {
  type Frequency,
  MAX_RECURRING_CATCH_UP,
  MAX_TITLE_LENGTH,
  MAX_YEAR,
  MIN_YEAR,
  type SplitMethod,
} from '@balance/schema';
import { CategoryChips, CHIP_COUNT } from '../../components/CategoryChips';
import { recentCategories } from '../../features/categories/history';
import { useCategoryHistory } from '../../features/categories/history';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { PageHeader } from '../../components/PageHeader';
import { SegmentedControl } from '../../components/SegmentedControl';
import {
  defaultParticipantIds,
  initialOf,
  memberName,
  type MemberOption,
  selectableMembers,
} from '../../features/expenses/members';
import { type ExpenseScreenContext, useExpenseScreenContext } from '../../features/expenses/state';
import { livePresets, presetRows } from '../../features/presets';
import {
  createRecurring,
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
import { t } from '../../i18n';
import { Avatar, MoneyField, Notice, Switch } from '../expenses/fields';
import { SplitPanel } from '../expenses/SplitPanel';
import { FIELD_IDS } from '../expenses/expense-form-model';
import { memberTones } from '../../group/local';
import { Field } from '../../components/Field';
import { formatShortDate } from '../../group/format';
import { shownAmountMessage, splitProblem, titleMessage } from '../expenses/messages';

const NO_COUNTS: ReadonlyMap<string, number> = new Map();
const NO_ABSENT: ReadonlyMap<string, string | null> = new Map();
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
  const categoryHistory = useCategoryHistory(state);
  const [draft, setDraft] = useState<RecurringDraft>(() => initialDraft(ctx, bill));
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

  return (
    <section aria-labelledby="screen-title" className="stack recurring-form">
      <PageHeader
        title={bill ? f.titleEdit : t.common.newRecurringBill}
        backTo="/more/recurring"
        backLabel={t.recurring.back}
      />

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <div className="amount-row">
          <div className="amount-row__amount">
            <MoneyField
              id={IDS.amount}
              large
              label={t.common.amount}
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
              label={t.common.currency}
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

        <CategoryChips
          recent={recentCategories(categoryHistory, CHIP_COUNT)}
          legend={t.common.category}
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

        <Field id={IDS.anchor} label={f.anchor} hint={f.anchorHint} error={errors.anchor}>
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
        </Field>

        {draft.frequency !== 'weekly' ? (
          <Field id={IDS.day} label={f.dayOfMonth} hint={f.dayOfMonthHint} error={errors.day}>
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
          </Field>
        ) : null}

        <Field id={IDS.end} label={f.endDate} hint={f.endDateHint} error={errors.end}>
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
        </Field>

        <PresetField
          presets={presets}
          value={draft.presetId}
          onChange={(presetId) => patch({ presetId })}
        />

        {draft.presetId === null ? (
          <SplitPanel
            split={draft.split}
            evaluation={evaluation.split}
            total={evaluation.total}
            currency={draft.currency}
            members={payers}
            addable={payers.filter((m) => !draft.split.included.includes(m.id))}
            counts={NO_COUNTS}
            tones={memberTones(state)}
            absent={NO_ABSENT}
            methods={methods}
            error={errors.split}
            onChange={(split) => patch({ split })}
          />
        ) : (
          <PresetCard state={state} preset={preset} error={errors.split} />
        )}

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
            {t.common.cancel}
          </Link>
          <button type="submit" className="button" disabled={busy}>
            {busy ? t.common.saving : f.save}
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
  return order.find(([problem]) => problem)?.[1] ?? FIELD_IDS.split;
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
    ? t.recurring.issues[error.code]
    : t.common.changeNotSaved;
}

interface PayerFieldProps {
  payers: MemberOption[];
  value: string;
  error: string | null;
  onChange: (payerId: string) => void;
}

function PayerField({ payers, value, error, onChange }: PayerFieldProps) {
  return (
    <Field id={IDS.payer} label={t.common.paidBy} error={error}>
      {(aria) => (
        <select
          id={IDS.payer}
          className="input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          {...aria}
        >
          {payers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      )}
    </Field>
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
    <Field id={IDS.title} label={t.common.description} error={error}>
      {(aria) => (
        <input
          id={IDS.title}
          className="input"
          value={value}
          maxLength={MAX_TITLE_LENGTH}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value)}
          placeholder={f.descriptionHint}
          {...aria}
        />
      )}
    </Field>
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
    <Field id={IDS.preset} label={f.presetLabel}>
      {(aria) => (
        <select
          id={IDS.preset}
          className="input"
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          {...aria}
        >
          <option value="">{f.presetNone}</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.data.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/*
 * Parts of the recurring bill form (`RecurringEditor`) that only show the draft.
 */

const f = t.recurring.form;

interface RecurringErrors {
  amount: string | null;
  title: string | null;
  anchor: string | null;
  day: string | null;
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
  return {
    amount: shownAmountMessage(evaluation.amountError, draft.amount, attempted, draft.currency),
    title: attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null,
    anchor: evaluation.anchorError ? f.errors.date : null,
    day: evaluation.dayError !== null ? f.errors.day : null,
    end: endErrorOf(evaluation.endError),
    payer: attempted && evaluation.payerError ? f.errors.payer : null,
    split: splitErrorOf(draft, evaluation, attempted),
    rule: evaluation.ruleError !== null ? t.recurring.issues[evaluation.ruleError] : null,
  };
}

function endErrorOf(error: RecurringEvaluation['endError']): string | null {
  if (error === 'before') return f.errors.endBefore;
  return error === 'invalid' ? f.errors.endInvalid : null;
}

function splitErrorOf(
  draft: RecurringDraft,
  evaluation: RecurringEvaluation,
  attempted: boolean,
): string | null {
  if (draft.presetId !== null) return evaluation.presetError ? f.errors.preset : null;
  if (evaluation.total === null) return attempted ? f.errors.needAmount : null;
  return splitProblem(evaluation.split, draft.currency);
}

/** The chosen preset's shares, in place of the split card while a preset is chosen. */
function PresetCard({
  state,
  preset,
  error,
}: {
  state: ProjectionState;
  preset: PresetRecord | undefined;
  error: string | null;
}) {
  return (
    <section className="card" aria-labelledby="recurring-split-title">
      <div className="card__head">
        <h2 id="recurring-split-title" className="card__title">
          {f.splitSummary(preset?.data.name ?? '')}
        </h2>
      </div>
      {preset !== undefined ? <PresetShares state={state} preset={preset} /> : null}
      {error ? (
        <p id="recurring-split-error" className="field__error">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function MemberRow({
  state,
  memberId,
  value,
}: {
  state: ProjectionState;
  memberId: string;
  value: ReactNode;
}) {
  return (
    <li className="card__row">
      <span className="card__who">
        <Avatar letter={initialOf(memberName(state, memberId))} />
        {memberName(state, memberId)}
      </span>
      <span>{value}</span>
    </li>
  );
}

function PresetShares({ state, preset }: { state: ProjectionState; preset: PresetRecord }) {
  const percent = preset.data.split.method === 'percent';
  return (
    <>
      <p className="field__hint">{f.presetNote(preset.data.name)}</p>
      <ul className="card__rows" aria-label={f.sharesLabel}>
        {presetRows(preset).map((row) => (
          <MemberRow
            key={row.memberId}
            state={state}
            memberId={row.memberId}
            value={percent ? `${row.value}%` : row.value}
          />
        ))}
      </ul>
    </>
  );
}

interface RunPreviewProps {
  past: PastRuns | null;
  /** The next dates, or null while the bill cannot be saved. */
  dates: readonly string[] | null;
  today: string;
}

/** Runs that post at once, and the next dates of the bill. */
function RunPreview({ past, dates, today }: RunPreviewProps) {
  return (
    <>
      {past !== null && past.count > 0 ? (
        <Notice role="status" id="recurring-past">
          {f.past(past.count)}
          {past.capped ? ` ${f.pastCapped(MAX_RECURRING_CATCH_UP)}` : ''}
        </Notice>
      ) : null}
      {dates !== null ? (
        <section className="card" aria-labelledby="recurring-preview-title">
          <h2 id="recurring-preview-title" className="card__title">
            {f.previewHeading}
          </h2>
          {dates.length === 0 ? (
            <p className="field__hint">{f.previewNone}</p>
          ) : (
            <ul className="card__rows" aria-label={f.previewLabel}>
              {dates.map((d) => (
                <li key={d} className="card__row">
                  {formatShortDate(d, today)}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </>
  );
}
