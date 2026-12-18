import type { Context } from 'hono';
import type { z } from 'zod/mini';
import { errorBody, type ErrorIssue } from './errors';

/** Result of `parseJsonBody`: the parsed value, or the 400 response to return. */
export type ParsedBody<T> = { ok: true; data: T } | { ok: false; response: Response };

/** Fixed text of an unknown key. Zod's own text quotes the key names that the request sent. */
const UNKNOWN_KEY_MESSAGE = 'Unrecognized key';

/** Maps Zod issues to error issues. Messages come from the schema, never from request data. */
export function toIssues(error: z.core.$ZodError): ErrorIssue[] {
  return error.issues.map((i) => ({
    path: i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)),
    message: i.code === 'unrecognized_keys' ? UNKNOWN_KEY_MESSAGE : i.message,
  }));
}

/**
 * Reads the JSON body and parses it with `schema`. Returns a 400 `invalid_json` or
 * `invalid_request` response on failure. With `secret` (bodies that hold a PIN, a token, a grant,
 * or a code) every failure is the same 400 `invalid_request` with no issue list, so nothing of the
 * body comes back.
 */
export async function parseJsonBody<S extends z.ZodMiniType>(
  c: Context,
  schema: S,
  options: { secret?: boolean } = {},
): Promise<ParsedBody<z.infer<S>>> {
  const secret = options.secret === true;
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    if (!secret) {
      return {
        ok: false,
        response: c.json(errorBody('invalid_json', 'Request body is not valid JSON.'), 400),
      };
    }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = secret ? undefined : toIssues(parsed.error);
    const body = errorBody('invalid_request', 'Request body is invalid.', issues);
    return { ok: false, response: c.json(body, 400) };
  }
  return { ok: true, data: parsed.data };
}
