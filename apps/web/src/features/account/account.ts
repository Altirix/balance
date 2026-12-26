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
  GROUP_NEEDED_CODE,
  LAST_PASSKEY_CODE,
  LAST_WAY_IN_CODE,
  SSO_ONLY_CODE,
  SSO_RESULTS,
  SSO_UNAVAILABLE_CODE,
  PAIR_CODE_TTL_SECONDS,
  PASSKEY_FAILED_CODE,
  PasskeyOptionsResponse,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  SIGN_IN_CODE_LENGTH,
  SESSION_INVALID_CODE,
  SsoStartResponse,
  normalizeRecoveryCode,
  normalizeSignInCode,
  type AddPasskeyRequest,
  type ClaimDeviceCodeRequest,
  type ClaimPairRequest,
  type CreateAccountRequest,
  type RecoverAccountRequest,
  type SignInRequest,
  type SsoResult,
  type StartDeviceCodeRequest,
  type StartSsoRequest,
} from '@balance/schema';
import {
  ApiError,
  apiFetch,
  call,
  classifyError,
  groupAuth,
  type ErrorTable,
} from '../../api/client';
import { PUBLIC_ORIGIN } from '../../config';
import { getDb, type BalanceDb, type GroupRow } from '../../db/store';
import { newGroupToken } from '../../group/link';
import { allowAutoSignIn, takeAutoSignIn } from './auto-sign-in';
import { forgetSession, keepSession } from './session';

/*
 * Accounts on this device (D52, SSO D57): no email, no password. Sessions and codes are made here;
 * the server keeps only their hashes. Nothing here is logged.
 */

const DEVICE_CODE_POLL_SECONDS = 3;

export type AccountProblem =
  | 'cancelled'
  | 'passkey'
  | 'session'
  | 'code'
  | 'last_passkey'
  | 'last_way_in'
  | 'sso_only'
  | 'sso_unavailable'
  | 'group_needed'
  | 'busy'
  | 'offline'
  | 'failed';

const CODE_PROBLEMS: [string, AccountProblem][] = [
  [SESSION_INVALID_CODE, 'session'],
  [PASSKEY_FAILED_CODE, 'passkey'],
  [CODE_INCORRECT_CODE, 'code'],
  [LAST_PASSKEY_CODE, 'last_passkey'],
  [LAST_WAY_IN_CODE, 'last_way_in'],
  [SSO_ONLY_CODE, 'sso_only'],
  [SSO_UNAVAILABLE_CODE, 'sso_unavailable'],
  [GROUP_NEEDED_CODE, 'group_needed'],
];

const PROBLEMS: ErrorTable<AccountProblem> = [
  [(e) => e.kind === 'network', 'offline'],
  [(e) => e.status === 429, 'busy'],
  ...CODE_PROBLEMS.map(([code, problem]) => [(e: ApiError) => e.code === code, problem] as const),
];

/** The browser throws NotAllowedError when its passkey prompt closes. */
export function accountProblem(error: unknown): AccountProblem {
  if (error instanceof ApiError) return classifyError(error, PROBLEMS, 'failed');
  return error instanceof Error && error.name === 'NotAllowedError' ? 'cancelled' : 'passkey';
}

export const passkeysSupported = (): boolean => browserSupportsWebAuthn();

const account = (json: unknown) => AccountResponse.safeParse(json).data;
const anyObject = (json: unknown) => (typeof json === 'object' ? json : null);

const hasKey = <K extends string>(json: unknown, key: K): json is Record<K, unknown> =>
  typeof json === 'object' && json !== null && key in json;

function isRequestOptions(options: object): options is PublicKeyCredentialRequestOptionsJSON {
  return hasKey(options, 'challenge') && typeof options.challenge === 'string';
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

/** The server's WebAuthn options, checked for what the browser needs before it is asked. */
function checked<T extends object>(options: object, is: (o: object) => o is T): T {
  if (is(options)) return options;
  throw new Error('Passkey options without a challenge');
}

/** A group whose link goes with a call. */
type Invite = GroupRow | undefined;

const post = <T>(
  path: string,
  parse: (json: unknown) => T | null | undefined,
  body: object = {},
  invite?: Invite,
) => call(path, parse, { method: 'POST', body, ...(invite && { auth: groupAuth(invite) }) });
const passkeyOptions = (path: string, body = {}, invite?: Invite) =>
  post(path, (json) => PasskeyOptionsResponse.safeParse(json).data, body, invite);

/** Signs this device in with a session made here; it is kept only once the server accepted it. */
async function signInWith(
  path: string,
  body: (session: string) => object,
  invite?: Invite,
): Promise<void> {
  const session = newGroupToken();
  await post(path, account, body(session), invite);
  await keepSession(session);
}

/** 256 is a multiple of 32, so a byte's low 5 bits have no bias. */
function newCode(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => RECOVERY_CODE_ALPHABET[b & 31]).join('');
}

