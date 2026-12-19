import { createHash, createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod/mini';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { authenticationAnswer, registrationAnswer } from '../accounts/passkey-answer';
import {
  AddPasskeyRequest,
  ApproveDeviceCodeRequest,
  ClaimDeviceCodeRequest,
  ClaimPairRequest,
  CODE_INCORRECT_CODE,
  CreateAccountRequest,
  DEVICE_CHECK_LENGTH,
  DEVICE_CODE_WAITING,
  LAST_PASSKEY_CODE,
  LAST_WAY_IN_CODE,
  NO_SSO_CODE,
  NewRecoveryCodeRequest,
  PAIR_CODE_TTL_SECONDS,
  PASSKEY_CHALLENGE_TTL_SECONDS,
  PASSKEY_FAILED_CODE,
  PasskeyLabel,
  RecoverAccountRequest,
  SignInRequest,
  SSO_IN_USE_CODE,
  SSO_ONLY_CODE,
  SSO_UNAVAILABLE_CODE,
  StartDeviceCodeRequest,
  StartPairRequest,
  TOKEN_IN_USE_CODE,
  type AccountResponse,
  type DeviceCodeApproved,
  type PasskeyOptionsResponse,
} from '@balance/schema';
import { hasRecovery, readSsoLink } from '../db/account-sso';
import { hashGroupToken as hash } from '../auth/token';
import {
  AccountRefusal,
  approveDeviceCode,
  changePasskeys,
  claimDeviceCode,
  claimPair,
  createAccount,
  deleteAccount,
  endSession,
  findPasskey,
  peekDeviceCode,
  putChallenge,
  putDeviceCode,
  readAccount,
  recoverAccount,
  replaceRecovery,
  storeSignIn,
  takeChallenge,
  type ChallengeKind,
  type NewPasskey,
} from '../db/accounts';
import type { Database } from '../db/client';
import { notifyGroupChanged } from '../db/head-notify';
import { afterUnlink } from '../db/member-access';
import { errorBody } from '../http/errors';
import { feature, type Api, type ApiContext } from '../http/route';
import { utcDate } from '../local-date';
import { tooManyRequests } from '../security/rate-limit';

/** Name of the site in the passkey prompt, and of an account the person gave no name. */
const RP_NAME = 'Balance';
const DEFAULT_ACCOUNT_NAME = 'Balance account';

/** Body of the options route of a new account: the name the passkey list shows. Not stored. */
export const CreateOptionsRequest = z.strictObject({ name: z.optional(PasskeyLabel) });

/** Every refusal of the account routes: its status, error code and fixed message. */
const REFUSALS = {
  no_account: [404, 'not_found', 'No such account.'],
  no_passkey: [404, 'not_found', 'No such passkey.'],
  passkey: [403, PASSKEY_FAILED_CODE, 'The passkey could not be checked.'],
  code: [403, CODE_INCORRECT_CODE, 'The code is not right, or it ran out.'],
  in_use: [409, TOKEN_IN_USE_CODE, 'Make a new code and try again.'],
  passkey_limit: [409, 'passkey_limit', 'This account has too many passkeys.'],
  last_passkey: [409, LAST_PASSKEY_CODE, 'An account keeps at least one passkey.'],
  sso_only: [403, SSO_ONLY_CODE, 'Sign in through SSO.'],
  last_way_in: [409, LAST_WAY_IN_CODE, 'An account keeps at least one way to sign in.'],
  sso_in_use: [409, SSO_IN_USE_CODE, 'This SSO account is linked to another account.'],
  sso_linked: [409, SSO_IN_USE_CODE, 'This account is linked to another SSO account.'],
  no_sso: [409, NO_SSO_CODE, 'This account has no SSO link.'],
  sso_unavailable: [503, SSO_UNAVAILABLE_CODE, 'The SSO provider cannot be reached.'],
} as const;

export type Refusal = keyof typeof REFUSALS;

/**
 * What a route answers: the account (signed in or changed), a refusal, a plain body, or 429 with
 * `Retry-After` seconds. A wrong code (`code`) also uses the failed-auth budget of the IP, and once
 * that is spent the answer is 429; a code that ran out (`gone`) does not use it.
 */
export type Reply =
  | { account: string; check?: string }
  | { refuse: Refusal | 'gone' }
  | { body: Record<string, unknown>; status?: 202 }
  | { limited: number };

/** SHA-256 of a recovery code (125 random bits: a fast hash is enough). */
const hashRecovery = (code: string) =>
  new Uint8Array(createHash('sha256').update(code, 'utf8').digest());

/** SHA-256 hex of a pairing code, as `account_challenges.secret` stores it. */
const hashPairCode = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');

/**
 * The check of an approved device code (Fable review, A3): `DEVICE_CHECK_LENGTH` digits from an
 * HMAC of the approving account, keyed with the hash of the code's secret. The approving device
 * and the new device both get it; another account approving the code gets other digits, and no
 * one without the secret can work them out ahead.
 */
function deviceCheck(accountId: string, secretHash: Uint8Array): string {
  const mac = createHmac('sha256', secretHash).update(`device-check:${accountId}`, 'utf8').digest();
  const digits = mac.readUInt32BE(0) % 10 ** DEVICE_CHECK_LENGTH;
  return String(digits).padStart(DEVICE_CHECK_LENGTH, '0');
}

/** The 16 bytes of a UUID, as the WebAuthn user ID of an account. */
const uuidBytes = (id: string) => new Uint8Array(Buffer.from(id.replace(/-/g, ''), 'hex'));

/** Browser options for a new passkey of an account, never one of `exclude` again. */
const registrationOptions = (
  rpId: string,
  userName: string,
  accountId: string,
  exclude: string[],
) =>
  generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpId,
    userName,
    userID: uuidBytes(accountId),
    attestationType: 'none',
    excludeCredentials: exclude.map((id) => ({ id })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });

