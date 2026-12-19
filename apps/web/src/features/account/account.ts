import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import {
  ACCOUNT_SESSION_HEADER,
  AccountResponse,
  CODE_INCORRECT_CODE,
  DEVICE_CODE_WAITING,
  DeviceCodeApproved,
  DeviceCodeClaimed,
  DeviceCodeInfo,
  LAST_PASSKEY_CODE,
  LAST_WAY_IN_CODE,
  SSO_ONLY_CODE,
  SSO_UNAVAILABLE_CODE,
  PAIR_CODE_TTL_SECONDS,
  PASSKEY_FAILED_CODE,
  PasskeyOptionsResponse,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  SIGN_IN_CODE_LENGTH,
  SESSION_INVALID_CODE,
  normalizeRecoveryCode,
  normalizeSignInCode,
  type AddPasskeyRequest,
  type ClaimDeviceCodeRequest,
  type ClaimPairRequest,
  type CreateAccountRequest,
  type RecoverAccountRequest,
  type SignInRequest,
  type StartDeviceCodeRequest,
} from '@balance/schema';
import { ApiError, apiFetch, call, classifyError, type ErrorTable } from '../../api/client';
import { PUBLIC_ORIGIN } from '../../config';
import { newGroupToken } from '../../group/token';
import { forgetSession, keepSession } from './session';

/**
 * Accounts on this device (D52): one account per person, no email, no password. Sessions, pairing
 * codes, device codes and recovery codes are made here; the server keeps only their hashes. The
 * session lives in the `meta` store, like a group token in its row. Nothing here is logged.
 */

/** Seconds between two checks of a device code that waits for approval. */
const DEVICE_CODE_POLL_SECONDS = 3;

/** Why an account step failed, for the screen. */
export type AccountProblem =
  | 'cancelled'
  | 'passkey'
  | 'session'
  | 'code'
  | 'last_passkey'
  | 'last_way_in'
  | 'sso_only'
  | 'sso_unavailable'
  | 'busy'
  | 'offline'
  | 'failed';

const PROBLEMS: ErrorTable<AccountProblem> = [
  [(e) => e.kind === 'network', 'offline'],
  [(e) => e.status === 429, 'busy'],
  [(e) => e.code === SESSION_INVALID_CODE, 'session'],
  [(e) => e.code === PASSKEY_FAILED_CODE, 'passkey'],
  [(e) => e.code === CODE_INCORRECT_CODE, 'code'],
  [(e) => e.code === LAST_PASSKEY_CODE, 'last_passkey'],
  [(e) => e.code === LAST_WAY_IN_CODE, 'last_way_in'],
  [(e) => e.code === SSO_ONLY_CODE, 'sso_only'],
  [(e) => e.code === SSO_UNAVAILABLE_CODE, 'sso_unavailable'],
];

/** Maps any error of a step to a problem. The browser throws NotAllowedError when its prompt closes. */
export function accountProblem(error: unknown): AccountProblem {
  if (error instanceof ApiError) return classifyError(error, PROBLEMS, 'failed');
  return error instanceof Error && error.name === 'NotAllowedError' ? 'cancelled' : 'passkey';
}

/** True when this browser can use passkeys at all. */
export const passkeysSupported = (): boolean => browserSupportsWebAuthn();

const account = (json: unknown) => AccountResponse.safeParse(json).data;

/** True when `json` is an object with this key. */
const hasKey = <K extends string>(json: unknown, key: K): json is Record<K, unknown> =>
  typeof json === 'object' && json !== null && key in json;

/**
 * The server's WebAuthn options, checked for what the browser needs before it is asked: a
 * challenge, and for a new passkey the site, the person and the key types.
 */
function creationOptions(options: object): PublicKeyCredentialCreationOptionsJSON {
  if (isCreationOptions(options)) return options;
  throw new Error('Passkey options without a challenge');
}

function isCreationOptions(options: object): options is PublicKeyCredentialCreationOptionsJSON {
  return (
    isRequestOptions(options) &&
    hasKey(options, 'rp') &&
    hasKey(options, 'user') &&
    hasKey(options, 'pubKeyCredParams') &&
    Array.isArray(options.pubKeyCredParams)
  );
}

function requestOptions(options: object): PublicKeyCredentialRequestOptionsJSON {
  if (isRequestOptions(options)) return options;
  throw new Error('Passkey options without a challenge');
}

function isRequestOptions(options: object): options is PublicKeyCredentialRequestOptionsJSON {
  return hasKey(options, 'challenge') && typeof options.challenge === 'string';
}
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