const newRecoveryCode = () => newCode(RECOVERY_CODE_LENGTH);

/**
 * The options of a new account. A server whose operator makes the groups asks for the link of one
 * (D64): only then do the groups of this device go along, one at a time, as a link may have ended.
 */
async function newAccountOptions(name: string) {
  let refused: unknown;
  for (const invite of [undefined, ...(await getDb().groups.toArray())]) {
    try {
      return { invite, ...(await passkeyOptions('/accounts/options/create', { name }, invite)) };
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== GROUP_NEEDED_CODE) throw error;
      refused = error;
    }
  }
  throw refused;
}

/** A new account with its first passkey. Returns the recovery code to show once. */
export async function createAccount(label: string): Promise<string> {
  const { invite, challenge_id, options } = await newAccountOptions(label);
  const answer = await startRegistration({ optionsJSON: checked(options, isCreationOptions) });
  const recovery_code = newRecoveryCode();
  const body = { challenge_id, answer: { ...answer }, label, recovery_code };
  await signInWith('/accounts', (session): CreateAccountRequest => ({ ...body, session }), invite);
  return recovery_code;
}

export async function signIn(): Promise<void> {
  const { challenge_id, options } = await passkeyOptions('/accounts/options/sign-in');
  const answer = await startAuthentication({ optionsJSON: checked(options, isRequestOptions) });
  await signInWith('/accounts/sign-in', (session): SignInRequest => ({
    challenge_id,
    answer: { ...answer },
    session,
  }));
}

/** Signs in with the recovery code. Returns the new code to show once. */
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

export const claimPair = (code: string) =>
  signInWith('/accounts/pair', (session): ClaimPairRequest => ({ code, session }));

/** The account of this device. Forgets a session the server no longer knows. */
export async function readAccount(): Promise<AccountResponse | null> {
  try {
    const known = await call('/accounts/me', account);
    allowAutoSignIn();
    return known;
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== SESSION_INVALID_CODE) throw error;
    await forgetSession();
    return null;
  }
}

export async function addPasskey(label: string): Promise<AccountResponse> {
  const { challenge_id, options } = await passkeyOptions('/accounts/me/options/passkey');
  const answer = await startRegistration({ optionsJSON: checked(options, isCreationOptions) });
  const body: AddPasskeyRequest = { challenge_id, answer: { ...answer }, label };
  return post('/accounts/me/passkeys', account, body);
}

export const removePasskey = (id: number) => post(`/accounts/me/passkeys/${id}/remove`, account);

export async function renewRecovery(): Promise<string> {
  const recovery_code = newRecoveryCode();
  await post('/accounts/me/recovery', account, { recovery_code });
  return recovery_code;
}

/**
 * The device forgets its session even when the server is not reached. A person who leaves, here or
 * by deleting the account, is not sent to the SSO provider to come straight back in.
 */
export async function signOut(): Promise<void> {
  takeAutoSignIn();
  try {
    await post('/accounts/me/sign-out', anyObject);
  } finally {
    await forgetSession();
  }
}

export async function deleteAccount(): Promise<void> {
  await post('/accounts/me/delete', anyObject);
  takeAutoSignIn();
  await forgetSession();
}

/** `pair`: a signed-in device's code; `approve`: a new device's. */
export type CodeKind = 'pair' | 'approve';

/** In the fragment, so no server log or Referer sees the code. */
export function codeLink(
  kind: CodeKind,
  code: string,
  origin: string = PUBLIC_ORIGIN || window.location.origin,
): string {
  return `${origin}/account#${new URLSearchParams({ [kind]: code }).toString()}`;
}

/** The code of this kind in a scanned link, or a typed code. */
export function codeInLink(kind: CodeKind, text: string): string | null {
  const trimmed = text.trim();
  const at = trimmed.indexOf('#');
  const raw = at < 0 ? trimmed : new URLSearchParams(trimmed.slice(at + 1)).get(kind);
  return raw === null ? null : normalizeSignInCode(raw);
}