/** What the owner sees of an account, or null when it is gone. */
async function accountBody(
  db: Database,
  accountId: string,
  ssoOnly: boolean,
): Promise<AccountResponse | null> {
  const info = await readAccount(db, accountId);
  if (info === null) return null;
  const link = await readSsoLink(db, accountId);
  return {
    account_id: accountId,
    created_on: info.createdOn,
    passkeys: info.passkeys.map((p) => ({
      id: p.id,
      label: p.label,
      created_on: p.createdOn,
      last_used_on: p.lastUsedOn,
    })),
    sessions: info.sessions,
    sso: link === null ? null : { linked_on: link.linkedOn, last_used_on: link.lastUsedOn },
    recovery: await hasRecovery(db, accountId),
    // On an SSO-only server, an account with no link opens the account screen only (D57).
    link_only: ssoOnly && link === null,
  };
}

/** One call of an account route: the parsed body, and the session that the gate found. */
export interface Call<B> {
  c: ApiContext;
  api: Api;
  body: B;
  /** The signed-in account and its session hash; unset on the routes without a session. */
  accountId: string;
  sessionHash: Uint8Array;
}

type Run<B> = (call: Call<B>) => Promise<Reply>;

export const now = (api: Api) => api.now();
export const today = (api: Api) => utcDate(api.now());
export const later = (api: Api, seconds: number) => new Date(api.now().getTime() + seconds * 1000);
const passkeyOf = (api: Api) => feature(api.passkey);
/** True on an SSO-only server: passkeys, recovery codes and device codes do not sign in (D57). */
const ssoOnly = (api: Api) => api.sso?.config.only === true;

/** Sends what an account route answers. */
async function send(c: ApiContext, api: Api, reply: Reply): Promise<Response> {
  if ('body' in reply) return c.json(reply.body, reply.status ?? 200);
  if ('limited' in reply) return tooManyRequests(c, reply.limited);
  if ('refuse' in reply) {
    if (reply.refuse === 'code') {
      const budget = api.rate.chargeAuthFailure(c);
      if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
    }
    const [status, code, message] = REFUSALS[reply.refuse === 'gone' ? 'code' : reply.refuse];
    return c.json(errorBody(code, message), status);
  }
  const body = await accountBody(api.db, reply.account, ssoOnly(api));
  if (body === null) return send(c, api, { refuse: 'no_account' });
  return c.json(reply.check === undefined ? body : { ...body, check: reply.check });
}

