import { matchPath } from './router';

/**
 * Screens that open as a panel beside the screen they came from, on a wide window. `side`: the
 * right column (board DesktopExpenses). `form`: a form with its own bar and footer, page 40% and
 * form 60% (boards DesktopAddExpense, DesktopSettleUp, DesktopPayment, More's pages).
 */
export type PanelLook = 'side' | 'form';

export const PAYMENT_FROM_EXPENSES = '/expenses/payments/:paymentId';

export const SCAN_PANEL = '/group/scan';

/** An Activity entry's change, beside the list on a wide window (board DesktopActivity). */
export const ACTIVITY_CHANGE = '/activity/:entryKey';

const MORE = '/more';

const MORE_PAGES = [
  '/more/members',
  '/more/categories',
  '/more/categories/:categoryId',
  '/more/categories/:categoryId/edit',
  '/more/presets',
  '/more/presets/:presetId',
  '/more/item-names',
  '/more/item-names/:nameId',
  '/more/recurring',
  '/more/recurring/:billId',
  '/more/export',
  '/more/restore',
  '/more/import',
  '/more/account',
  '/more/who',
  '/more/notifications',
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
  { path: ACTIVITY_CHANGE, behind: '/activity', look: 'side' },
  { path: '/expenses/:expenseId/edit', behind: '/expenses', look: 'form' },
  { path: '/expenses/:expenseId/refund', behind: '/expenses', look: 'form' },
  { path: '/expenses/:expenseId/bill', behind: '/expenses', look: 'form' },
  { path: '/group/member/:memberId', behind: '/group', look: 'form' },
  { path: '/group/pay', behind: '/group', look: 'form' },
  // A page of a page (a category, a bill) stays in the panel. Print is a page of its own.
  ...MORE_PAGES.map((path) => ({ path, behind: MORE, look: 'form' as const })),
];

export function isMorePage(pathname: string): boolean {
  return panelOf(pathname)?.behind === MORE;
}

/** The panel a path opens as on a wide window, or null when it is a page of its own. */
export function panelOf(pathname: string): { behind: string; look: PanelLook } | null {
  return PANELS.find((p) => matchPath(p.path, pathname) !== null) ?? null;
}
