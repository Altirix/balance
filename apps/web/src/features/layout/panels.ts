import { matchPath } from '../../app/router';

/**
 * Screens that open as a panel on a wide window, beside the screen they came from. `side`: the
 * right column beside the page (board DesktopExpenses). `form`: a form with its own bar and footer,
 * the page 40% and the form 60% (boards DesktopAddExpense, DesktopSettleUp, DesktopEditExpense,
 * DesktopPayment, and More's pages beside the More list).
 */
export type PanelLook = 'side' | 'form';

/** A payment opened from the Expenses list (screens/balances/Payments.tsx ExpensesPayment). */
export const PAYMENT_FROM_EXPENSES = '/expenses/payments/:paymentId';

/** The scan: Read a receipt, the camera and the reading open in the New expense panel. */
export const SCAN_PANEL = '/group/scan';

/** The More tab, the page under its panels. */
const MORE = '/more';

/** More's pages that open in a panel beside it (app/routes.tsx). */
const MORE_PAGES = [
  '/more/members',
  '/more/categories',
  '/more/categories/:categoryId',
  '/more/categories/:categoryId/edit',
  '/more/presets',
  '/more/presets/:presetId',
  '/more/recurring',
  '/more/recurring/:billId',
  '/more/export',
  '/more/restore',
  '/more/import',
  '/more/account',
  '/more/who',
  '/more/pin',
  '/more/link',
  '/more/leave',
  '/more/delete',
] as const;

const PANELS: readonly { path: string; behind: string; look: PanelLook }[] = [
  { path: PAYMENT_FROM_EXPENSES, behind: '/expenses', look: 'form' },
  { path: '/group/add', behind: '/group', look: 'form' },
  { path: '/group/settle', behind: '/group', look: 'form' },
  // Until the receipt is read (features/layout/scan-panel.ts).
  { path: SCAN_PANEL, behind: '/group', look: 'form' },
  { path: '/expenses/:expenseId', behind: '/expenses', look: 'side' },
  { path: '/expenses/:expenseId/edit', behind: '/expenses', look: 'form' },
  { path: '/expenses/:expenseId/refund', behind: '/expenses', look: 'form' },
  { path: '/expenses/:expenseId/bill', behind: '/expenses', look: 'form' },
  // A member's balance and Pay, beside Balances.
  { path: '/group/member/:memberId', behind: '/group', look: 'form' },
  { path: '/group/pay', behind: '/group', look: 'form' },
  // More's pages open beside the More list; a page of a page (a category, a bill) stays in the
  // panel, with Back to its list. Print is a page of its own: it is made to be printed.
  ...MORE_PAGES.map((path) => ({ path, behind: MORE, look: 'form' as const })),
];

/** One of More's pages, which open in the panel beside the More list. */
export function isMorePage(pathname: string): boolean {
  return panelOf(pathname)?.behind === MORE;
}

/** The panel a path opens as on a wide window, or null when it is a page of its own. */
export function panelOf(pathname: string): { behind: string; look: PanelLook } | null {
  return PANELS.find((p) => matchPath(p.path, pathname) !== null) ?? null;
}