/**
 * An approved device code's session, not kept yet (Fable review, A3): the person compares `check`
 * with the approving device's screen before `confirm` keeps it; `decline` ends it on the server.
 */
export interface DeviceClaim {
  check: string;
  confirm: () => Promise<void>;
  decline: () => Promise<void>;
}

export interface OfferedCode {
  code: string;
  link: string;
  /** ms since epoch */
  until: number;
  /** A device code's wait for approval. Null when it ran out first. */
  wait?: (signal: AbortSignal) => Promise<DeviceClaim | null>;
}

/** Ends a session this device collected but does not keep (not the stored one). */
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

export async function offerPairCode(): Promise<OfferedCode> {
  const code = newCode(SIGN_IN_CODE_LENGTH);
  await post('/accounts/me/pair', anyObject, { code });
  return { code, link: codeLink('pair', code), until: Date.now() + PAIR_CODE_TTL_SECONDS * 1000 };
}

/**
 * A new device offers a device code and waits for approval. The secret never leaves this device
 * before the claim, so no other device can collect the session; any account could approve the
 * code, so the session is kept only once the person confirms the check.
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

/** Returns the check both screens show. */
export const approveDeviceCode = async (code: string): Promise<string> =>
  (
    await post(
      '/accounts/me/device-code/approve',
      (json) => DeviceCodeApproved.safeParse(json).data,
      { code },
    )
  ).check;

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

/** "Firefox on Linux", from the user agent. */
export function deviceLabel(userAgent: string = navigator.userAgent): string {
  const browser = BROWSERS.find(([re]) => re.test(userAgent))?.[1] ?? 'A browser';
  const system = SYSTEMS.find(([re]) => re.test(userAgent))?.[1];
  return system === undefined ? browser : `${browser} on ${system}`;
}

/*
 * SSO (D57): the device makes its session before it leaves for the provider and keeps it aside
 * until the server says the sign-in worked. The server ties the sign-in to this browser with a
 * cookie, so a session made here only ever opens the account of the person who signs in here.
 */

const SSO_PENDING_KEY = 'sso_pending_session';

const startAnswer = (json: unknown) => SsoStartResponse.safeParse(json).data;
const assign = (url: string) => window.location.assign(url);

/**
 * Signs in (or makes the account) through SSO: the page leaves for the provider. `existingOnly`:
 * the screen went by itself, so an account is opened and never made.
 */
export async function startSsoSignIn({
  existingOnly = false,
  db = getDb(),
  go = assign,
}: {
  existingOnly?: boolean;
  db?: BalanceDb;
  go?: (url: string) => void;
} = {}): Promise<void> {
  const session = newGroupToken();
  await db.meta.put({ key: SSO_PENDING_KEY, value: session });
  const body: StartSsoRequest = existingOnly ? { session, existing_only: true } : { session };
  go((await post('/accounts/sso/start', startAnswer, body)).url);
}

/** Links SSO to the signed-in account: the page leaves for the provider. */
export async function startSsoLink(go: (url: string) => void = assign): Promise<void> {
  go((await post('/accounts/me/sso/start', startAnswer)).url);
}

/** The known result in `/account?sso=<result>`, or null. */
export function ssoResultIn(search: string): SsoResult | null {
  const raw = new URLSearchParams(search).get('sso');
  return SSO_RESULTS.find((r) => r === raw) ?? null;
}

/** A sign-in that worked keeps its session; any other end forgets it. Used once either way. */
export async function finishSso(result: SsoResult, db: BalanceDb = getDb()): Promise<void> {
  // Taken in one step, so a second return (the screen opened twice) finds nothing to keep.
  const row = await db.transaction('rw', ['meta'], async (tx) => {
    const pending = await tx.meta.get(SSO_PENDING_KEY);
    await tx.meta.delete(SSO_PENDING_KEY);
    return pending;
  });
  const session = typeof row?.value === 'string' ? row.value : null;
  if (session !== null && (result === 'signed_in' || result === 'created')) {
    await keepSession(session, db);
  }
}

/** The server refuses when no passkey is left. */
export const unlinkSso = () => post('/accounts/me/sso/unlink', account);

/** Removes the app passkeys and the recovery code; SSO is then the only way in. */
export const moveToSsoOnly = () => post('/accounts/me/sso/move', account);
