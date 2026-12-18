import { matchPath } from '../../app/router';
import { PAYMENT_FROM_EXPENSES } from '../../features/layout/panels';

/*
 * On a wide window an expense or payment opens in a panel beside the Expenses list, from the list
 * itself or from another screen (Activity's "Open expense", Balances' Recently). Its row is marked
 * as the current one: it comes into view and flashes once (styles/expenses.css), so the eye finds
 * it at once. Nothing is kept: the mark follows the address.
 */

/** Panels beside the list that show one of its rows (features/layout/panels.ts). */
const OPEN_ROW_PATHS: readonly { path: string; param: string }[] = [
  { path: PAYMENT_FROM_EXPENSES, param: 'paymentId' },
  { path: '/expenses/:expenseId', param: 'expenseId' },
  { path: '/expenses/:expenseId/edit', param: 'expenseId' },
];

/** The id of the list row open in the panel at `pathname`, or null. */
export function openRowId(pathname: string): string | null {
  for (const { path, param } of OPEN_ROW_PATHS) {
    const match = matchPath(path, pathname);
    if (match !== null) return match.params[param] ?? null;
  }
  return null;
}

/**
 * Draws more rows when the open row is past the ones drawn (an old expense opened from Activity
 * sits far down the list): whole pages, up to it. Runs while rendering, so the row is there at once.
 */
export function reachOpenRow(
  openId: string | null,
  rows: readonly { id: string }[],
  drawn: { limit: number; setLimit: (limit: number) => void; step: number },
) {
  const index = openId === null ? -1 : rows.findIndex((r) => r.id === openId);
  if (index >= drawn.limit) drawn.setLimit(Math.ceil((index + 1) / drawn.step) * drawn.step);
}

/**
 * The ref of the open row's list item: scrolls the row into view when it comes to be the open
 * one. A row already in full view stays put (a row tapped in the list); the row's scroll margin
 * (styles/expenses.css) keeps it clear of the header and the window's edge.
 */
export function bringIntoView(item: HTMLElement | null) {
  if (item === null) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  item.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
}
