import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { RecurringRecord } from '@balance/core';
import {
  DEFAULT_CATEGORIES,
  MAX_RECURRING_CATCH_UP,
  MAX_TITLE_LENGTH,
  MAX_YEAR,
  MIN_YEAR,
  type Frequency,
  type SplitMethod,
} from '@balance/schema';
import { formatAmount } from '../../features/expenses/format';
import {
  defaultParticipantIds,
  initialOf,
  memberName,
  selectableMembers,
} from '../../features/expenses/members';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import type { SplitDraft } from '../../features/expenses/split-draft';
import { livePresets, presetRows } from '../../features/presets';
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
  type RecurringDraft,
} from '../../features/recurring';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { amountMessage, splitProblem, titleMessage } from '../expenses/messages';
import { Avatar, MoneyField, Notice, Switch } from '../expenses/fields';
import { SplitEditor } from '../expenses/SplitEditor';
import { recurrenceIssueMessage } from './messages';

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;
const FREQUENCIES: readonly Frequency[] = ['weekly', 'monthly', 'yearly'];
/** A bill has no Item split: a receipt does not repeat. */
const ALL_METHODS: readonly SplitMethod[] = ['equal', 'exact', 'percent', 'weight'];
/** Exact amounts cannot follow the days of a member, so pro-rata leaves Exact out. */
const PRO_RATA_METHODS: readonly SplitMethod[] = ['equal', 'percent', 'weight'];

const IDS = {
  title: 'recurring-title',
  amount: 'recurring-amount',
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
        <h1 id="screen-title">{t.recurring.form.titleEdit}</h1>
        <p role="alert" className="notice">
          {t.recurring.form.notFound}
        </p>
        <Link className="button button--secondary" to="/more/recurring">
          {t.recurring.back}
        </Link>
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
    date,
    payerId,
    participantIds: defaultParticipantIds(ctx.state, date),
  });
}

