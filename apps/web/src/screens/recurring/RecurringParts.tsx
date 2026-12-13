import type { ReactNode } from 'react';
import type { PresetRecord, ProjectionState } from '@balance/core';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import { formatAmount } from '../../features/currency/format';
import { initialOf, memberName } from '../../features/expenses/members';
import { presetRows } from '../../features/presets';
import type { PastRuns, RecurringDraft, RecurringEvaluation } from '../../features/recurring';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { amountMessage, splitProblem, titleMessage } from '../expenses/messages';
import { Avatar, Notice } from '../expenses/fields';
import { recurrenceIssueMessage } from './messages';

/*
 * Parts of the recurring bill form (`RecurringEditor`) that only show the draft.
 */

const f = t.recurring.form;

export interface RecurringErrors {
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
export function recurringErrors(
  draft: RecurringDraft,
  evaluation: RecurringEvaluation,
  attempted: boolean,
): RecurringErrors {
  return {
    amount: amountErrorOf(draft, evaluation, attempted),
    title: attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null,
    anchor: evaluation.anchorError ? f.errors.date : null,
    day: evaluation.dayError !== null ? f.errors.day : null,
    end: endErrorOf(evaluation.endError),
    payer: attempted && evaluation.payerError ? f.errors.payer : null,
    split: splitErrorOf(draft, evaluation, attempted),
    rule: evaluation.ruleError !== null ? recurrenceIssueMessage(evaluation.ruleError) : null,
  };
}

/** An empty amount is only an error after a save; a bad one shows while typing. */
function amountErrorOf(
  draft: RecurringDraft,
  evaluation: RecurringEvaluation,
  attempted: boolean,
): string | null {
  const issue = evaluation.amountError;
  if (issue === null) return null;
  const shown = attempted || (draft.amount.trim() !== '' && issue.error !== 'empty');
  return shown ? amountMessage(issue.error, issue.digits, draft.currency) : null;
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

interface HintedFieldProps {
  id: string;
  label: string;
  hint: string;
  error: string | null;
  /** The input, given its `aria-invalid` and `aria-describedby`. */
  children: (aria: { 'aria-invalid': true | undefined; 'aria-describedby': string }) => ReactNode;
}

/** A field with a hint below it, and its error under the hint. */
export function HintedField({ id, label, hint, error, children }: HintedFieldProps) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {children({
        'aria-invalid': error ? true : undefined,
        'aria-describedby': `${id}-hint${error ? ` ${id}-error` : ''}`,
      })}
      <p id={`${id}-hint`} className="field__hint">
        {hint}
      </p>
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface SplitCardProps {
  state: ProjectionState;
  draft: RecurringDraft;
  evaluation: RecurringEvaluation;
  preset: PresetRecord | undefined;
  buttonId: string;
  error: string | null;
  onEdit: () => void;
}

/** How the bill is split: its own split with an Edit button, or the chosen preset. */
export function SplitCard({
  state,
  draft,
  evaluation,
  preset,
  buttonId,
  error,
  onEdit,
}: SplitCardProps) {
  const own = draft.presetId === null;
  const title = own
    ? f.splitSummary(t.expenses.methods[draft.split.method])
    : f.splitSummary(preset?.data.name ?? '');
  return (
    <section className="card" aria-labelledby="recurring-split-title">
      <div className="card__head">
        <h2 id="recurring-split-title" className="card__title">
          {title}
        </h2>
        {own ? (
          <button
            id={buttonId}
            type="button"
            className="button button--secondary"
            aria-label={f.splitEditLabel}
            aria-describedby={error ? 'recurring-split-error' : undefined}
            onClick={onEdit}
          >
            {f.splitEdit}
          </button>
        ) : null}
      </div>
      {!own && preset !== undefined ? (
        <PresetShares state={state} preset={preset} />
      ) : (
        <OwnShares state={state} draft={draft} evaluation={evaluation} />
      )}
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

function OwnShares({
  state,
  draft,
  evaluation,
}: {
  state: ProjectionState;
  draft: RecurringDraft;
  evaluation: RecurringEvaluation;
}) {
  const shares = draft.presetId === null ? evaluation.split.shares : null;
  const includedNames = draft.split.included.map((id) => memberName(state, id)).join(', ');
  return (
    <>
      <p className="field__hint">
        {f.splitMembers(includedNames)} {f.splitNote}
      </p>
      {shares !== null && evaluation.total !== null ? (
        <ul className="card__rows" aria-label={f.sharesLabel}>
          {shares
            .filter((s) => s.amount !== 0)
            .map((s) => (
              <MemberRow
                key={s.member_id}
                state={state}
                memberId={s.member_id}
                value={formatAmount(s.amount, draft.currency)}
              />
            ))}
        </ul>
      ) : null}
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
export function RunPreview({ past, dates, today }: RunPreviewProps) {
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
