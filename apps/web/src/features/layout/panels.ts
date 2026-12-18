import { matchPath } from '../../app/router';

/**
 * Screens that open as a panel on a wide window, beside the screen they came from. `side`: the
 * right column beside the page (board DesktopExpenses). `form`: a form with its own bar and footer,
 * the page 40% and the form 60% (boards DesktopAddExpense, DesktopSettleUp, DesktopEditExpense,
 * DesktopPayment).
 */
export type PanelLook = 'side' | 'form';

/** A payment opened from the Expenses list (screens/balances/Payments.tsx ExpensesPayment). */
export const PAYMENT_FROM_EXPENSES = '/expenses/payments/:paymentId';

/** The scan: Read a receipt, the camera and the reading open in the New expense panel. */
export const SCAN_PANEL = '/group/scan';

const PANELS: readonly { path: string; behind: string; look: PanelLook }[] = [
  { path: PAYMENT_FROM_EXPENSES, behind: '/expenses', look: 'form' },
  { path: '/group/add', behind: '/group', look: 'form' },
  { path: '/group/settle', behind: '/group', look: 'form' },
  // Until the receipt is read (features/layout/scan-panel.ts).
  { path: SCAN_PANEL, behind: '/group', look: 'form' },
  { path: '/expenses/:expenseId', behind: '/expenses', look: 'side' },
  { path: '/expenses/:expenseId/edit', behind: '/expenses', look: 'form' },
];

/** The panel a path opens as on a wide window, or null when it is a page of its own. */
export function panelOf(pathname: string): { behind: string; look: PanelLook } | null {
  return PANELS.find((p) => matchPath(p.path, pathname) !== null) ?? null;
}
