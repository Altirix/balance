/** Pause after the last tap before the taps become events, in milliseconds. */
export const TAP_WINDOW_MS = 300;

/**
 * Longest time a written tap stays on top of the state while it waits to show up in it, in
 * milliseconds. It leaves at once when the state holds its event; this only stops a stuck layer.
 */
export const ECHO_MAX_MS = 5000;

/** Press time that opens the shares panel of a line, in milliseconds. */
export const LONG_PRESS_MS = 500;

/** Largest weight the shares panel offers for one member on one line. */
export const WEIGHT_UI_MAX = 99;

/** Route of the assign screen. Replace `:expenseId`. */
export const ASSIGN_ROUTE_PATTERN = '/group/expenses/:expenseId/assign';

/** Path of the assign screen of one expense. */
export function assignPath(expenseId: string): string {
  return ASSIGN_ROUTE_PATTERN.replace(':expenseId', encodeURIComponent(expenseId));
}
