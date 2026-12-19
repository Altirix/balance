import { createHash, createHmac, randomUUID } from 'node:crypto';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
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
import type { SsoSetup } from '../accounts/sso/setup';
import { declareAccess } from '../auth/access';
import { accountAuth, type AccountAuthEnv } from '../auth/account-auth';
import { hasRecovery, readSsoLink } from '../db/account-sso';
import { ssoRoutes } from './account-sso';
import { hashGroupToken as hash } from '../auth/token';
import type { PasskeyConfig } from '../config';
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
import { refuseNonJson } from '../http/request';
import { utcDate } from '../local-date';
import { tooManyRequests, type RateLimits } from '../security/rate-limit';

/** Name of the site in the passkey prompt, and of an account the person gave no name. */
const RP_NAME = 'Balance';
const DEFAULT_ACCOUNT_NAME = 'Balance account';

/** Body of the options route of a new account: the name the passkey list shows. Not stored. */
const CreateOptionsRequest = z.strictObject({ name: z.optional(PasskeyLabel) });

/** Every refusal of the account routes: its status, error code and fixed message. */
const REFUSALS = {
  invalid: [400, 'invalid_request', 'Request body is invalid.'],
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

type Refusal = keyof typeof REFUSALS;

/**
 * What a route answers: the account (signed in or changed), a refusal, a plain body, or 429 with
 * `Retry-After` seconds. A wrong code (`code`) also uses the failed-auth budget of the IP, and once
 * that is spent the answer is 429; a code that ran out (`gone`) does not use it.
 */
type Reply =
  | { account: string; check?: string }
  | { refuse: Refusal | 'gone' }
  | { body: Record<string, unknown>; status?: 202 }
  | { limited: number };

/** The budgets of the account routes. */
type AccountLimits = Pick<
  RateLimits,
  | 'account'
  | 'devicePoll'
  | 'chargeAuthFailure'
  | 'checkAuthFailure'
  | 'takeAccountSession'
  | 'takeAccountCreate'
  | 'refundAccountCreate'
>;

/**
 * Who may call a route: any IP within its account budget, the device-code poll budget, a full
 * session, or any session, a link-only one included (D57).
 */
type Gate = 'ip' | 'poll' | 'session' | 'anySession';

interface Call<B> {
  body: B;
  accountId: string;
  sessionHash: Uint8Array;
  /** The request, for the routes that set a cookie or read one (D57). */
  c: Context;
}

export interface AccountRoutesOptions {
  passkey: PasskeyConfig;
  /** SSO sign-in (D57), or null when it is off. */
  sso?: SsoSetup | null;
  now?: () => Date;
}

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

/**
 * Runs a route that checks a short sign-in code (40 bits) that could be guessed, only while the IP
 * has failed-auth budget left (Fable review, A4). Else a spent budget would still answer a right
 * guess. Routes that check a 128-bit secret only charge a wrong one.
 */
const guessing =
  (limits: Pick<RateLimits, 'checkAuthFailure'>) =>
  <B>(run: (call: Call<B>) => Promise<Reply>) =>
  (call: Call<B>): Promise<Reply> => {
    const budget = limits.checkAuthFailure(call.c);
    return budget.allowed ? run(call) : Promise.resolve({ limited: budget.retryAfterSeconds });
  };

/** The shared parts of the account routes: the clock, the route runner, the passkey checks. */
function accountKit(db: Database, limits: AccountLimits, options: AccountRoutesOptions) {
  const { origin, rpId } = options.passkey;
  const sso = options.sso ?? null;
  /** True on an SSO-only server: passkeys, recovery codes and device codes do not sign in. */
  const ssoOnly = sso?.config.only === true;
  const now = () => options.now?.() ?? new Date();
  const today = () => utcDate(now());
  const later = (seconds: number) => new Date(now().getTime() + seconds * 1000);
  const routes = new Hono<AccountAuthEnv>();
  const gates: Record<Gate, MiddlewareHandler<AccountAuthEnv>> = {
    ip: declareAccess('public', limits.account),
    poll: declareAccess('public', limits.devicePoll),
    session: accountAuth(db, limits, { linkOnly: false, today }),
    anySession: accountAuth(db, limits, { linkOnly: true, today }),
  };

  async function send(c: Context, reply: Reply): Promise<Response> {
    if ('body' in reply) return c.json(reply.body, reply.status ?? 200);
    if ('limited' in reply) return tooManyRequests(c, reply.limited);
    if ('refuse' in reply) {
      if (reply.refuse === 'code') {
        const budget = limits.chargeAuthFailure(c);
        if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
      }
      const [status, code, message] = REFUSALS[reply.refuse === 'gone' ? 'code' : reply.refuse];
      return c.json(errorBody(code, message), status);
    }
    const body = await accountBody(db, reply.account, ssoOnly);
    if (body === null) return send(c, { refuse: 'no_account' });
    return c.json(reply.check === undefined ? body : { ...body, check: reply.check });
  }

  /** Adds one route: the gate, then the body (a fixed 400: bodies hold sessions and codes). */
  function on<S extends z.ZodMiniType>(
    path: string,
    gate: Gate,
    schema: S,
    run: (call: Call<z.infer<S>>) => Promise<Reply>,
  ): void {
    routes.post(path, gates[gate], async (c) => {
      const notJson = refuseNonJson(c);
      if (notJson !== null) return notJson;
      const body = schema.safeParse(await c.req.json().catch(() => undefined));
      if (!body.success) return send(c, { refuse: 'invalid' });
      const signedIn = gate === 'session' || gate === 'anySession';
      const call = {
        c,
        body: body.data,
        accountId: signedIn ? c.get('accountId') : '',
        sessionHash: signedIn ? c.get('sessionHash') : new Uint8Array(),
      };
      try {
        return await send(c, await run(call));
      } catch (err) {
        if (err instanceof AccountRefusal) return send(c, { refuse: err.reason });
        throw err;
      }
    });
  }

  /** Stores a passkey challenge and answers with it and the browser options. */
  async function offer(
    kind: Exclude<ChallengeKind, 'pair'>,
    opts: { challenge: string },
    accountId: string | null,
    id: string = randomUUID(),
  ): Promise<Reply> {
    await putChallenge(
      db,
      { id, kind, secret: opts.challenge, accountId },
      later(PASSKEY_CHALLENGE_TTL_SECONDS),
      now(),
    );
    return { body: { challenge_id: id, options: { ...opts } } satisfies PasskeyOptionsResponse };
  }

  const registration = (userName: string, accountId: string, exclude: string[] = []) =>
    registrationOptions(rpId, userName, accountId, exclude);

  /** Takes the challenge of a registration and checks the answer. Null when it does not check out. */
  async function registered(
    body: { challenge_id: string; answer: Record<string, unknown>; label: string },
    kind: 'register' | 'add_passkey',
    accountId: string | null,
  ): Promise<NewPasskey | null> {
    const challenge = await takeChallenge(db, body.challenge_id, kind, now());
    const answer = registrationAnswer(body.answer);
    if (challenge === null || challenge.accountId !== accountId || answer === null) return null;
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

  /** Runs `run` unless the server signs in through SSO only. */
  const closedWhenSsoOnly =
    <B>(run: (call: Call<B>) => Promise<Reply>) =>
    (call: Call<B>): Promise<Reply> =>
      ssoOnly ? Promise.resolve({ refuse: 'sso_only' }) : run(call);

  return {
    db,
    limits,
    routes,
    gates,
    sso,
    ssoOnly,
    closedWhenSsoOnly,
    guessing: guessing(limits),
    now,
    today,
    later,
    rpId,
    origin,
    send,
    on,
    offer,
    registration,
    registered,
  };
}

export type Kit = ReturnType<typeof accountKit>;

/** Routes of a device with no session yet: create, sign in, recover, pair. */
function signInRoutes(kit: Kit): void {
  const { db, limits, on, now, today, rpId, origin, offer, registration, registered } = kit;
  const { ssoOnly, closedWhenSsoOnly: open, guessing } = kit;
  // A new account: the challenge ID is the ID the account gets, so the passkey carries it.
  // On an SSO-only server a new account comes through SSO only (D57).
  on(
    '/accounts/options/create',
    'ip',
    CreateOptionsRequest,
    open(async ({ body }) => {
      const accountId = randomUUID();
      const opts = await registration(body.name ?? DEFAULT_ACCOUNT_NAME, accountId);
      return offer('register', opts, null, accountId);
    }),
  );

  on(
    '/accounts',
    'ip',
    CreateAccountRequest,
    open(async ({ body }) => {
      const passkey = await registered(body, 'register', null);
      if (passkey === null) return { refuse: 'passkey' };
      const accountId = body.challenge_id;
      const recoveryHash = hashRecovery(body.recovery_code);
      const sessionHash = hash(body.session);
      // Only a stored account keeps its place in the instance budget (Fable review, A5).
      const slot = limits.takeAccountCreate();
      if (!slot.allowed) return { limited: slot.retryAfterSeconds };
      try {
        await createAccount(db, { accountId, recoveryHash, passkey, sessionHash, date: today() });
      } catch (err) {
        limits.refundAccountCreate();
        throw err;
      }
      return { account: accountId };
    }),
  );

  // Discoverable passkeys: no list of credentials, so nothing about any account is shown.
  on('/accounts/options/sign-in', 'ip', z.unknown(), async () =>
    offer(
      'sign_in',
      await generateAuthenticationOptions({ rpID: rpId, userVerification: 'required' }),
      null,
    ),
  );

  on('/accounts/sign-in', 'ip', SignInRequest, async ({ body }) => {
    const challenge = await takeChallenge(db, body.challenge_id, 'sign_in', now());
    const answer = authenticationAnswer(body.answer);
    const key = answer === null ? null : await findPasskey(db, answer.id);
    if (challenge === null || answer === null || key === null) return { refuse: 'passkey' };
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
    const session = { counter: verified, sessionHash: hash(body.session), date: today() };
    await storeSignIn(db, key, { ...session, ssoOnly });
    return { account: key.accountId };
  });

  // A lost passkey: the recovery code signs this device in, is replaced, and other sessions end.
  on('/accounts/recover', 'ip', RecoverAccountRequest, async ({ body }) => {
    const accountId = await recoverAccount(db, {
      recoveryHash: hashRecovery(body.recovery_code),
      newRecoveryHash: hashRecovery(body.new_recovery_code),
      sessionHash: hash(body.session),
      date: today(),
      ssoOnly,
    });
    return accountId === null ? { refuse: 'code' } : { account: accountId };
  });

  on(
    '/accounts/pair',
    'ip',
    ClaimPairRequest,
    open(
      guessing(async ({ body }) => {
        const accountId = await claimPair(db, {
          codeHashHex: hashPairCode(body.code),
          sessionHash: hash(body.session),
          date: today(),
          now: now(),
        });
        return accountId === null ? { refuse: 'code' } : { account: accountId };
      }),
    ),
  );
}

/** Routes of a signed-in device. */
function signedInRoutes(kit: Kit): void {
  const { db, routes, gates, on, send, now, today, later, offer, registration, registered } = kit;
  const open = kit.closedWhenSsoOnly;
  routes.get('/accounts/me', gates.anySession, (c) => send(c, { account: c.get('accountId') }));

  on(
    '/accounts/me/options/passkey',
    'session',
    z.unknown(),
    open(async ({ accountId }) => {
      const info = await readAccount(db, accountId);
      const known = info?.passkeys.map((p) => p.credentialId) ?? [];
      return offer(
        'add_passkey',
        await registration(DEFAULT_ACCOUNT_NAME, accountId, known),
        accountId,
      );
    }),
  );

  on(
    '/accounts/me/passkeys',
    'session',
    AddPasskeyRequest,
    open(async ({ body, accountId }) => {
      const passkey = await registered(body, 'add_passkey', accountId);
      if (passkey === null) return { refuse: 'passkey' };
      await changePasskeys(db, accountId, { add: passkey, date: today() });
      return { account: accountId };
    }),
  );

  on(
    '/accounts/me/passkeys/:passkeyId/remove',
    'session',
    z.unknown(),
    async ({ c, accountId }) => {
      const id = Number(c.req.param('passkeyId'));
      const removed =
        Number.isSafeInteger(id) &&
        id >= 1 &&
        (await changePasskeys(db, accountId, { remove: id }));
      return removed ? { account: accountId } : { refuse: 'no_passkey' };
    },
  );

  on(
    '/accounts/me/recovery',
    'session',
    NewRecoveryCodeRequest,
    open(async ({ body, accountId }) => {
      await replaceRecovery(db, accountId, hashRecovery(body.recovery_code));
      return { account: accountId };
    }),
  );

  on(
    '/accounts/me/pair',
    'session',
    StartPairRequest,
    open(async ({ body, accountId }) => {
      const pair = {
        id: randomUUID(),
        kind: 'pair' as const,
        secret: hashPairCode(body.code),
        accountId,
      };
      // A code that is live for another account gets the same answer and stays theirs, so this
      // route says nothing about other people's codes (Fable review, A4). The new device's
      // sign-in then fails, and the person makes a new code: 40 bits rarely collide.
      try {
        await putChallenge(db, pair, later(PAIR_CODE_TTL_SECONDS), now());
      } catch (err) {
        if (!(err instanceof AccountRefusal && err.reason === 'in_use')) throw err;
      }
      return { body: { expires_in_seconds: PAIR_CODE_TTL_SECONDS } };
    }),
  );

  on('/accounts/me/sign-out', 'anySession', z.unknown(), async ({ sessionHash }) => {
    await endSession(db, sessionHash);
    return { body: { signed_out: true } };
  });

  // Its members stay in their groups, unlinked; each group logs it and its devices look again.
  on('/accounts/me/delete', 'anySession', z.unknown(), async ({ accountId }) => {
    const date = today();
    const groups = new Set<string>();
    await deleteAccount(db, accountId, async (tx, { groupId, memberId }) => {
      groups.add(groupId);
      await afterUnlink(tx, { groupId, memberId, date, kind: 'unlinked' }, memberId);
      await notifyGroupChanged(tx, groupId);
    });
    return { body: { deleted: true, groups: groups.size } };
  });
}

/** Device-code routes, the other way to add a device. */
function deviceCodeRoutes(kit: Kit): void {
  const { db, on, now, today, later, guessing } = kit;
  const open = kit.closedWhenSsoOnly;
  // Device codes: the new device offers a code and its secret's hash, a signed-in device approves
  // the code, and the new device collects a session with the secret it never sent before. Both
  // get the same check, and the new device keeps the session only if the person says it matches;
  // else it signs that session out (Fable review, A3).
  on(
    '/accounts/device-code',
    'ip',
    StartDeviceCodeRequest,
    open(async ({ body }) => {
      const code = { codeHash: hash(body.code), secretHash: hash(body.secret), label: body.label };
      await putDeviceCode(db, { ...code, expiresAt: later(PAIR_CODE_TTL_SECONDS) }, now());
      return { body: { expires_in: PAIR_CODE_TTL_SECONDS } };
    }),
  );

  on(
    '/accounts/device-code/claim',
    'poll',
    ClaimDeviceCodeRequest,
    open(async ({ body }) => {
      const found = await claimDeviceCode(db, {
        codeHash: hash(body.code),
        secretHash: hash(body.secret),
        sessionHash: hash(body.session),
        date: today(),
        now: now(),
      });
      if (found === 'waiting') return { body: { status: DEVICE_CODE_WAITING }, status: 202 };
      if (found === 'wrong') return { refuse: 'code' };
      if (found === 'gone') return { refuse: 'gone' };
      return { account: found.accountId, check: deviceCheck(found.accountId, found.secretHash) };
    }),
  );

  on(
    '/accounts/me/device-code/peek',
    'session',
    ApproveDeviceCodeRequest,
    open(
      guessing(async ({ body }) => {
        const label = await peekDeviceCode(db, hash(body.code), now());
        return label === null ? { refuse: 'code' } : { body: { label } };
      }),
    ),
  );

  on(
    '/accounts/me/device-code/approve',
    'session',
    ApproveDeviceCodeRequest,
    open(
      guessing(async ({ body, accountId }) => {
        const approved = await approveDeviceCode(db, hash(body.code), accountId, now());
        if (approved === null) return { refuse: 'code' };
        const answer: DeviceCodeApproved = { check: deviceCheck(accountId, approved.secretHash) };
        return { body: answer };
      }),
    ),
  );
}

/**
 * Account routes (D52) under the API prefix. Mounted only when `PASSKEY_ORIGIN` is set. No route
 * puts a session, code or key in a response, an error or a log. Sessions, codes and recovery codes
 * are made on the device; the server stores their SHA-256 only.
 */
export function accountRoutes(
  db: Database,
  limits: AccountLimits,
  options: AccountRoutesOptions,
): Hono<AccountAuthEnv> {
  const kit = accountKit(db, limits, options);
  signInRoutes(kit);
  signedInRoutes(kit);
  deviceCodeRoutes(kit);
  if (kit.sso !== null) ssoRoutes(kit, kit.sso);
  return kit.routes;
}