/** The handler of an account route: runs `run` and sends its reply. Account refusals answer too. */
export const account =
  <B>(run: Run<B>) =>
  async (c: ApiContext, api: Api, body: B): Promise<Response> => {
    const call = { c, api, body, accountId: c.get('accountId'), sessionHash: c.get('sessionHash') };
    try {
      return await send(c, api, await run(call));
    } catch (err) {
      if (err instanceof AccountRefusal) return send(c, api, { refuse: err.reason });
      throw err;
    }
  };

/** Runs `run` unless the server signs in through SSO only. */
const open =
  <B>(run: Run<B>): Run<B> =>
  (call) =>
    ssoOnly(call.api) ? Promise.resolve({ refuse: 'sso_only' }) : run(call);

/**
 * Runs a route that checks a short sign-in code (40 bits) that could be guessed, only while the IP
 * has failed-auth budget left (Fable review, A4). Else a spent budget would still answer a right
 * guess. Routes that check a 128-bit secret only charge a wrong one.
 */
const guessing =
  <B>(run: Run<B>): Run<B> =>
  (call) => {
    const budget = call.api.rate.checkAuthFailure(call.c);
    return budget.allowed ? run(call) : Promise.resolve({ limited: budget.retryAfterSeconds });
  };

/** Stores a passkey challenge and answers with it and the browser options. */
async function offer(
  api: Api,
  kind: Exclude<ChallengeKind, 'pair'>,
  opts: { challenge: string },
  accountId: string | null,
  id: string = randomUUID(),
): Promise<Reply> {
  const challenge = { id, kind, secret: opts.challenge, accountId };
  await putChallenge(api.db, challenge, later(api, PASSKEY_CHALLENGE_TTL_SECONDS), now(api));
  return { body: { challenge_id: id, options: { ...opts } } satisfies PasskeyOptionsResponse };
}

const registration = (api: Api, userName: string, accountId: string, exclude: string[] = []) =>
  registrationOptions(passkeyOf(api).rpId, userName, accountId, exclude);

/** Takes the challenge of a registration and checks the answer. Null when it does not check out. */
async function registered(
  api: Api,
  body: { challenge_id: string; answer: Record<string, unknown>; label: string },
  kind: 'register' | 'add_passkey',
  accountId: string | null,
): Promise<NewPasskey | null> {
  const challenge = await takeChallenge(api.db, body.challenge_id, kind, now(api));
  const answer = registrationAnswer(body.answer);
  if (challenge === null || challenge.accountId !== accountId || answer === null) return null;
  const { origin, rpId } = passkeyOf(api);
  try {
    const result = await verifyRegistrationResponse({
      response: answer,
      expectedChallenge: challenge.secret,
      expectedOrigin: origin,
      expectedRPID: rpId,
      requireUserVerification: true,
    });
    if (!result.verified) return null;
    const { id, publicKey, counter, transports = [] } = result.registrationInfo.credential;
    return { credentialId: id, publicKey, counter, transports, label: body.label };
  } catch {
    return null;
  }
}

// --- A device with no session yet: create, sign in, recover, pair ------------------------------

/**
 * A new account: the challenge ID is the ID the account gets, so the passkey carries it. On an
 * SSO-only server a new account comes through SSO only (D57).
 */
export const createOptions = account(
  open(async ({ api, body }: Call<z.infer<typeof CreateOptionsRequest>>) => {
    const accountId = randomUUID();
    const opts = await registration(api, body.name ?? DEFAULT_ACCOUNT_NAME, accountId);
    return offer(api, 'register', opts, null, accountId);
  }),
);

