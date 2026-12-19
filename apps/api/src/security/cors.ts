import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { errorBody } from '../http/errors';

const CORS_FORBIDDEN_CODE = 'cors_forbidden';

/** `Sec-Fetch-Site` values of a request the page of this site made, or the person typed. */
const OWN_SITE = new Set(['same-origin', 'none']);

/** Methods that change nothing, which any page may send. */
const SAFE_METHODS = new Set(['GET', 'HEAD']);

/**
 * True when a browser says another site sent the request: `Sec-Fetch-Site` says so, or, from an
 * older browser without it, `Origin` is not this site. The site is `publicOrigin` when it is
 * known, else the `Host` of the request.
 */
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
 * CORS policy: same origin only (F19). The web app and the API share one origin, and the API
 * refuses `CORS_ALLOWED_ORIGINS` at start. No CORS header is ever sent, so a browser on another
 * origin cannot read any answer, and a preflight from another origin gets 403.
 *
 * A request that needs no preflight (a form post, or `fetch` with `no-cors` and a `text/plain`
 * body) still runs on the server: so every request other than GET or HEAD that a browser marks
 * as sent from another site gets the same 403 (Fable review, A6). A request with no `Origin`
 * (not a browser, or a plain GET) passes.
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
