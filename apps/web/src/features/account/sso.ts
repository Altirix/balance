import {
  AccountResponse,
  SSO_RESULTS,
  SsoStartResponse,
  type SsoResult,
  type StartSsoRequest,
} from '@balance/schema';
import { call } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/schema';
import { newGroupToken } from '../../group/token';
import { keepSession } from './session';

/**
 * SSO sign-in on this device (D53). The device makes its session before it leaves for the
 * provider, as for every other sign-in, and keeps it aside until the server says the sign-in
 * worked. The server ties the sign-in to this browser with a cookie, so a session made here can
 * only ever open the account of the person who signs in here.
 */

/** Meta key of a session waiting for its SSO sign-in to finish (secret). */
const PENDING_KEY = 'sso_pending_session';

const startAnswer = (json: unknown) => SsoStartResponse.safeParse(json).data;
const account = (json: unknown) => AccountResponse.safeParse(json).data;

const assign = (url: string) => window.location.assign(url);

/** Signs this device in (or makes the account) through SSO: the page leaves for the provider. */
export async function startSsoSignIn(
  db: BalanceDb = getDb(),
  go: (url: string) => void = assign,
): Promise<void> {
  const session = newGroupToken();
  await db.meta.put({ key: PENDING_KEY, value: session });
  const body: StartSsoRequest = { session };
  const { url } = await call('/accounts/sso/start', startAnswer, { method: 'POST', body });
  go(url);
}

/** Links SSO to the signed-in account: the page leaves for the provider. */
export async function startSsoLink(go: (url: string) => void = assign): Promise<void> {
  const { url } = await call('/accounts/me/sso/start', startAnswer, { method: 'POST', body: {} });
  go(url);
}

/** The result in `/account?sso=<result>`, or null when there is none or it is not known. */
export function ssoResultIn(search: string): SsoResult | null {
  const raw = new URLSearchParams(search).get('sso');
  return SSO_RESULTS.find((r) => r === raw) ?? null;
}

/**
 * Finishes an SSO return: a sign-in that worked keeps its session; any other end forgets it. The
 * session is used once either way.
 */
export async function finishSso(result: SsoResult, db: BalanceDb = getDb()): Promise<void> {
  const row = await db.meta.get(PENDING_KEY);
  await db.meta.delete(PENDING_KEY);
  const session = typeof row?.value === 'string' ? row.value : null;
  if (session !== null && (result === 'signed_in' || result === 'created')) {
    await keepSession(session, db);
  }
}

const post = (path: string) => call(path, account, { method: 'POST', body: {} });

/** Removes the SSO link; the server refuses when no passkey is left. */
export const unlinkSso = () => post('/accounts/me/sso/unlink');

/** Removes the app passkeys and the recovery code; SSO is then the only way in. */
export const moveToSsoOnly = () => post('/accounts/me/sso/move');