/** Random symbols of a code. 256 is a multiple of 32, so a byte's low 5 bits have no bias. */
function newCode(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => RECOVERY_CODE_ALPHABET[b & 31]).join('');
}

const newRecoveryCode = () => newCode(RECOVERY_CODE_LENGTH);

/** A new account with its first passkey. Returns the recovery code to show once. */
export async function createAccount(label: string): Promise<string> {
  const { challenge_id, options } = await passkeyOptions('/accounts/options/create', {
    name: label,
  });
  const answer = await startRegistration({
    optionsJSON: creationOptions(options),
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
    optionsJSON: requestOptions(options),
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
    optionsJSON: creationOptions(options),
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

/** The code of this kind in a scanned link, or a typed code. Null when there is none. */
export function codeInLink(kind: CodeKind, text: string): string | null {
  const trimmed = text.trim();
  const at = trimmed.indexOf('#');
  const raw = at < 0 ? trimmed : new URLSearchParams(trimmed.slice(at + 1)).get(kind);
  return raw === null ? null : normalizeSignInCode(raw);
}

/**
 * An approved device code's session, not kept yet (Fable review, A3). The person compares `check`
 * with the approving device's screen: `confirm` keeps the session, `decline` ends it on the server
 * and this device never keeps it.
 */
export interface DeviceClaim {
  check: string;
  confirm: () => Promise<void>;
  decline: () => Promise<void>;
}

/** A code this device offers, its QR link, and when it runs out (ms since epoch). */
export interface OfferedCode {
  code: string;
  link: string;
  until: number;
  /** A device code's wait until a signed-in device approves it. Null when it ran out first. */
  wait?: (signal: AbortSignal) => Promise<DeviceClaim | null>;
}

/** Ends a session that this device collected but does not keep. Not the stored one. */
async function endUnkeptSession(session: string): Promise<void> {
  const response = await apiFetch('/accounts/me/sign-out', {
    method: 'POST',
    auth: null,
    headers: { 'Content-Type': 'application/json', [ACCOUNT_SESSION_HEADER]: session },
    body: '{}',
  });
  // A session the server no longer knows is as good as ended.
  if (!response.ok && response.status !== 401)
    throw new ApiError('http', response.status, 'unknown');
}

/** A signed-in device offers a pairing code for 5 minutes. */
export async function offerPairCode(): Promise<OfferedCode> {
  const code = newCode(SIGN_IN_CODE_LENGTH);
  await post('/accounts/me/pair', anyObject, { code });
  return { code, link: codeLink('pair', code), until: Date.now() + PAIR_CODE_TTL_SECONDS * 1000 };
}

/**
 * A new device offers a device code for 5 minutes and waits for a signed-in device to approve it.
 * The secret never leaves this device before the claim, so no other device can collect the
 * session. Any signed-in account could approve the code, so the session is kept only once the
 * person confirms the check (`DeviceClaim`).
 */
export async function offerDeviceCode(
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
): Promise<OfferedCode> {
  const code = newCode(SIGN_IN_CODE_LENGTH);
  const secret = newGroupToken();
  const start: StartDeviceCodeRequest = { code, secret, label: deviceLabel() };
  await post('/accounts/device-code', anyObject, start);
  const until = Date.now() + PAIR_CODE_TTL_SECONDS * 1000;
  const waiting = (json: unknown) =>
    hasKey(json, 'status') && json.status === DEVICE_CODE_WAITING
      ? 'waiting'
      : DeviceCodeClaimed.safeParse(json).data;
  async function wait(signal: AbortSignal): Promise<DeviceClaim | null> {
    while (!signal.aborted && Date.now() < until) {
      const session = newGroupToken();
      const claim: ClaimDeviceCodeRequest = { code, secret, session };
      const answer = await post('/accounts/device-code/claim', waiting, claim);
      if (answer !== 'waiting') {
        return {
          check: answer.check,
          confirm: () => keepSession(session),
          decline: () => endUnkeptSession(session),
        };
      }
      await sleep(DEVICE_CODE_POLL_SECONDS * 1000);
    }
    return null;
  }
  return { code, link: codeLink('approve', code), until, wait };
}

/** What a waiting device code's device calls itself. */
export const peekDeviceCode = (code: string) =>
  post('/accounts/me/device-code/peek', (json) => DeviceCodeInfo.safeParse(json).data, { code });

/** Signs the device of a device code in to this account. Returns the check both screens show. */
export const approveDeviceCode = async (code: string): Promise<string> => {
  const approved = await post(
    '/accounts/me/device-code/approve',
    (json) => DeviceCodeApproved.safeParse(json).data,
    { code },
  );
  return approved.check;
};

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
