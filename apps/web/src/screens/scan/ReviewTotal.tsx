import type { ScanWarning } from '@balance/schema';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import {
  LIVE_TAX_WARNINGS,
  warningPlace,
  type FieldIssue,
  type ReviewEvaluation,
  type ReviewState,
  type WarningPlace,
} from '../../features/scan/review';
import { MoneyField } from '../expenses/fields';
import { amountMessageFor, checkTexts, structureMessage, warningText } from './review-text';
import { TotalsList } from './ReviewSections';

/*
 * The total of the receipt in the review (`ReviewView`): the printed total against the lines.
 */

const r = t.scan.review;

type Check = ReviewEvaluation['check'];
export type TotalFix = 'adjustment_line' | 'use_computed_total';

/** Warnings of the scan for one place, as plain text with a fixed sentence for each code. */
export function Warnings({
  items,
  place,
  currency,
}: {
  items: readonly ScanWarning[];
  place: WarningPlace;
  currency: string;
}) {
  // The tax and count checks are run again on every edit and shown from there.
  const shown = items.filter(
    (w) => warningPlace(w) === place && !(LIVE_TAX_WARNINGS as readonly string[]).includes(w.code),
  );
  if (shown.length === 0) return null;
  return (
    <ul className="scan-warnings">
      {shown.map((w, i) => (
        <li key={`${w.code}-${i}`} className="scan-warning">
          <span className="scan-warning__prefix">{t.scan.warningPrefix}</span>{' '}
          {warningText(w, currency)}
        </li>
      ))}
    </ul>
  );
}

/** The message under a money field, or null when it has no problem. */
export function issueText(
  issue: FieldIssue | undefined,
  kind: 'price' | 'field',
  currency: string,
): string | null {
  return issue === undefined ? null : amountMessageFor(issue, currency, kind);
}

/** Why the receipt cannot be saved as it is, apart from field problems, or null. */
export function reviewProblem(evaluation: ReviewEvaluation): string | null {
  const { structure, check } = evaluation;
  if (structure === 'RECEIPT_NO_ITEMS') return r.needLines;
  if (structure === 'RECEIPT_TOO_MANY_ITEMS') return r.tooManyLines;
  if (structure !== null) return structureMessage(structure);
  if (check !== null && check.computed <= 0) return r.needPositive;
  return null;
}

function checkClass(check: Check): string {
  if (check === null) return 'notice--warning totals-bar--bad';
  return check.kind === 'mismatch'
    ? 'notice--error totals-bar--bad'
    : 'notice--success totals-bar--ok';
}

function checkMessage(check: Check, problem: string | null, currency: string): string {
  if (check === null) return problem ?? r.fixErrors;
  if (check.kind === 'mismatch') {
    return check.difference > 0
      ? r.mismatchHigher(formatAmount(check.difference, currency))
      : r.mismatchLower(formatAmount(-check.difference, currency));
  }
  return check.kind === 'match' ? r.totalMatch(formatAmount(check.stated, currency)) : r.totalNone;
}

interface TotalSectionProps {
  state: ReviewState;
  evaluation: ReviewEvaluation;
  totalId: string;
  problem: string | null;
  fixNote: string | null;
  onTotal: (total: string) => void;
  onFix: (kind: TotalFix) => void;
}

export function TotalSection({
  state,
  evaluation,
  totalId,
  problem,
  fixNote,
  onTotal,
  onFix,
}: TotalSectionProps) {
  const { currency } = state;
  const { check, totals } = evaluation;
  const mismatch = check?.kind === 'mismatch';
  const allAgree = !mismatch && evaluation.taxWarnings.length === 0;
  return (
    <section className="card scan-card" aria-labelledby="scan-total-title">
      <h2 id="scan-total-title" className="card__title">
        {t.common.totalCheck}
      </h2>
      {totals !== null ? <TotalsList totals={totals} currency={currency} /> : null}
      <MoneyField
        id={totalId}
        label={r.total}
        unit={currency}
        hint={r.totalHint}
        value={state.total}
        onChange={onTotal}
        error={issueText(evaluation.fieldIssues.total, 'field', currency)}
      />
      <Warnings items={state.warnings} place="total" currency={currency} />
      <div
        role="status"
        id="scan-total-check"
        data-check={check === null ? 'none' : check.kind}
        className={`notice totals-bar ${checkClass(check)}`}
      >
        <span className="totals-bar__icon" aria-hidden="true">
          {check === null || mismatch ? '!' : '✓'}
        </span>
        <span>{checkMessage(check, problem, currency)}</span>
      </div>
      {check !== null ? (
        <p className="field__hint">{r.linesSum(formatAmount(check.computed, currency))}</p>
      ) : null}
      {check?.kind === 'match' && allAgree ? (
        <p role="status" className="field__hint scan-agree" data-testid="scan-checks">
          {r.checksAgree}
        </p>
      ) : null}
      <CheckWarnings state={state} evaluation={evaluation} />
      {mismatch ? <TotalFixes onFix={onFix} /> : null}
      {fixNote !== null && !mismatch ? (
        <p role="status" className="field__hint">
          {fixNote}
        </p>
      ) : null}
      {problem !== null && check !== null ? <p className="field__error">{problem}</p> : null}
    </section>
  );
}

/** The tax and count checks that do not agree with the lines. */
function CheckWarnings({
  state,
  evaluation,
}: {
  state: ReviewState;
  evaluation: ReviewEvaluation;
}) {
  const { currency } = state;
  const { totals } = evaluation;
  if (evaluation.taxWarnings.length === 0) return null;
  const facts = {
    items: totals?.itemCount ?? 0,
    printedItems: state.printedItemCount,
    savings: (totals?.coupons ?? 0) + (totals?.discount ?? 0),
  };
  return (
    <div className="stack" data-testid="scan-checks">
      <p className="field__hint">{r.checksOff}</p>
      <ul className="scan-warnings">
        {evaluation.taxWarnings.map((w, i) => (
          <li key={`${w.code}-${w.tax_code ?? ''}-${i}`} className="scan-warning">
            {checkTexts(w, currency, facts).join(' ')}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TotalFixes({ onFix }: { onFix: (kind: TotalFix) => void }) {
  return (
    <div className="stack">
      <button type="button" className="button" onClick={() => onFix('adjustment_line')}>
        {r.fixAdjustment}
      </button>
      <p className="field__hint">{r.fixAdjustmentHint}</p>
      <button
        type="button"
        className="button button--secondary"
        onClick={() => onFix('use_computed_total')}
      >
        {r.fixUseSum}
      </button>
      <p className="field__hint">{r.fixUseSumHint}</p>
    </div>
  );
}
