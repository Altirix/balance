import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import {
  AccountResponse,
  CODE_INCORRECT_CODE,
  DEVICE_CODE_WAITING,
  DEVICE_MATCH_CODE_LENGTH,
  DeviceCodeInfo,
  GroupToken,
  LAST_PASSKEY_CODE,
  PAIR_CODE_TTL_SECONDS,
  PASSKEY_FAILED_CODE,
  PasskeyOptionsResponse,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  SESSION_INVALID_CODE,
  normalizeRecoveryCode,
  type AddPasskeyRequest,
  type ClaimDeviceCodeRequest,
  type ClaimPairRequest,
  type CreateAccountRequest,
  type RecoverAccountRequest,
  type SignInRequest,
  type StartDeviceCodeRequest,
} from '@balance/schema';
import {
  ApiError,
  call,
  classifyError,
  setAccountSession,
  type ErrorTable,
} from '../../api/client';
import { PUBLIC_ORIGIN } from '../../config';
import { getDb, type BalanceDb } from '../../db/schema';
import { newGroupToken } from '../../group/token';
import { createStore } from '../../state/create-store';

/**
 * Accounts on this device (D52): one account per person, no email, no password. Sessions, pairing
 * codes, device codes and recovery codes are made here; the server keeps only their hashes. The
 * session lives in the `meta` store, like a group token in its row. Nothing here is logged.
 */

/** Meta key of the account session (secret). */
const ACCOUNT_SESSION_KEY = 'account_session';

/** Seconds between two checks of a device code that waits for approval. */
const DEVICE_CODE_POLL_SECONDS = 3;

/** True while this device holds an account session, as far as this page knows. */
export const signedIn = createStore<boolean>(false);

/** Reads the stored session and sends it from now on. Call once at start. */
export async function loadAccountSession(db: BalanceDb = getDb()): Promise<void> {
  const row = await db.meta.get(ACCOUNT_SESSION_KEY);
  const session = typeof row?.value === 'string' ? row.value : null;
  setAccountSession(session);
  signedIn.set(session !== null);
}

/** Keeps a session that this device made and the server accepted. */
export async function keepSession(session: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: ACCOUNT_SESSION_KEY, value: session });
  setAccountSession(session);
  signedIn.set(true);
}

/** Forgets the session on this device (signed out, ended, or the account was deleted). */
async function forgetSession(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(ACCOUNT_SESSION_KEY);
  setAccountSession(null);
  signedIn.set(false);
}

/** Why an account step failed, for the screen. */
export type AccountProblem =
  'cancelled' | 'passkey' | 'session' | 'code' | 'last_passkey' | 'busy' | 'offline' | 'failed';

const PROBLEMS: ErrorTable<AccountProblem> = [
  [(e) => e.kind === 'network', 'offline'],
  [(e) => e.status === 429, 'busy'],
  [(e) => e.code === SESSION_INVALID_CODE, 'session'],
  [(e) => e.code === PASSKEY_FAILED_CODE, 'passkey'],
  [(e) => e.code === CODE_INCORRECT_CODE, 'code'],
  [(e) => e.code === LAST_PASSKEY_CODE, 'last_passkey'],
];

/** Maps any error of a step to a problem. The browser throws NotAllowedError when its prompt closes. */
export function accountProblem(error: unknown): AccountProblem {
  if (error instanceof ApiError) return classifyError(error, PROBLEMS, 'failed');
  return error instanceof Error && error.name === 'NotAllowedError' ? 'cancelled' : 'passkey';
}

/** True when this browser can use passkeys at all. */
export const passkeysSupported = (): boolean => browserSupportsWebAuthn();

const account = (json: unknown) => AccountResponse.safeParse(json).data;
const anyObject = (json: unknown) => (typeof json === 'object' ? json : null);
const post = <T>(path: string, parse: (json: unknown) => T | null | undefined, body: object = {}) =>
  call(path, parse, { method: 'POST', body });
