import type { MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { errorBody } from '../http/errors';

const CORS_FORBIDDEN_CODE = 'cors_forbidden';

/**
 * CORS policy: same origin only (F19). The web app and the API share one origin, and the API
 * refuses `CORS_ALLOWED_ORIGINS` at start. No CORS header is ever sent, so a browser on another
 * origin cannot read any answer, and a preflight from another origin gets 403.
 */
export function sameOriginOnly(): MiddlewareHandler {
  return createMiddleware(async (c, next) => {
    const origin = c.req.header('origin');
    if (origin === undefined) return next();
    if (c.req.method === 'OPTIONS') {
      return c.json(errorBody(CORS_FORBIDDEN_CODE, 'Cross-origin access is not allowed.'), 403);
    }
    await next();
    c.header('Vary', 'Origin', { append: true });
  });
}
