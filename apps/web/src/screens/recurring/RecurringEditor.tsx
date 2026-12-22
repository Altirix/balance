import { newPayersDraft } from '@balance/core';
import { BillActions } from './BillActions';
import { live, useRecord } from '../RecordPage';
import { SaveRow } from '../../components/SaveRow';
import { BillSplit } from './BillSplit';
import { REPEATS_IDS, RepeatsCard } from './RepeatsCard';
import { AMOUNT_IDS, AmountCard, type BillForm } from './AmountCard';
import { useRef, useState } from 'react';
import { useNavigate, useParams } from '../../app/router';
import type { ProjectionState, RecurringRecord } from '@balance/core';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import { List, Row, Rows } from '../../components/Card';
import { formatAmount } from '../../components/money';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { PageHeader } from '../../components/PageHeader';
import { useSubmit } from '../../components/useSubmit';
import { useCategoryGroups } from '../../features/categories';
import { recentCategories, useCategoryHistory } from '../../features/categories/history';
import { selectableMembers } from '../../features/expenses/data';
import type { GroupView } from '../../features/settlements/group-view';
import { payersCard } from '../../features/expenses/form';
import { draftFromSplit, splitFooter } from '../../features/expenses/split';
import { formatAmount } from '../../components/money';
import { livePresets } from '../../features/presets';
import {
  billEstimate,
  billPeople,
  currentStep,
  draftFromRecurring,
  evaluateRecurring,
  newRecurringDraft,
  type RecurringDraft,
  type RecurringEvaluation,
  recurringSaveError,
  runPreview,
  saveRecurring,
} from '../../features/recurring';
import { formatUntil, formatWeekday, shortDatesFor } from '../../group/format';
import { t } from '../../i18n';
import { CategoryRow } from '../../components/CategoryRow';
import { DetailsCard } from '../../components/form/DetailsCard';
import { FIELD_IDS } from '../../components/form/field-ids';
import { MoneyField } from '../../components/form/fields';
import { recurringErrors } from '../../components/form/messages';
import { PayersCard } from '../../components/form/PayersCard';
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
  const { billId = 'new' } = useParams();
  const { form, back } = t.recurring;
  const found = useRecord((g) => (billId === 'new' ? 'new' : live(g.state.recurring[billId])), {
    body: form.notFound,
    back: { to: '/more/recurring', label: back },
  });
  if (found.page !== undefined) return found.page;
  const { g: ctx, record } = found;
  if (record === 'new') return <EditorForm ctx={ctx} />;
  return <EditorForm key={record.id} ctx={ctx} bill={record} />;
}

interface EditorFormProps {
  ctx: GroupView;
  bill?: RecurringRecord;
}