const passkeyOptions = (path: string, body = {}) =>
  post(path, (json) => PasskeyOptionsResponse.safeParse(json).data, body);

/** Signs this device in with a session made here, through one of the sign-in routes. */
async function signInWith<B extends object>(
  path: string,
  body: (session: string) => B,
): Promise<AccountResponse> {
  const session = newGroupToken();
  const signed = await post(path, account, body(session));
  await keepSession(session);
  return signed;
}

/** A new recovery code: 25 of 32 symbols. 256 is a multiple of 32, so a byte's low 5 bits have no bias. */
function newRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(RECOVERY_CODE_LENGTH));
  return Array.from(bytes, (b) => RECOVERY_CODE_ALPHABET[b & 31]).join('');
}

/** A new account with its first passkey. Returns the recovery code to show once. */
export async function createAccount(label: string): Promise<string> {
  const { challenge_id, options } = await passkeyOptions('/accounts/options/create', {
    name: label,
  });
  const answer = await startRegistration({
    optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
  });
  const recovery_code = newRecoveryCode();
  await signInWith('/accounts', (session): CreateAccountRequest => ({
    challenge_id,
    answer: { ...answer },
    label,
    session,
    recovery_code,
  }));
  return recovery_code;
}

/** Signs this device in with a passkey. */
export async function signIn(): Promise<void> {
  const { challenge_id, options } = await passkeyOptions('/accounts/options/sign-in');
  const answer = await startAuthentication({
    optionsJSON: options as unknown as PublicKeyCredentialRequestOptionsJSON,
  });
  await signInWith('/accounts/sign-in', (session): SignInRequest => ({
    challenge_id,
    answer: { ...answer },
    session,
  }));
}

/** Signs this device in with the recovery code. Returns the new code to show once. */
export async function recover(typed: string): Promise<string> {
  const recovery_code = normalizeRecoveryCode(typed);
  // A code of the wrong shape never goes to the server: it reads as a wrong code.
  if (recovery_code === null) throw new ApiError('http', 403, CODE_INCORRECT_CODE);
  const new_recovery_code = newRecoveryCode();
  await signInWith('/accounts/recover', (session): RecoverAccountRequest => ({
    recovery_code,
    new_recovery_code,
    session,
  }));
  return new_recovery_code;
}

/** Signs this device in with a pairing code from a signed-in device. */
export const claimPair = (code: string) =>
  signInWith('/accounts/pair', (session): ClaimPairRequest => ({ code, session }));

/** The account of this device. Forgets a session the server no longer knows. */
export async function readAccount(): Promise<AccountResponse | null> {
  try {
    return await call('/accounts/me', account);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== SESSION_INVALID_CODE) throw error;
    await forgetSession();
    return null;
  }
}

/** One more passkey for the signed-in account. */
export async function addPasskey(label: string): Promise<AccountResponse> {
  const { challenge_id, options } = await passkeyOptions('/accounts/me/options/passkey');
  const answer = await startRegistration({
    optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
  });
  const body: AddPasskeyRequest = { challenge_id, answer: { ...answer }, label };
  return post('/accounts/me/passkeys', account, body);
}

/** Removes one passkey, never the last one. */
export const removePasskey = (id: number) => post(`/accounts/me/passkeys/${id}/remove`, account);

/** Replaces the recovery code. Returns the new code to show once. */
export async function renewRecovery(): Promise<string> {
  const recovery_code = newRecoveryCode();
  await post('/accounts/me/recovery', account, { recovery_code });
  return recovery_code;
}

/** Ends the session of this device. The device forgets it even when the server is not reached. */
export async function signOut(): Promise<void> {
  try {
    await post('/accounts/me/sign-out', anyObject);
  } finally {
    await forgetSession();
  }
}

/** Deletes the account (its members stay in their groups, unlinked), then forgets the session. */
export async function deleteAccount(): Promise<void> {
  await post('/accounts/me/delete', anyObject);
  await forgetSession();
}

