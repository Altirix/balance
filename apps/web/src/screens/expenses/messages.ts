import type { SplitErrorCode } from '@balance/core';
import { MAX_ITEM_LABEL_LENGTH, MAX_TITLE_LENGTH } from '@balance/schema';
import type { NameProblem } from '../../group/name-check';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { formatScaled, type AmountError } from '../../features/expenses/money-input';
import type { PayersEvaluation } from '../../features/expenses/payers-draft';
import type { SplitBalance, SplitEvaluation } from '../../features/expenses/split-draft';
import type { TitleError } from '../../features/expenses/expense-draft';

const f = t.expenses.form.errors;

/** Message for an amount field. Names the field and says what to do. */
export function amountMessage(error: AmountError, digits: number, currency: string): string {
  switch (error) {
    case 'empty':
    case 'zero':
      return f.amountEmpty;
    case 'negative':
      return f.amountNegative;
    case 'range':
      return f.amountRange;
    case 'precision':
      return f.amountPrecision(digits, currency);
    case 'invalid':
      return f.amountInvalid;
  }
}

/**
 * The message of an amount field as it shows now: an empty field only after a save, a bad
 * amount already while typing. Null when the amount is fine or not shown yet.
 */
export function shownAmountMessage(
  issue: { error: AmountError; digits: number } | null,
  text: string,
  attempted: boolean,
  currency: string,
): string | null {
  if (issue === null) return null;
  const shown = attempted || (text.trim() !== '' && issue.error !== 'empty');
  return shown ? amountMessage(issue.error, issue.digits, currency) : null;
}

export function titleMessage(error: TitleError): string {
  if (error === 'title') return f.title;
  return error === 'titleChars' ? f.titleChars : f.titleLong(MAX_TITLE_LENGTH);
}

function splitErrorMessage(code: SplitErrorCode): string {
  return t.expenses.split.errors[code];
}

/** Text of the totals bar for a balance that is not 0. Null when balanced or pending. */
function gapMessage(balance: SplitBalance, currency: string): string | null {
  const s = t.expenses.split;
  if (balance.kind === 'short' || balance.kind === 'over') {
    const short = balance.kind === 'short';
    if (balance.unit === 'percent') {
      const text = formatScaled(balance.gap, 2);
      return short ? s.shortPercent(text) : s.overPercent(text);
    }
    const text = formatAmount(balance.gap, currency);
    return short ? s.shortMoney(text) : s.overMoney(text);
  }
  return null;
}

/**
 * The progress line of a split: "£60.00 of £60.00 split", "£40.00 of £60.00 split. £20.00 to go.",
 * "105% of 100% split. 5% too much.". Null while there is nothing to compare, or for money with no
 * amount yet.
 */
export function splitProgress(
  balance: SplitBalance,
  total: number | null,
  currency: string,
): string | null {
  const s = t.expenses.split;
  const common = t.expenses.common;
  const { kind, unit, gap } = balance;
  if (kind === 'pending') return null;
  const tail = (diff: string, line: string) =>
    kind === 'short'
      ? `${line}. ${common.toGo(diff)}`
      : kind === 'over'
        ? `${line}. ${common.tooMuch(diff)}`
        : line;
  if (unit === 'percent') {
    const done = kind === 'short' ? 10000 - gap : kind === 'over' ? 10000 + gap : 10000;
    return tail(`${formatScaled(gap, 2)}%`, s.progressPercent(formatScaled(done, 2)));
  }
  if (unit !== 'money' || total === null) return null;
  const whole = Math.abs(total);
  const done = kind === 'short' ? whole - gap : kind === 'over' ? whole + gap : whole;
  return tail(
    formatAmount(gap, currency),
    s.progressMoney(formatAmount(done, currency), formatAmount(whole, currency)),
  );
}

/** The one message that explains why a split is not valid, or null. */
export function splitProblem(evaluation: SplitEvaluation, currency: string): string | null {
  const gap = gapMessage(evaluation.balance, currency);
  if (gap !== null) return gap;
  if (evaluation.error !== null) return splitErrorMessage(evaluation.error);
  return null;
}

function payerErrorMessage(code: SplitErrorCode): string {
  const known: Partial<Record<SplitErrorCode, string>> = t.expenses.form.payers.errors;
  return known[code] ?? t.expenses.form.payers.errors.PAYERS_SUM_MISMATCH;
}

/**
 * The one message that explains why the payer lines are not valid, or null. A difference to the
 * total comes first, because it is the common case and says what to do.
 */
export function payersProblem(
  evaluation: PayersEvaluation,
  currency: string,
  hasAmount: boolean,
): string | null {
  const p = t.expenses.form.payers;
  if (!hasAmount) return t.common.enterTheAmountFirst;
  if (Object.keys(evaluation.fieldErrors).length > 0) return p.fieldInvalid;
  const { kind, gap } = evaluation.balance;
  if (kind === 'short') return p.short(formatAmount(gap, currency));
  if (kind === 'over') return p.over(formatAmount(gap, currency));
  if (evaluation.error !== null) return payerErrorMessage(evaluation.error);
  return null;
}

/** Message for a receipt line name that is not accepted. */
export function itemNameMessage(problem: NameProblem): string {
  const s = t.expenses.items;
  if (problem === 'empty') return s.errorName;
  return problem === 'chars' ? s.errorNameChars : s.errorNameLong(MAX_ITEM_LABEL_LENGTH);
}