function initialDraft(ctx: GroupView, bill: EditorFormProps['bill']): RecurringDraft {
  if (bill) {
    // A bill split by a preset shows the preset's shares in the split card.
    const draft = draftFromRecurring(bill.data);
    const preset = draft.presetId === null ? undefined : ctx.state.presets[draft.presetId];
    if (preset === undefined || preset.deleted) return draft;
    return { ...draft, split: draftFromSplit(preset.data.split, draft.currency, {}) };
  }
  const date = ctx.today;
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

/** Create or edit one recurring bill (sheet 01): the Add expense form with Amount and Repeats cards. */
function EditorForm({ ctx, bill }: EditorFormProps) {
  const f = t.recurring.form;
  const navigate = useNavigate();
  const { state } = ctx;
  const categoryHistory = useCategoryHistory(state);
  const [draft, setDraft] = useState<RecurringDraft>(() => initialDraft(ctx, bill));
  // An edit saves against the version the editor opened with, so a change from elsewhere conflicts.
  const opened = useRef(bill === undefined ? undefined : { id: bill.id, version: bill.version });
  const today = ctx.today;

  const { members, tones } = billPeople(state);
  const evaluation = evaluateRecurring(draft, {
    groupMemberIds: Object.keys(state.members),
    livePresetIds: livePresets(state).map((p) => p.id),
  });

  const patch = (change: Partial<RecurringDraft>) => setDraft((d) => ({ ...d, ...change }));
  const form: BillForm = { draft, today, state, onChange: patch };

  const saving = useSubmit(recurringSaveError, () => {
    const payload = evaluation.payload;
    if (!evaluation.valid || payload === null) return firstProblemId(evaluation);
    return async () => {
      await saveRecurring(ctx.who, opened.current, payload);
      await navigate('/more/recurring', {
        replace: true,
        state: { notice: t.recurring.saved(payload.title) },
      });
    };
  });
  const { attempted } = saving;
  const errors = recurringErrors(draft, evaluation, attempted);
  const categories = useCategoryGroups(state, draft.categoryId);

  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader
        title={bill ? f.titleEdit : t.common.newRecurringBill}
        backTo="/more/recurring"
        backLabel={t.recurring.back}
      />

      <form className="stack" onSubmit={saving.onSubmit} noValidate>
        <BillAmount form={form} error={errors.amount} groupCurrency={ctx.currency} />

        <DetailsCard
          title={draft.title}
          errors={{ title: errors.title }}
          titleHint={f.descriptionHint}
          today={today}
          state={state}
          category={
            <CategoryRow
              id="expense-category"
              legend={t.common.category}
              categoryId={draft.categoryId}
              state={state}
              groups={categories}
              recent={recentCategories(categoryHistory, RECENT_CATEGORIES)}
              onCategory={(categoryId) => patch({ categoryId })}
            />
          }
          onTitle={(title) => patch({ title })}
        />

        <AmountCard
          form={form}
          stepsError={evaluation.stepsError}
          estimate={billEstimate(state, bill, draft.estimateFrom, evaluation.total, today)}
        />

        <RepeatsCard form={form} endError={errors.end} ruleError={errors.rule} />

        {/* Paid by with one payer: a bill stores one payer, picked in the row. */}
        <PayersCard
          {...payersCard({ payerId: draft.payerId, payers: newPayersDraft() }, members, (next) =>
            patch({ payerId: next.payerId }),
          )}
          evaluation={null}
          total={evaluation.total}
          currency={draft.currency}
          addable={members}
          pickerId={IDS.payer}
          error={errors.payer}
          absent={NO_ABSENT}
          tones={tones}
          single
        />

        <BillSplit form={form} evaluation={evaluation} error={errors.split} />

        <RunPreview evaluation={evaluation} draft={draft} bill={bill} state={state} today={today} />

        {bill ? <BillActions ctx={ctx} bill={bill} /> : null}

        <SaveRow
          summary={billSummary(draft, evaluation)}
          problem={saving.problem ?? (attempted && !evaluation.valid ? f.fixErrors : null)}
          busy={saving.busy}
          label={f.save}
        />
      </form>
    </section>
  );
}

/** The amount hero (as on Add expense): with steps, the step in force today. */
function BillAmount(props: { form: BillForm; error: string | null; groupCurrency: string }) {
  const { draft, today, onChange } = props.form;
  const f = t.recurring.form;
  const step = draft.amountMode === 'steps' ? currentStep(draft.steps, today) : null;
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
          label={draft.amountMode === 'varies' ? f.amountEstimate : t.common.amount}
          currency={draft.currency}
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

/** The line above Save: the split of a run, or its amount alone when days share it. */
function billSummary(draft: RecurringDraft, { split, total }: RecurringEvaluation): string {
  if (draft.proRata && total !== null && draft.split.included.length > 0)
    return t.recurring.form.byDays(formatAmount(total, draft.currency));
  const empty = draft.amountMode !== 'steps' && draft.amount.trim() === '';
  return splitFooter(draft.split, split, total, draft.currency, empty).text;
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

/** Runs that post at once, and the next runs of the bill as drafted. */
function RunPreview({
  evaluation,
  draft,
  bill,
  state,
  today,
}: {
  evaluation: RecurringEvaluation;
  draft: RecurringDraft;
  bill: RecurringRecord | undefined;
  state: ProjectionState;
  today: string;
}) {
  const f = t.recurring.form;
  const { past, runs } = runPreview(state, evaluation, draft, bill, today);
  const day = shortDatesFor(
    runs.map((run) => run.date),
    today,
  );
  return (
    <>
      {past !== null && past.count > 0 ? (
        <Notice role="status" id="recurring-past">
          {f.past(past.count)}
          {past.capped ? ` ${f.pastCapped(MAX_RECURRING_CATCH_UP)}` : ''}
        </Notice>
      ) : null}
      {evaluation.rule !== null ? (
        <List id="recurring-preview-title" title={f.previewHeading}>
          <Rows label={f.previewLabel}>
            {runs.length === 0 ? (
              <Row label={f.previewNone} />
            ) : (
              runs.map(({ date, amount }) => (
                <Row
                  key={date}
                  className="timeline-row"
                  label={`${formatWeekday(date)} ${day(date)}`}
                  sub={date === today ? f.dueNow : formatUntil(today, date)}
                >
                  {amount === null ? null : (
                    <span className="split-line__amount">
                      {formatAmount(amount, draft.currency)}
                    </span>
                  )}
                </Row>
              ))
            )}
          </Rows>
        </List>
      ) : null}
    </>
  );
}
