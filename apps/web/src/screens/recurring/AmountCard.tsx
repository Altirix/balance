import { lazy, Suspense, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import { Card, Row, Rows, AddRow, Tabs } from '../../components/Card';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { CloseIcon } from '../../components/icons';
import { currencySymbol, formatAmount } from '../../features/currency/format';
import {
  type AmountMode,
  type EstimateFrom,
  currentStep,
  type RecurringDraft,
  sortSteps,
  type StepDraft,
  type StepsError,
} from '../../features/recurring';
import { shortDatesFor } from '../../group/format';
import { t } from '../../i18n';

const FormDateSheet = lazy(() => import('../../components/form/FormDateSheet'));

const MODES: readonly AmountMode[] = ['same', 'steps', 'varies'];
const SOURCES: readonly EstimateFrom[] = ['recent', 'amount'];

export const AMOUNT_IDS = {
  rows: 'recurring-amount-rows',
  steps: 'recurring-steps',
  estimate: 'recurring-estimate',
} as const;

interface AmountCardProps {
  draft: RecurringDraft;
  today: string;
  state: ProjectionState;
  stepsError: StepsError | null;
  /** The amount each run counts while the bill varies, and how many real bills give it. */
  estimate: { amount: number | null; from: number };
  onChange: (change: Partial<RecurringDraft>) => void;
}

/**
 * "Amount" of a recurring bill (16 Dec, Steps + Varies): Same / Steps / Varies tabs. Steps lists
 * the amount from each date, newest first, with the first run last; Varies shows the estimate
 * each run counts until the real bill is put in.
 */
export function AmountCard({
  draft,
  today,
  state,
  stepsError,
  estimate,
  onChange,
}: AmountCardProps) {
  const a = t.recurring.form.amount;
  const mode = draft.amountMode;
  // The step whose date sheet is open.
  const [picking, setPicking] = useState<number | null>(null);
  const picked = picking === null ? undefined : draft.steps[picking];
  return (
    <>
      {/* "Amount" on screen; "Amount changes" to screen readers, apart from the amount field. */}
      <Card
        id="recurring-amount-title"
        title={
          <>
            {a.title}
            <span className="sr-only">{a.titleMore}</span>
          </>
        }
      >
        <Tabs
          label={a.modesLabel}
          options={MODES}
          value={mode}
          name={(m) => a.modes[m]}
          tabId={(m) => `recurring-amount-${m}`}
          controls={AMOUNT_IDS.rows}
          onChange={(amountMode) => onChange({ amountMode })}
        />
        <div id={AMOUNT_IDS.rows} role="tabpanel" aria-labelledby={`recurring-amount-${mode}`}>
          {mode === 'steps' ? (
            <StepRows draft={draft} today={today} onChange={onChange} onPickDate={setPicking} />
          ) : null}
          {mode === 'varies' ? (
            <EstimateRows draft={draft} estimate={estimate} onChange={onChange} />
          ) : null}
        </div>
      </Card>
      {mode === 'varies' ? (
        <p className="card-hint">
          {draft.estimateFrom === 'amount' ? a.estimateSetHint : a.estimateHint}
        </p>
      ) : null}
      <FieldProblems
        problems={problemsOf([
          { id: AMOUNT_IDS.steps, error: stepsError === null ? null : a.errors[stepsError] },
        ])}
      />
      {picking === null || picked === undefined ? null : (
        <Suspense fallback={null}>
          <FormDateSheet
            value={picked.from}
            today={today}
            state={state}
            title={a.stepDate}
            later
            onUse={(from) => onChange({ steps: withStep(draft.steps, picking, { from }) })}
            onClose={() => setPicking(null)}
          />
        </Suspense>
      )}
    </>
  );
}

/**
 * Where the estimate of a varying bill comes from (16 Dec, Direct Debit bills): the last real bills,
 * or a set amount each run (the Direct Debit) that the real bill later trues up.
 */
function EstimateRows(props: {
  draft: RecurringDraft;
  estimate: AmountCardProps['estimate'];
  onChange: AmountCardProps['onChange'];
}) {
  const a = t.recurring.form.amount;
  const { draft, estimate } = props;
  const sub =
    draft.estimateFrom === 'amount'
      ? a.estimateSet
      : estimate.from === 0
        ? a.estimateNone
        : a.estimateFrom(estimate.from);
  return (
    <>
      <Tabs
        label={a.sourcesLabel}
        options={SOURCES}
        value={draft.estimateFrom}
        name={(s) => a.sources[s]}
        tabId={(s) => `recurring-estimate-${s}`}
        controls={AMOUNT_IDS.estimate}
        onChange={(estimateFrom) => props.onChange({ estimateFrom })}
      />
      <div
        id={AMOUNT_IDS.estimate}
        role="tabpanel"
        aria-labelledby={`recurring-estimate-${draft.estimateFrom}`}
      >
        <Rows>
          <Row label={a.estimate} sub={sub}>
            <span className="details-card__value">
              {estimate.amount === null ? '–' : formatAmount(estimate.amount, draft.currency)}
            </span>
          </Row>
        </Rows>
      </div>
    </>
  );
}

/** The steps with one changed, in date order. */
function withStep(steps: readonly StepDraft[], index: number, change: Partial<StepDraft>) {
  return sortSteps(steps.map((s, i) => (i === index ? { ...s, ...change } : s)));
}

/** The steps, newest first, then the first run; the last row adds a step from today. */
function StepRows(props: {
  draft: RecurringDraft;
  today: string;
  onChange: (change: Partial<RecurringDraft>) => void;
  /** Opens the date sheet of the step at `index`. */
  onPickDate: (index: number) => void;
}) {
  const { draft, today, onChange } = props;
  const a = t.recurring.form.amount;
  const now = currentStep(draft.steps, today);
  const setStep = (index: number, change: Partial<StepDraft>) =>
    onChange({ steps: withStep(draft.steps, index, change) });
  const add = () => {
    const from = draft.steps.some((s) => s.from === today) || today <= draft.anchor ? '' : today;
    const last = draft.steps.at(-1)?.amount ?? draft.amount;
    onChange({ steps: sortSteps([...draft.steps, { from, amount: last }]) });
  };
  const rows = draft.steps.map((step, index) => ({ step, index })).reverse();
  const dayOf = shortDatesFor([draft.anchor, ...draft.steps.map((s) => s.from)], today);
  return (
    <Rows label={a.stepsLabel}>
      {rows.map(({ step, index }) => (
        <StepRow
          key={`${index}-${step.from}`}
          id={`${AMOUNT_IDS.steps}-${index}`}
          date={step.from}
          amount={step.amount}
          sub={index === now ? a.now : undefined}
          currency={draft.currency}
          dayOf={dayOf}
          onPickDate={() => props.onPickDate(index)}
          onAmount={(amount) => setStep(index, { amount })}
          onRemove={() => onChange({ steps: draft.steps.filter((_, i) => i !== index) })}
        />
      ))}
      <StepRow
        id={AMOUNT_IDS.steps}
        date={draft.anchor}
        amount={draft.amount}
        sub={now === null ? `${a.firstRun} · ${a.now}` : a.firstRun}
        currency={draft.currency}
        dayOf={dayOf}
        onAmount={(amount) => onChange({ amount })}
      />
      <li>
        <AddRow label={a.addStep} onClick={add} />
      </li>
    </Rows>
  );
}

interface StepRowProps {
  id: string;
  /** First run of the step, or '' while not picked. */
  date: string;
  amount: string;
  sub?: string;
  currency: string;
  /** The steps' dates, with the year on all of them or none. */
  dayOf: (isoDate: string) => string;
  /** Opens the date sheet. Absent for the first run: its date is set under Repeats every. */
  onPickDate?: () => void;
  onAmount: (amount: string) => void;
  onRemove?: () => void;
}

/** "From 19 Sep 2025" (a date button on a step) and the amount typed in place. */
function StepRow(props: StepRowProps) {
  const a = t.recurring.form.amount;
  const day = props.date === '' ? '–' : props.dayOf(props.date);
  const { onPickDate } = props;
  return (
    <li className="split-line details-card__row step-row">
      <span className="split-line__who">
        {onPickDate === undefined ? (
          <span className="split-line__name">{a.from(day)}</span>
        ) : (
          <button
            id={`${props.id}-date`}
            type="button"
            className="details-card__value split-line__name step-row__date"
            aria-haspopup="dialog"
            onClick={onPickDate}
          >
            {a.from(day)}
            <span aria-hidden="true"> ▾</span>
          </button>
        )}
        {props.sub === undefined ? null : <span className="split-line__sub">{props.sub}</span>}
      </span>
      <span className="details-card__field">
        <span className="details-card__unit" aria-hidden="true">
          {currencySymbol(props.currency)}
        </span>
        <input
          id={props.id}
          className="details-card__input"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          aria-label={a.stepAmount(day)}
          value={props.amount}
          onChange={(e) => props.onAmount(e.target.value)}
        />
      </span>
      {props.onRemove === undefined ? (
        <span className="split-line__remove" aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="split-line__remove"
          aria-label={a.removeStep(day)}
          onClick={props.onRemove}
        >
          <CloseIcon className="icon" />
        </button>
      )}
    </li>
  );
}
