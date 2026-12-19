import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { errorBody } from '../http/errors';

const CORS_FORBIDDEN_CODE = 'cors_forbidden';

const OWN_SITE = new Set(['same-origin', 'none']);

const SAFE_METHODS = new Set(['GET', 'HEAD']);

/** `Sec-Fetch-Site`, or for older browsers an `Origin` that is not `publicOrigin` (else `Host`). */
function crossSite(c: Context, origin: string, publicOrigin: string | null): boolean {
  const site = c.req.header('sec-fetch-site');
  if (site !== undefined) return !OWN_SITE.has(site);
  if (publicOrigin !== null) return origin !== publicOrigin;
  try {
    return new URL(origin).host !== c.req.header('host');
  } catch {
    return true;
  }
}

/**
 * Same origin only (F19): no CORS header is ever sent, and a cross-site write that needs no
 * preflight gets 403 too (A6).
 */
export function sameOriginOnly(publicOrigin: string | null = null): MiddlewareHandler {
  return createMiddleware(async (c, next) => {
    const origin = c.req.header('origin');
    const marked = origin !== undefined || c.req.header('sec-fetch-site') !== undefined;
    const preflight = origin !== undefined && c.req.method === 'OPTIONS';
    const changes = c.req.method !== 'OPTIONS' && !SAFE_METHODS.has(c.req.method);
    if (preflight || (changes && marked && crossSite(c, origin ?? '', publicOrigin))) {
      return c.json(errorBody(CORS_FORBIDDEN_CODE, 'Cross-origin access is not allowed.'), 403);
    }
    await next();
    if (origin !== undefined) c.header('Vary', 'Origin', { append: true });
  });
}
