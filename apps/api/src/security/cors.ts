import { ACCOUNT_SESSION_HEADER, PIN_GRANT_HEADER } from '@balance/schema';
import type { MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { errorBody } from '../http/errors';

/** Error code of a refused cross-origin preflight. */
const CORS_FORBIDDEN_CODE = 'cors_forbidden';

const ALLOWED_METHODS = 'GET, POST, OPTIONS';
const ALLOWED_HEADERS = `Authorization, Content-Type, X-Device-Id, ${PIN_GRANT_HEADER}, ${ACCOUNT_SESSION_HEADER}`;
const PREFLIGHT_MAX_AGE_SECONDS = '600';

/**
 * CORS policy. The default is same-origin only: no CORS header is ever sent, and a preflight
 * from another origin gets 403. An origin on `allowedOrigins` (exact match, from config) gets its
 * own origin echoed back, never `*`. Credentials (cookies) are never allowed; the token travels
 * in the Authorization header.
 */
export function cors(allowedOrigins: readonly string[]): MiddlewareHandler {
  const allowed = new Set(allowedOrigins);
  return createMiddleware(async (c, next) => {
    const origin = c.req.header('origin');
    const isAllowed = origin !== undefined && allowed.has(origin);
    if (c.req.method === 'OPTIONS' && origin !== undefined) {
      if (!isAllowed) {
        return c.json(errorBody(CORS_FORBIDDEN_CODE, 'Cross-origin access is not allowed.'), 403);
      }
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Access-Control-Allow-Methods', ALLOWED_METHODS);
      c.header('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      c.header('Access-Control-Max-Age', PREFLIGHT_MAX_AGE_SECONDS);
      c.header('Vary', 'Origin');
      return c.body(null, 204);
    }
    await next();
    if (origin !== undefined) c.header('Vary', 'Origin', { append: true });
    if (isAllowed) c.header('Access-Control-Allow-Origin', origin);
  });
}
