import { matchPath } from '../../app/router';

/**
 * Screens that open as a panel on a wide window, over the screen they came from. `modal`: a
 * panel on the right over a dimmed page, closed with × (boards DesktopAddExpense,
 * DesktopSettleUp; Edit expense follows Add expense). `side`: the right column beside the page (board DesktopExpenses).
 */
export type PanelLook = 'modal' | 'side';

const PANELS: readonly { path: string; behind: string; look: PanelLook }[] = [
  { path: '/group/add', behind: '/group', look: 'modal' },
  { path: '/group/settle', behind: '/group', look: 'modal' },
  { path: '/expenses/:expenseId', behind: '/expenses', look: 'side' },
  { path: '/expenses/:expenseId/edit', behind: '/expenses', look: 'modal' },
];

/** The panel a path opens as on a wide window, or null when it is a page of its own. */
export function panelOf(pathname: string): { behind: string; look: PanelLook } | null {
  return PANELS.find((p) => matchPath(p.path, pathname) !== null) ?? null;
}