/** The links of the account screen: `pair` (a signed-in device's code), `approve` (a new device's). */
export type CodeKind = 'pair' | 'approve';

/** `<origin>/account#<kind>=<code>`. In the fragment, so no server log or Referer sees it. */
export function codeLink(
  kind: CodeKind,
  code: string,
  origin: string = PUBLIC_ORIGIN || window.location.origin,
): string {
  return `${origin}/account#${new URLSearchParams({ [kind]: code }).toString()}`;
}

/** The code of this kind in a pasted or scanned link, or a bare code. Null when there is none. */
export function codeInLink(kind: CodeKind, text: string): string | null {
  const trimmed = text.trim();
  const at = trimmed.indexOf('#');
  const raw = at < 0 ? trimmed : new URLSearchParams(trimmed.slice(at + 1)).get(kind);
  return GroupToken.safeParse(raw).data ?? null;
}

/** A code this device offers, and when it runs out (ms since epoch). */
export interface OfferedCode {
  link: string;
  until: number;
  /** A device code's match code, and the wait until a signed-in device approves it. */
  match?: string;
  wait?: (signal: AbortSignal) => Promise<void>;
}

/** A signed-in device offers a pairing code for 5 minutes. */
export async function offerPairCode(): Promise<OfferedCode> {
  const code = newGroupToken();
  await post('/accounts/me/pair', anyObject, { code });
  return { link: codeLink('pair', code), until: Date.now() + PAIR_CODE_TTL_SECONDS * 1000 };
}

/**
 * A new device offers a device code for 5 minutes and waits for a signed-in device to approve it.
 * The secret never leaves this device before the claim, so a code seen over a shoulder signs
 * nobody in.
 */
export async function offerDeviceCode(
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
): Promise<OfferedCode> {
  const code = newGroupToken();
  const secret = newGroupToken();
  const start: StartDeviceCodeRequest = { code, secret, label: deviceLabel() };
  await post('/accounts/device-code', anyObject, start);
  const until = Date.now() + PAIR_CODE_TTL_SECONDS * 1000;
  const waiting = (json: unknown) =>
    (json as { status?: unknown } | null)?.status === DEVICE_CODE_WAITING
      ? 'waiting'
      : account(json);
  async function wait(signal: AbortSignal): Promise<void> {
    while (!signal.aborted && Date.now() < until) {
      const session = newGroupToken();
      const claim: ClaimDeviceCodeRequest = { code, secret, session };
      if ((await post('/accounts/device-code/claim', waiting, claim)) !== 'waiting') {
        return keepSession(session);
      }
      await sleep(DEVICE_CODE_POLL_SECONDS * 1000);
    }
  }
  return { link: codeLink('approve', code), until, match: await matchCode(code), wait };
}

/** What a waiting device code's device calls itself. */
export const peekDeviceCode = (code: string) =>
  post('/accounts/me/device-code/peek', (json) => DeviceCodeInfo.safeParse(json).data, { code });

/** Signs the device of a device code in to this account. */
export const approveDeviceCode = (code: string) =>
  post('/accounts/me/device-code/approve', anyObject, { code });

/**
 * The match code of a device code: 4 symbols from its SHA-256, shown on both screens so a person
 * can check by eye that they approve the device in their hand. Never sent, never a credential.
 */
export async function matchCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  const bytes = new Uint8Array(digest).slice(0, DEVICE_MATCH_CODE_LENGTH);
  return Array.from(bytes, (b) => RECOVERY_CODE_ALPHABET[b & 31]).join('');
}

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad/, 'iOS'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

/** A short name for this device from its user agent, such as "Firefox on Linux". */
export function deviceLabel(userAgent: string = navigator.userAgent): string {
  const browser = BROWSERS.find(([re]) => re.test(userAgent))?.[1] ?? 'A browser';
  const system = SYSTEMS.find(([re]) => re.test(userAgent))?.[1];
  return system === undefined ? browser : `${browser} on ${system}`;
}
