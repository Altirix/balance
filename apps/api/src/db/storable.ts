import type { ClientEvent } from '@balance/schema';

/** Fixed, client-safe reason of an event that the database cannot hold. No request data in it. */
export const UNSTORABLE_REASON = 'Event holds a value that cannot be stored';

/** Earliest and latest year that Postgres `timestamptz` holds and that ISO 8601 writes in 4 digits. */
const MIN_YEAR = 1;
const MAX_YEAR = 9999;

/** True when a string can go into a Postgres text or jsonb value: no lone surrogate, no NUL. */
function textIsStorable(s: string): boolean {
  // With the u flag a valid surrogate pair is one code point, so \p{Cs} matches a lone surrogate only.
  return !s.includes('\u0000') && !/\p{Cs}/u.test(s);
}

/**
 * Checks one value of a JSON walk: false when it is text that cannot be stored, else pushes its
 * children (and checks the keys of an object).
 */
function visitJson(v: unknown, stack: unknown[]): boolean {
  if (typeof v === 'string') return textIsStorable(v);
  if (Array.isArray(v)) {
    for (const item of v as unknown[]) stack.push(item);
    return true;
  }
  if (v === null || typeof v !== 'object') return true;
  for (const [k, item] of Object.entries(v)) {
    if (!textIsStorable(k)) return false;
    stack.push(item);
  }
  return true;
}

/** Walks a JSON value with an explicit stack (no recursion limit) and checks keys and strings. */
function jsonIsStorable(root: unknown): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    if (!visitJson(stack.pop(), stack)) return false;
  }
  return true;
}

/**
 * True when every value of the event can be stored. The schema accepts some values that
 * Postgres refuses: a lone surrogate or NUL in text, and a year outside 1 to 9999 in a
 * timestamp (F6). Checking before the insert turns what would be a database error (and a 500)
 * into a per-event `invalid` result, so one such event cannot block a client outbox.
 */
export function isStorable(event: ClientEvent): boolean {
  const ts = Date.parse(event.client_ts);
  if (Number.isNaN(ts)) return false;
  const year = new Date(ts).getUTCFullYear();
  if (year < MIN_YEAR || year > MAX_YEAR) return false;
  return textIsStorable(event.device_id) && jsonIsStorable(event.payload);
}

/**
 * SQLSTATE of a database error, or null. Looks at the error and its cause chain, because Drizzle
 * wraps driver errors. Only a five character code is returned, never a message.
 */
export function sqlState(err: unknown): string | null {
  let cur: unknown = err;
  for (let depth = 0; depth < 4 && cur instanceof Error; depth += 1) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    cur = (cur as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * True for a Postgres data exception (SQLSTATE class 22): the database refused a value in the
 * request, such as bad text encoding or an out of range timestamp. A client can fix or drop
 * the input, so this is never a server fault.
 */
export function isInputDataError(err: unknown): boolean {
  return sqlState(err)?.startsWith('22') ?? false;
}
