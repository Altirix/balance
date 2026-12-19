import type { ClientEvent } from '@balance/schema';

export const UNSTORABLE_REASON = 'Event holds a value that cannot be stored';

/** No lone surrogate and no NUL: what Postgres text and jsonb refuse. */
function textIsStorable(s: string): boolean {
  // With the u flag a valid surrogate pair is one code point, so \p{Cs} matches a lone surrogate
  // only.
  return !s.includes('\u0000') && !/\p{Cs}/u.test(s);
}

/** Explicit stack: no recursion limit. */
function jsonIsStorable(root: unknown): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'string') {
      if (!textIsStorable(v)) return false;
    } else if (Array.isArray(v)) {
      for (const item of v) stack.push(item);
    } else if (v !== null && typeof v === 'object') {
      for (const [k, item] of Object.entries(v)) {
        if (!textIsStorable(k)) return false;
        stack.push(item);
      }
    }
  }
  return true;
}

/** Checked before the insert (F6): a per-event `invalid`, never a 500 that blocks an outbox. */
export function isStorable(event: ClientEvent): boolean {
  const ts = Date.parse(event.client_ts);
  if (Number.isNaN(ts)) return false;
  const year = new Date(ts).getUTCFullYear();
  if (year < 1 || year > 9999) return false;
  return textIsStorable(event.device_id) && jsonIsStorable(event.payload);
}

/** Drizzle wraps driver errors in `cause`. */
export function sqlState(err: unknown): string | null {
  let cur: unknown = err;
  for (let depth = 0; depth < 4 && cur instanceof Error; depth += 1) {
    const code = 'code' in cur ? cur.code : undefined;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    cur = cur.cause;
  }
  return null;
}

/** A Postgres data exception (class 22): a value of the request, never a server fault. */
export function isInputDataError(err: unknown): boolean {
  return sqlState(err)?.startsWith('22') ?? false;
}
