import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Absolute path of tests/e2e. */
export const E2E_ROOT = resolve(here, '..');
/** Absolute path of the repository root. */
export const REPO_ROOT = resolve(E2E_ROOT, '..', '..');
/** Output of `vite build` for the web app. */
export const WEB_DIST = resolve(REPO_ROOT, 'apps', 'web', 'dist');
/** The real security headers that production serves (Caddy). */
export const SECURITY_HEADERS_FILE = resolve(REPO_ROOT, 'config', 'security-headers.caddy');
/** Test limits file. Looser than config/limits.json. */
export const LIMITS_FILE = resolve(here, 'limits.e2e.json');

/** Environment variables that the global setup fills for the tests. */
export const ENV_BASE_URL = 'E2E_BASE_URL';
export const ENV_API_URL = 'E2E_API_URL';
export const ENV_CONTROL_URL = 'E2E_CONTROL_URL';

/** A value the global setup put in the environment. */
export function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set by global setup`);
  return value;
}