/** Create or edit one recurring bill. The split editor is a second view, like Add expense. */
function EditorForm({ ctx, bill }: EditorFormProps) {
  const f = t.recurring.form;
  const navigate = useNavigate();
  const { state, currency } = ctx;
  const [draft, setDraft] = useState<RecurringDraft>(() => initialDraft(ctx, bill));
  const [view, setView] = useState<'form' | 'split'>('form');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const baseVersion = useRef(bill?.version ?? 0);
  const today = dateInZone(ctx.timeZone);

  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  const payers = useMemo(() => selectableMembers(state), [state]);
  const presets = useMemo(() => livePresets(state), [state]);
  const livePresetIds = useMemo(() => presets.map((p) => p.id), [presets]);
  const evaluation = useMemo(
    () => evaluateRecurring(draft, { currency, groupMemberIds, livePresetIds }),
    [draft, currency, groupMemberIds, livePresetIds],
  );

  const patch = (change: Partial<RecurringDraft>) => setDraft((d) => ({ ...d, ...change }));
  const preset = draft.presetId === null ? undefined : state.presets[draft.presetId];

  // Past runs and the next dates come from core, from the draft as it is now.
  const lastPosted = bill ? lastPostedRun(state, bill.id) : null;
  const notice = useMemo(() => {
    const payload = evaluation.payload;
    if (payload === null) return { past: null, dates: [] as string[] };
    const status = bill
      ? { paused: bill.paused, resumeFrom: bill.resumeFrom }
      : { paused: false, resumeFrom: null };
    return {
      past: pastRuns(payload, status, lastPosted, today),
      dates: previewDates(payload, lastPosted, today),
    };
  }, [evaluation.payload, bill, lastPosted, today]);

  const amountError =
    evaluation.amountError &&
    (attempted || draft.amount.trim() !== '') &&
    (attempted || evaluation.amountError.error !== 'empty')
      ? amountMessage(evaluation.amountError.error, evaluation.amountError.digits, currency)
      : null;
  const titleError =
    attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null;
  const anchorError = evaluation.anchorError ? f.errors.date : null;
  const dayError = evaluation.dayError !== null ? f.errors.day : null;
  const endError =
    evaluation.endError === 'before'
      ? f.errors.endBefore
      : evaluation.endError === 'invalid'
        ? f.errors.endInvalid
        : null;
  const payerError = attempted && evaluation.payerError ? f.errors.payer : null;
  const splitError =
    draft.presetId !== null
      ? evaluation.presetError
        ? f.errors.preset
        : null
      : evaluation.total === null
        ? attempted
          ? f.errors.needAmount
          : null
        : splitProblem(evaluation.split, currency);
  const ruleError =
    evaluation.ruleError !== null ? recurrenceIssueMessage(evaluation.ruleError) : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(null);
    const payload = evaluation.payload;
    if (!evaluation.valid || payload === null) {
      const first = evaluation.amountError
        ? IDS.amount
        : evaluation.titleError
          ? IDS.title
          : evaluation.anchorError
            ? IDS.anchor
            : evaluation.dayError
              ? IDS.day
              : evaluation.endError
                ? IDS.end
                : evaluation.payerError
                  ? IDS.payer
                  : IDS.split;
      document.getElementById(first)?.focus();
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
      setFailed(
        error instanceof RecurringInvalidError
          ? recurrenceIssueMessage(error.code)
          : t.recurring.errorFailed,
      );
      setBusy(false);
    }
  }

  const methods = draft.proRata ? PRO_RATA_METHODS : ALL_METHODS;

  if (view === 'split') {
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
        total={evaluation.total}
        refund={false}
        currency={currency}
        groupMemberIds={groupMemberIds}
        members={members}
        dateLabel={formatShortDate(draft.anchor, today)}
        payerName={memberName(state, draft.payerId)}
        methods={methods}
        membersHeading={f.splitMembersHeading}
        onApply={(split) => {
          patch({ split });
          setView('form');
        }}
        onCancel={() => setView('form')}
      />
    );
  }

  const methodLabel = t.expenses.methods[draft.split.method];
  const shares = draft.presetId === null ? evaluation.split.shares : null;
  const includedNames = draft.split.included.map((id) => memberName(state, id)).join(', ');

  return (
    <section aria-labelledby="screen-title" className="stack recurring-form">
      <div className="screen-top">
        <Link
          className="button button--secondary screen-top__back"
          to="/more/recurring"
          aria-label={t.recurring.back}
        >
          {'‹'}
        </Link>
        <h1 id="screen-title">{bill ? f.titleEdit : f.titleNew}</h1>
      </div>

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <div className="amount-row">
          <div className="amount-row__amount">
            <MoneyField
              id={IDS.amount}
              large
              label={f.amount}
              unit=""
              hint={f.amountHint}
              value={draft.amount}
              onChange={(amount) => patch({ amount })}
              error={amountError}
            />
          </div>
          <div className="field amount-row__currency">
            <label className="field__label" htmlFor="recurring-currency">
              {f.currency}
            </label>
            <select
              id="recurring-currency"
              className="input"
              disabled
              value={currency}
              aria-describedby="recurring-currency-hint"
            >
              <option value={currency}>{currency}</option>
            </select>
          </div>
        </div>
        <p id="recurring-currency-hint" className="field__hint amount-row__hint">
          {f.currencyHint}
        </p>

        <div className="field">
          <label className="field__label" htmlFor={IDS.title}>
            {f.description}
          </label>
          <input
            id={IDS.title}
            className="input"
            value={draft.title}
            maxLength={MAX_TITLE_LENGTH}
            autoComplete="off"
            onChange={(e) => patch({ title: e.target.value })}
            aria-invalid={titleError ? true : undefined}
            aria-describedby={`${IDS.title}-hint${titleError ? ` ${IDS.title}-error` : ''}`}
          />
          <p id={`${IDS.title}-hint`} className="field__hint">
            {f.descriptionHint}
          </p>
          {titleError ? (
            <p id={`${IDS.title}-error`} className="field__error">
              {titleError}
            </p>
          ) : null}
        </div>

        <div className="field">
          <label className="field__label" htmlFor={IDS.payer}>
            {f.paidBy}
          </label>
          <select
            id={IDS.payer}
            className="input"
            value={draft.payerId}
            onChange={(e) => patch({ payerId: e.target.value })}
            aria-invalid={payerError ? true : undefined}
            aria-describedby={payerError ? `${IDS.payer}-error` : undefined}
          >
            {payers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {payerError ? (
            <p id={`${IDS.payer}-error`} className="field__error">
              {payerError}
            </p>
          ) : null}
        </div>

        <fieldset className="fieldset">
          <legend className="fieldset__legend">{f.category}</legend>
          <div className="chip-row">
            {DEFAULT_CATEGORIES.map((c) => (
              <label key={c.id} className="chip chip--choice">
                <input
                  type="radio"
                  className="chip__input"
                  name="recurring-category"
                  value={c.entityId}
                  checked={draft.categoryId === c.entityId}
                  onChange={() => patch({ categoryId: c.entityId })}
                />
                <span className="chip__label">
                  <span aria-hidden="true">{c.icon}</span> {c.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="fieldset">
          <legend className="fieldset__legend">{f.frequency}</legend>
          <div className="chip-row">
            {FREQUENCIES.map((q) => (
              <label key={q} className="chip chip--choice">
                <input
                  type="radio"
                  className="chip__input"
                  name="recurring-frequency"
                  value={q}
                  checked={draft.frequency === q}
                  onChange={() => patch({ frequency: q })}
                />
                <span className="chip__label">{f.frequencies[q]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="field">
          <label className="field__label" htmlFor={IDS.anchor}>
            {f.anchor}
          </label>
          <input
            id={IDS.anchor}
            className="input"
            type="date"
            min={MIN_DATE}
            max={MAX_DATE}
            value={draft.anchor}
            onChange={(e) => patch({ anchor: e.target.value })}
            aria-invalid={anchorError ? true : undefined}
            aria-describedby={`${IDS.anchor}-hint${anchorError ? ` ${IDS.anchor}-error` : ''}`}
          />
          <p id={`${IDS.anchor}-hint`} className="field__hint">
            {f.anchorHint}
          </p>
          {anchorError ? (
            <p id={`${IDS.anchor}-error`} className="field__error">
              {anchorError}
            </p>
          ) : null}
        </div>

        {draft.frequency !== 'weekly' ? (
          <div className="field">
            <label className="field__label" htmlFor={IDS.day}>
              {f.dayOfMonth}
            </label>
            <input
              id={IDS.day}
              className="input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={draft.dayOfMonth}
              onChange={(e) => patch({ dayOfMonth: e.target.value.replace(/\D/g, '').slice(0, 2) })}
              aria-invalid={dayError ? true : undefined}
              aria-describedby={`${IDS.day}-hint${dayError ? ` ${IDS.day}-error` : ''}`}
            />
            <p id={`${IDS.day}-hint`} className="field__hint">
              {f.dayOfMonthHint}
            </p>
            {dayError ? (
              <p id={`${IDS.day}-error`} className="field__error">
                {dayError}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="field">
          <label className="field__label" htmlFor={IDS.end}>
            {f.endDate}
          </label>
          <input
            id={IDS.end}
            className="input"
            type="date"
            min={MIN_DATE}
            max={MAX_DATE}
            value={draft.endDate}
            onChange={(e) => patch({ endDate: e.target.value })}
            aria-invalid={endError ? true : undefined}
            aria-describedby={`${IDS.end}-hint${endError ? ` ${IDS.end}-error` : ''}`}
          />
          <p id={`${IDS.end}-hint`} className="field__hint">
            {f.endDateHint}
          </p>
          {endError ? (
            <p id={`${IDS.end}-error`} className="field__error">
              {endError}
            </p>
          ) : null}
        </div>

        {presets.length > 0 ? (
          <div className="field">
            <label className="field__label" htmlFor={IDS.preset}>
              {f.presetLabel}
            </label>
            <select
              id={IDS.preset}
              className="input"
              value={draft.presetId ?? ''}
              onChange={(e) => patch({ presetId: e.target.value === '' ? null : e.target.value })}
            >
              <option value="">{f.presetNone}</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.data.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <section className="card" aria-labelledby="recurring-split-title">
          <div className="card__head">
            <h2 id="recurring-split-title" className="card__title">
              {draft.presetId !== null
                ? f.splitSummary(preset?.data.name ?? '')
                : f.splitSummary(methodLabel)}
            </h2>
            {draft.presetId === null ? (
              <button
                id={IDS.split}
                type="button"
                className="button button--secondary"
                aria-label={f.splitEditLabel}
                aria-describedby={splitError ? 'recurring-split-error' : undefined}
                onClick={() => setView('split')}
              >
                {f.splitEdit}
              </button>
            ) : null}
          </div>
          {draft.presetId !== null && preset !== undefined ? (
            <>
              <p className="field__hint">{f.presetNote(preset.data.name)}</p>
              <ul className="card__rows" aria-label={f.sharesLabel}>
                {presetRows(preset).map((row) => (
                  <li key={row.memberId} className="card__row">
                    <span className="card__who">
                      <Avatar letter={initialOf(memberName(state, row.memberId))} />
                      {memberName(state, row.memberId)}
                    </span>
                    <span>
                      {preset.data.split.method === 'percent' ? `${row.value}%` : row.value}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p className="field__hint">
                {f.splitMembers(includedNames)} {f.splitNote}
              </p>
              {shares !== null && evaluation.total !== null ? (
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
              ) : null}
            </>
          )}
          {splitError ? (
            <p id="recurring-split-error" className="field__error">
              {splitError}
            </p>
          ) : null}
        </section>

        <Switch
          label={f.proRata}
          hint={f.proRataHint}
          checked={draft.proRata}
          onChange={(proRata) => patch({ proRata })}
        />
        {ruleError !== null ? (
          <p role="alert" className="field__error" id="recurring-rule-error">
            {ruleError}
          </p>
        ) : null}

        {notice.past !== null && notice.past.count > 0 ? (
          <Notice role="status" id="recurring-past">
            {f.past(notice.past.count)}
            {notice.past.capped ? ` ${f.pastCapped(MAX_RECURRING_CATCH_UP)}` : ''}
          </Notice>
        ) : null}

        {evaluation.payload !== null ? (
          <section className="card" aria-labelledby="recurring-preview-title">
            <h2 id="recurring-preview-title" className="card__title">
              {f.previewHeading}
            </h2>
            {notice.dates.length === 0 ? (
              <p className="field__hint">{f.previewNone}</p>
            ) : (
              <ul className="card__rows" aria-label={f.previewLabel}>
                {notice.dates.map((d) => (
                  <li key={d} className="card__row">
                    {formatShortDate(d, today)}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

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
    </section>
  );
}
