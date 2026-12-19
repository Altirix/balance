import type { Context } from 'hono';
import type { z } from 'zod/mini';
import { UNSUPPORTED_MEDIA_TYPE_CODE } from '@balance/schema';
import { errorBody, type ErrorIssue } from './errors';

export type ParsedBody<T> = { ok: true; data: T } | { ok: false; response: Response };

/** Zod's own text would quote the key names the request sent. */
const UNKNOWN_KEY_MESSAGE = 'Unrecognized key';

/** Messages come from the schema, never from request data. */
export function toIssues(error: z.core.$ZodError): ErrorIssue[] {
  return error.issues.map((i) => ({
    path: i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)),
    message: i.code === 'unrecognized_keys' ? UNKNOWN_KEY_MESSAGE : i.message,
  }));
}

/** Cross-site pages can send `text/plain` with no preflight (A6): every JSON reader calls this. */
export function refuseNonJson(c: Context): Response | null {
  const type = c.req.header('content-type') ?? '';
  if (/^application\/json\s*(;|$)/i.test(type.trim())) return null;
  return c.json(errorBody(UNSUPPORTED_MEDIA_TYPE_CODE, 'Send the body as application/json.'), 415);
}

/** With `secret` (PINs, tokens, grants, codes) every failure is one fixed 400. */
export async function parseJsonBody<S extends z.ZodMiniType>(
  c: Context,
  schema: S,
  options: { secret?: boolean } = {},
): Promise<ParsedBody<z.infer<S>>> {
  const notJson = refuseNonJson(c);
  if (notJson !== null) return { ok: false, response: notJson };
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
