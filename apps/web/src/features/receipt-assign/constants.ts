/** Pause after the last tap before the taps become events. */
export const TAP_WINDOW_MS = 300;
/** Longest time a written tap stays on top of the state: only stops a stuck layer. */
export const ECHO_MAX_MS = 5000;
export const WEIGHT_UI_MAX = 99;
export const ASSIGN_ROUTE_PATTERN = '/expenses/:expenseId/assign';

export function assignPath(expenseId: string): string {
  return ASSIGN_ROUTE_PATTERN.replace(':expenseId', encodeURIComponent(expenseId));
}
