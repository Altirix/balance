import { readFileSync } from 'node:fs';
import { isLoopbackHost, isPlainUrl, readInt, readSwitch, type Get } from '../../env';

/**
 * Settings of SSO sign-in (D57), from `config/sso.env`. SSO is OFF until `SSO_ISSUER` is set. It
 * needs accounts (`PASSKEY_ORIGIN`): the redirect URI is that origin plus `SSO_CALLBACK_PATH`.
 * Addresses and the secret are operator config only: no request can change them.
 */

/** Path of the callback route under the origin, as the provider has it registered. */
export const SSO_CALLBACK_PATH = '/v1/accounts/sso/callback';

/** Defaults and bounds of the keys. */
const DEFAULT_SSO_NAME = 'SSO';
const MAX_SSO_NAME_LENGTH = 40;
const DEFAULT_SSO_SESSION_DAYS = 30;
const MAX_SSO_SESSION_DAYS = 365;
const MAX_ALLOWED_GROUPS = 50;

export interface SsoConfig {
  /** Issuer URL of the provider; discovery reads `<issuer>/.well-known/openid-configuration`. */
  issuer: string;
  clientId: string;
  /** Null for a public client, which then relies on PKCE alone. Never log it. */
  clientSecret: string | null;
  /** Name on the button ("Kanidm"). */
  name: string;
  /** True: the provider is the only way in (SSO_ONLY). */
  only: boolean;
  /** When not empty, the ID token `groups` claim must hold one of these. */
  allowedGroups: string[];
  /** Days a session made through the provider lasts before it must go back to the provider. */
  sessionDays: number;
  /** True only with `API_ENV=development`, for a test provider on a loopback http address. */
  allowHttp: boolean;
}

/** Reads the client secret from `SSO_CLIENT_SECRET` or the file in `SSO_CLIENT_SECRET_FILE`. */
function readSecret(get: Get, issues: string[]): string | null {
  const inline = get('SSO_CLIENT_SECRET');
  const file = get('SSO_CLIENT_SECRET_FILE');
  if (inline !== undefined && file !== undefined) {
    issues.push('Set only one of SSO_CLIENT_SECRET and SSO_CLIENT_SECRET_FILE');
    return null;
  }
  if (file === undefined) return inline ?? null;
  try {
    const secret = readFileSync(file, 'utf8').trim();
    if (secret === '') issues.push('SSO_CLIENT_SECRET_FILE is empty');
    return secret === '' ? null : secret;
  } catch {
    issues.push(`SSO_CLIENT_SECRET_FILE cannot be read: ${file}`);
    return null;
  }
}

/** True for an issuer the API may call: https, or http on a loopback host in development. */
function issuerAllowed(raw: string, development: boolean): boolean {
  if (!isPlainUrl(raw, development)) return false;
  const url = new URL(raw);
  return url.protocol === 'https:' || isLoopbackHost(url.hostname);
}

/**
 * Reads the SSO keys. Null when `SSO_ISSUER` is unset; then any other `SSO_` key is a mistake and
 * stops the start, so a half-written file is never silently ignored.
 */
export function parseSsoConfig(
  get: Get,
  issues: string[],
  opts: { development: boolean; accountsOn: boolean },
): SsoConfig | null {
  const issuer = get('SSO_ISSUER');
  if (issuer === undefined) {
    const stray = ['SSO_CLIENT_ID', 'SSO_CLIENT_SECRET', 'SSO_CLIENT_SECRET_FILE', 'SSO_ONLY'];
    const set = stray.filter((k) => get(k) !== undefined);
    if (set.length > 0) issues.push(`${set.join(', ')} set but SSO_ISSUER is not`);
    return null;
  }
  const before = issues.length;
  if (!issuerAllowed(issuer, opts.development)) {
    issues.push(
      'SSO_ISSUER must be an https URL with no query or fragment (http only for localhost with API_ENV=development)',
    );
  }
  if (!opts.accountsOn) issues.push('SSO_ISSUER needs PASSKEY_ORIGIN: SSO signs in to accounts');
  const clientId = get('SSO_CLIENT_ID');
  if (clientId === undefined) issues.push('SSO_CLIENT_ID is required with SSO_ISSUER');
  const clientSecret = readSecret(get, issues);
  const name = get('SSO_NAME') ?? DEFAULT_SSO_NAME;
  if (name.length > MAX_SSO_NAME_LENGTH) {
    issues.push(`SSO_NAME must be at most ${MAX_SSO_NAME_LENGTH} characters`);
  }
  const only = readSwitch(get, issues, 'SSO_ONLY', 'false');
  const allowedGroups = (get('SSO_ALLOWED_GROUPS') ?? '')
    .split(',')
    .map((g) => g.trim())
    .filter((g) => g !== '');
  if (allowedGroups.length > MAX_ALLOWED_GROUPS) {
    issues.push(`SSO_ALLOWED_GROUPS holds at most ${MAX_ALLOWED_GROUPS} groups`);
  }
  const sessionDays = readInt(
    get,
    issues,
    'SSO_SESSION_DAYS',
    DEFAULT_SSO_SESSION_DAYS,
    1,
    MAX_SSO_SESSION_DAYS,
  );
  if (issues.length > before || clientId === undefined || sessionDays === undefined) return null;
  return {
    // Kept as written: discovery checks that the provider names exactly this issuer.
    issuer,
    clientId,
    clientSecret,
    name,
    only,
    allowedGroups,
    sessionDays,
    allowHttp: opts.development,
  };
}