export const create = account(
  open(async ({ api, body }: Call<CreateAccountRequest>) => {
    const passkey = await registered(api, body, 'register', null);
    if (passkey === null) return { refuse: 'passkey' };
    const accountId = body.challenge_id;
    const recoveryHash = hashRecovery(body.recovery_code);
    const sessionHash = hash(body.session);
    // Only a stored account keeps its place in the instance budget (Fable review, A5).
    const slot = api.rate.takeAccountCreate();
    if (!slot.allowed) return { limited: slot.retryAfterSeconds };
    try {
      const date = today(api);
      await createAccount(api.db, { accountId, recoveryHash, passkey, sessionHash, date });
    } catch (err) {
      api.rate.refundAccountCreate();
      throw err;
    }
    return { account: accountId };
  }),
);

/** Discoverable passkeys: no list of credentials, so nothing about any account is shown. */
export const signInOptions = account(async ({ api }: Call<unknown>) =>
  offer(
    api,
    'sign_in',
    await generateAuthenticationOptions({
      rpID: passkeyOf(api).rpId,
      userVerification: 'required',
    }),
    null,
  ),
);

export const signIn = account(async ({ api, body }: Call<SignInRequest>) => {
  const { db } = api;
  const challenge = await takeChallenge(db, body.challenge_id, 'sign_in', now(api));
  const answer = authenticationAnswer(body.answer);
  const key = answer === null ? null : await findPasskey(db, answer.id);
  if (challenge === null || answer === null || key === null) return { refuse: 'passkey' };
  const { origin, rpId } = passkeyOf(api);
  let verified: number;
  try {
    const result = await verifyAuthenticationResponse({
      response: answer,
      expectedChallenge: challenge.secret,
      expectedOrigin: origin,
      expectedRPID: rpId,
      requireUserVerification: true,
      credential: {
        id: key.credentialId,
        publicKey: new Uint8Array(key.publicKey),
        counter: key.counter,
        transports: key.transports,
      },
    });
    if (!result.verified) return { refuse: 'passkey' };
    verified = result.authenticationInfo.newCounter;
  } catch {
    return { refuse: 'passkey' };
  }
  // On an SSO-only server a linked account is refused here and an unlinked one gets a
  // link-only session (D57).
  const session = { counter: verified, sessionHash: hash(body.session), date: today(api) };
  await storeSignIn(db, key, { ...session, ssoOnly: ssoOnly(api) });
  return { account: key.accountId };
});

/** A lost passkey: the recovery code signs this device in, is replaced, and other sessions end. */
export const recover = account(async ({ api, body }: Call<RecoverAccountRequest>) => {
  const accountId = await recoverAccount(api.db, {
    recoveryHash: hashRecovery(body.recovery_code),
    newRecoveryHash: hashRecovery(body.new_recovery_code),
    sessionHash: hash(body.session),
    date: today(api),
    ssoOnly: ssoOnly(api),
  });
  return accountId === null ? { refuse: 'code' } : { account: accountId };
});

export const pair = account(
  open(
    guessing(async ({ api, body }: Call<ClaimPairRequest>) => {
      const accountId = await claimPair(api.db, {
        codeHashHex: hashPairCode(body.code),
        sessionHash: hash(body.session),
        date: today(api),
        now: now(api),
      });
      return accountId === null ? { refuse: 'code' } : { account: accountId };
    }),
  ),
);

// --- A signed-in device -----------------------------------------------------------------------

export const me = (c: ApiContext, api: Api) => send(c, api, { account: c.get('accountId') });

export const passkeyOptions = account(
  open(async ({ api, accountId }: Call<unknown>) => {
    const info = await readAccount(api.db, accountId);
    const known = info?.passkeys.map((p) => p.credentialId) ?? [];
    const opts = await registration(api, DEFAULT_ACCOUNT_NAME, accountId, known);
    return offer(api, 'add_passkey', opts, accountId);
  }),
);

export const addPasskey = account(
  open(async ({ api, body, accountId }: Call<AddPasskeyRequest>) => {
    const passkey = await registered(api, body, 'add_passkey', accountId);
    if (passkey === null) return { refuse: 'passkey' };
    await changePasskeys(api.db, accountId, { add: passkey, date: today(api) });
    return { account: accountId };
  }),
);

