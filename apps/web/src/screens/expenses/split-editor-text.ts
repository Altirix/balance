import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import {
  itemNameProblem,
  type FieldKind,
  type SplitDraft,
  type SplitEvaluation,
} from '../../features/expenses/split-draft';
import { itemNameMessage, splitProblem, splitProgress } from './messages';

/*
 * What the split editor (`SplitEditor`) says: the line above the tabs, the problem that stops
 * Apply, and the totals bar. Plain functions of the draft and its evaluation.
 */

const s = t.expenses.split;

/** Why the split cannot be applied, or null. */
export function problemOf(
  draft: SplitDraft,
  evaluation: SplitEvaluation,
  total: number | null,
  currency: string,
): string | null {
  const isItem = draft.method === 'item';
  if (!isItem && total === null) return s.needAmount;
  const problem = splitProblem(evaluation, currency);
  if (problem !== null || !isItem) return problem;
  const badName = draft.items.lines.map((l) => itemNameProblem(l.name)).find((p) => p !== null);
  return badName ? itemNameMessage(badName) : null;
}

/** The line under the heading: the receipt total, or the amount and who paid. */
export function contextOf(
  evaluation: SplitEvaluation,
  isItem: boolean,
  total: number | null,
  currency: string,
  payerName: string,
): string {
  // With no item yet the receipt total is 0: show the amount of the expense instead.
  const receipt = isItem ? (evaluation.receiptTotal ?? 0) : 0;
  if (receipt > 0) return s.receiptContext(formatAmount(receipt, currency));
  return total === null ? payerName : s.context(formatAmount(total, currency), payerName);
}

/** The words of a balanced split. */
function balancedText(evaluation: SplitEvaluation, included: number): string {
  if (evaluation.method === 'equal') return s.balancedEqual(included);
  if (evaluation.method === 'item' && evaluation.receiptTotal !== null) {
    return t.expenses.items.receiptBalanced;
  }
  return evaluation.balance.unit === 'percent' ? s.balancedPercent : s.balancedWeight;
}

/** The text of the totals bar: the gap, the problem, or that the split adds up. */
export function statusTextOf(
  draft: SplitDraft,
  evaluation: SplitEvaluation,
  problem: string | null,
  idle: boolean,
  total: number | null,
  currency: string,
): string {
  if (idle) return s.itemStart;
  const line = draft.method === 'item' ? null : splitProgress(evaluation.balance, total, currency);
  const gap = evaluation.balance.kind === 'short' || evaluation.balance.kind === 'over';
  if (gap && line !== null) return line;
  return problem ?? line ?? balancedText(evaluation, draft.included.length);
}

export type BarState = 'idle' | 'ok' | 'bad';

export const BAR_LOOK: Record<BarState, { className: string; icon: string }> = {
  idle: { className: 'notice--info totals-bar--idle', icon: 'i' },
  ok: { className: 'notice--success totals-bar--ok', icon: '✓' },
  bad: { className: 'notice--error totals-bar--bad', icon: '!' },
};

export function barStateOf(idle: boolean, balanced: boolean): BarState {
  if (idle) return 'idle';
  return balanced ? 'ok' : 'bad';
}

const FIELD_ERRORS: Partial<Record<FieldKind, string>> = {
  money: s.fieldInvalidMoney,
  percent: s.fieldInvalidPercent,
  weight: s.fieldInvalidWeight,
};

/** The message of a member's field, or null. */
export function fieldErrorText(kind: FieldKind | undefined): string | null {
  return kind === undefined ? null : (FIELD_ERRORS[kind] ?? null);
}

type InputMethod = 'exact' | 'percent' | 'weight';

/** Label and unit of a member's field for a method that takes a value per member. */
export function fieldOf(
  kind: InputMethod,
  name: string,
  currency: string,
): { label: string; unit: string } {
  if (kind === 'exact') return { label: s.exactLabel(name), unit: currency };
  if (kind === 'percent') return { label: s.percentLabel(name), unit: s.unitPercent };
  return { label: s.weightLabel(name), unit: '' };
}
