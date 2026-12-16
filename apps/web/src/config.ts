/** Build-time settings. Every value has a same-origin default, so no setting is required. */

function readEnv(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Remove trailing slashes so paths join cleanly. */
function trimSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

/**
 * Base URL of the API. Empty means same origin, so requests go to `/v1/...` on the page origin.
 * Leave it empty in production: the CSP allows `connect-src 'self'` and the API has no CORS
 * setting, so an API on another origin is not supported (deploy/README.md, "Same origin only").
 * The variable exists for local tooling that serves the API from a different local address.
 */
export const API_BASE_URL: string = trimSlashes(readEnv(import.meta.env.VITE_API_BASE_URL));

/** Path prefix of every API route (matches the API app). */
export const API_PREFIX = '/v1';

/**
 * Origin used when the app builds a group link. Empty means the origin of the page.
 * Set `VITE_PUBLIC_ORIGIN` when the public address differs from the address in the browser.
 */
export const PUBLIC_ORIGIN: string = trimSlashes(readEnv(import.meta.env.VITE_PUBLIC_ORIGIN));