export const removePasskey = account(async ({ api, c, accountId }: Call<unknown>) => {
  const id = Number(c.req.param('passkeyId'));
  const removed =
    Number.isSafeInteger(id) &&
    id >= 1 &&
    (await changePasskeys(api.db, accountId, { remove: id }));
  return removed ? { account: accountId } : { refuse: 'no_passkey' };
});

export const newRecovery = account(
  open(async ({ api, body, accountId }: Call<NewRecoveryCodeRequest>) => {
    await replaceRecovery(api.db, accountId, hashRecovery(body.recovery_code));
    return { account: accountId };
  }),
);

export const startPair = account(
  open(async ({ api, body, accountId }: Call<StartPairRequest>) => {
    const pairCode = {
      id: randomUUID(),
      kind: 'pair' as const,
      secret: hashPairCode(body.code),
      accountId,
    };
    // A code that is live for another account gets the same answer and stays theirs, so this
    // route says nothing about other people's codes (Fable review, A4). The new device's
    // sign-in then fails, and the person makes a new code: 40 bits rarely collide.
    try {
      await putChallenge(api.db, pairCode, later(api, PAIR_CODE_TTL_SECONDS), now(api));
    } catch (err) {
      if (!(err instanceof AccountRefusal && err.reason === 'in_use')) throw err;
    }
    return { body: { expires_in_seconds: PAIR_CODE_TTL_SECONDS } };
  }),
);

export const signOut = account(async ({ api, sessionHash }: Call<unknown>) => {
  await endSession(api.db, sessionHash);
  return { body: { signed_out: true } };
});

/** Its members stay in their groups, unlinked; each group logs it and its devices look again. */
export const deleteMe = account(async ({ api, accountId }: Call<unknown>) => {
  const date = today(api);
  const groups = new Set<string>();
  await deleteAccount(api.db, accountId, async (tx, { groupId, memberId }) => {
    groups.add(groupId);
    await afterUnlink(tx, { groupId, memberId, date, kind: 'unlinked' }, memberId);
    await notifyGroupChanged(tx, groupId);
  });
  return { body: { deleted: true, groups: groups.size } };
});

// --- Device codes, the other way to add a device ----------------------------------------------
// The new device offers a code and its secret's hash, a signed-in device approves the code, and
// the new device collects a session with the secret it never sent before. Both get the same
// check, and the new device keeps the session only if the person says it matches; else it signs
// that session out (Fable review, A3).

export const startDeviceCode = account(
  open(async ({ api, body }: Call<StartDeviceCodeRequest>) => {
    const code = { codeHash: hash(body.code), secretHash: hash(body.secret), label: body.label };
    const expiresAt = later(api, PAIR_CODE_TTL_SECONDS);
    await putDeviceCode(api.db, { ...code, expiresAt }, now(api));
    return { body: { expires_in: PAIR_CODE_TTL_SECONDS } };
  }),
);

export const claimDevice = account(
  open(async ({ api, body }: Call<ClaimDeviceCodeRequest>) => {
    const found = await claimDeviceCode(api.db, {
      codeHash: hash(body.code),
      secretHash: hash(body.secret),
      sessionHash: hash(body.session),
      date: today(api),
      now: now(api),
    });
    if (found === 'waiting') return { body: { status: DEVICE_CODE_WAITING }, status: 202 };
    if (found === 'wrong') return { refuse: 'code' };
    if (found === 'gone') return { refuse: 'gone' };
    return { account: found.accountId, check: deviceCheck(found.accountId, found.secretHash) };
  }),
);

export const peekDevice = account(
  open(
    guessing(async ({ api, body }: Call<ApproveDeviceCodeRequest>) => {
      const label = await peekDeviceCode(api.db, hash(body.code), now(api));
      return label === null ? { refuse: 'code' } : { body: { label } };
    }),
  ),
);

export const approveDevice = account(
  open(
    guessing(async ({ api, body, accountId }: Call<ApproveDeviceCodeRequest>) => {
      const approved = await approveDeviceCode(api.db, hash(body.code), accountId, now(api));
      if (approved === null) return { refuse: 'code' };
      const answer: DeviceCodeApproved = { check: deviceCheck(accountId, approved.secretHash) };
      return { body: answer };
    }),
  ),
);
