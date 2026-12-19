import { BillActions } from './BillActions';
import { SaveRow } from '../../components/SaveRow';
import { BillSplit } from './BillSplit';
import { REPEATS_IDS, RepeatsCard } from './RepeatsCard';
import { AMOUNT_IDS, AmountCard } from './AmountCard';
import { useRef, useState } from 'react';
import { useNavigate, useParams } from '../../app/router';
import type { PresetRecord, ProjectionState, RecurringRecord } from '@balance/core';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import { Card, Row, Rows } from '../../components/Card';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { PageHeader } from '../../components/PageHeader';
import { useSubmit } from '../../components/useSubmit';
import { useCategoryGroups } from '../../features/categories';
import { recentCategories, useCategoryHistory } from '../../features/categories/history';
import { currencySymbol } from '../../components/money';
import { selectableMembers } from '../../features/expenses/members';
import { newPayersDraft, payersCard } from '../../features/expenses/payers-draft';
import { draftFromSplit } from '../../features/expenses/split-draft';
import { type ExpenseScreenContext, useExpenseScreenContext } from '../../features/expenses/state';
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
import { dateInZone } from '../../group/events';
import { shortDatesFor } from '../../group/format';
import { t } from '../../i18n';
import { CategoryRow } from '../../components/CategoryRow';
import { DetailsCard } from '../../components/form/DetailsCard';
import { FIELD_IDS } from '../../components/form/field-ids';
import { MoneyField } from '../../components/form/fields';
import { shownAmountMessage, splitProblem, titleMessage } from '../../components/form/messages';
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
        <Notice tone="warning" role="alert">
          {t.recurring.form.notFound}
        </Notice>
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
  // An edit saves against the version the editor opened with, so a change from elsewhere conflicts.
  const opened = useRef(bill === undefined ? undefined : { id: bill.id, version: bill.version });
  const today = dateInZone(ctx.timeZone);

  const { members, tones } = billPeople(state);
  const evaluation = evaluateRecurring(draft, {
    groupMemberIds: Object.keys(state.members),
    livePresetIds: livePresets(state).map((p) => p.id),
  });

  const patch = (change: Partial<RecurringDraft>) => setDraft((d) => ({ ...d, ...change }));

  const saving = useSubmit(recurringSaveError, () => {
    const payload = evaluation.payload;
    if (!evaluation.valid || payload === null) return firstProblemId(evaluation);
    return async () => {
      await saveRecurring(
        { groupId: ctx.groupId, memberId: ctx.memberId },
        opened.current,
        payload,
      );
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
        <BillAmount
          draft={draft}
          today={today}
          error={errors.amount}
          groupCurrency={ctx.currency}
          onChange={patch}
        />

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
          draft={draft}
          today={today}
          state={state}
          stepsError={evaluation.stepsError}
          estimate={billEstimate(state, bill, draft.estimateFrom, evaluation.total, today)}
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

        <BillSplit
          draft={draft}
          evaluation={evaluation}
          state={state}
          error={errors.split}
          onChange={patch}
        />

        <RunPreview rule={evaluation.rule} bill={bill} state={state} today={today} />

        <SaveRow
          fixErrors={attempted && !evaluation.valid ? f.fixErrors : null}
          problem={saving.problem}
          busy={saving.busy}
          label={f.save}
        />
      </form>
      {bill ? <BillActions ctx={ctx} bill={bill} /> : null}
    </section>
  );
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
  const { past, dates } = runPreview(state, rule, bill, today);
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
