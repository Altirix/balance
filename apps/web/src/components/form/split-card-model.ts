import type { SplitDraft } from '../../features/expenses/split-draft';

// The Shares numbers of the split card (board AddExpenseShares): the total and each row's percent.

/** A number of shares as typed ("1,5" is 1.5); 0 for anything that is not a number. */
export function sharesOf(text: string | undefined): number {
  const value = Number((text ?? '').trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Shares as short text: 4, 2.5. */
export function sharesText(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** The sum of the shares of the people in the split. */
export function totalShares(split: SplitDraft): number {
  return split.included.reduce((n, id) => n + sharesOf(split.weight[id]), 0);
}

/** "50%", "33.3%": a row's part of the shares. */
export function percentText(part: number, whole: number): string {
  if (whole <= 0) return '';
  return `${String(Math.round((part / whole) * 1000) / 10)}%`;
}
