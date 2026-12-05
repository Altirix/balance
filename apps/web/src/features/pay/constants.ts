/**
 * A change of the payee's payment details that is newer than this many days gets a notice on the
 * pay screen, also when the payee made it (security review T2).
 */
export const HANDLE_CHANGE_RECENT_DAYS = 30;

/** Milliseconds in one day, for the age of a handle change. */
export const HANDLE_CHANGE_DAY_MS = 86_400_000;
