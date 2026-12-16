import { createHash, randomUUID } from 'node:crypto';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { z } from 'zod/mini';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  AddPasskeyRequest,
  ApproveDeviceCodeRequest,
  ClaimDeviceCodeRequest,
  ClaimPairRequest,
  CODE_INCORRECT_CODE,
  CreateAccountRequest,
  DEVICE_CODE_WAITING,
  LAST_PASSKEY_CODE,
  NewRecoveryCodeRequest,
  PAIR_CODE_TTL_SECONDS,
  PASSKEY_CHALLENGE_TTL_SECONDS,
  PASSKEY_FAILED_CODE,
  PasskeyLabel,
  RecoverAccountRequest,
  SignInRequest,
  StartDeviceCodeRequest,
  StartPairRequest,
  TOKEN_IN_USE_CODE,
  type AccountResponse,
  type PasskeyOptionsResponse,
} from '@balance/schema';
import { accountAuth, type AccountAuthEnv } from '../auth/account-auth';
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
import { logSecurity, settleAdmins } from '../db/group-admins';
import { notifyGroupChanged } from '../db/head-notify';
import { dropReset } from '../db/member-resets';
import { errorBody } from '../http/errors';
import { utcDate } from '../local-date';
import type { RateLimits } from '../security/rate-limit';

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
} as const;

type Refusal = keyof typeof REFUSALS;

/**
 * What a route answers: the account (signed in or changed), a refusal, or a plain body. A wrong
 * code (`code`) also uses the failed-auth budget of the IP; a code that ran out (`gone`) does not.
 */
type Reply =
  | { account: string }
  | { refuse: Refusal | 'gone' }
  | { body: Record<string, unknown>; status?: 202 };

/** Who may call a route: any IP within its account budget, the device-code poll budget, or a session. */
type Gate = 'ip' | 'poll' | 'session';

interface Call<B> {
  body: B;
  accountId: string;
  sessionHash: Uint8Array;
}

export interface AccountRoutesOptions {
  passkey: PasskeyConfig;
  now?: () => Date;
}

/** SHA-256 of a recovery code (125 random bits: a fast hash is enough). */
const hashRecovery = (code: string) =>
  new Uint8Array(createHash('sha256').update(code, 'utf8').digest());

/** SHA-256 hex of a pairing code, as `account_challenges.secret` stores it. */
const hashPairCode = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');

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

/** The shared parts of the account routes: the clock, the route runner, the passkey checks. */
function accountKit(
  db: Database,
  limits: Pick<RateLimits, 'account' | 'devicePoll' | 'chargeAuthFailure'>,
  options: AccountRoutesOptions,
) {
  const { origin, rpId } = options.passkey;
  const now = () => options.now?.() ?? new Date();
  const today = () => utcDate(now());
  const later = (seconds: number) => new Date(now().getTime() + seconds * 1000);
  const routes = new Hono<AccountAuthEnv>();
  const gates: Record<Gate, MiddlewareHandler<AccountAuthEnv>> = {
    ip: limits.account,
    poll: limits.devicePoll,
    session: accountAuth(db, limits),
  };

  async function send(c: Context, reply: Reply): Promise<Response> {
    if ('body' in reply) return c.json(reply.body, reply.status ?? 200);
    if ('refuse' in reply) {
      if (reply.refuse === 'code') limits.chargeAuthFailure(c);
      const [status, code, message] = REFUSALS[reply.refuse === 'gone' ? 'code' : reply.refuse];
      return c.json(errorBody(code, message), status);
    }
    const info = await readAccount(db, reply.account);
    if (info === null) return send(c, { refuse: 'no_account' });
    const body: AccountResponse = {
      account_id: reply.account,
      created_on: info.createdOn,
      passkeys: info.passkeys.map((p) => ({
        id: p.id,
        label: p.label,
        created_on: p.createdOn,
        last_used_on: p.lastUsedOn,
      })),
      sessions: info.sessions,
    };
    return c.json(body);
  }

  /** Adds one route: the gate, then the body (a fixed 400: bodies hold sessions and codes). */
  function on<S extends z.ZodMiniType>(
    path: string,
    gate: Gate,
    schema: S,
    run: (call: Call<z.infer<S>>) => Promise<Reply>,
  ): void {
    routes.post(path, gates[gate], async (c) => {
      const body = schema.safeParse(await c.req.json().catch(() => undefined));
      if (!body.success) return send(c, { refuse: 'invalid' });
      const signedIn = gate === 'session';
      const call = {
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
    if (challenge === null || challenge.accountId !== accountId) return null;
    try {
      const result = await verifyRegistrationResponse({
        response: body.answer as unknown as RegistrationResponseJSON,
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

  return {
    db,
    routes,
    gates,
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

type Kit = ReturnType<typeof accountKit>;

/** Routes of a device with no session yet: create, sign in, recover, pair. */
function signInRoutes(kit: Kit): void {
  const { db, on, now, today, rpId, origin, offer, registration, registered } = kit;
  // A new account: the challenge ID is the ID the account gets, so the passkey carries it.
  on('/accounts/options/create', 'ip', CreateOptionsRequest, async ({ body }) => {
    const accountId = randomUUID();
    const opts = await registration(body.name ?? DEFAULT_ACCOUNT_NAME, accountId);
    return offer('register', opts, null, accountId);
  });

  on('/accounts', 'ip', CreateAccountRequest, async ({ body }) => {
    const passkey = await registered(body, 'register', null);
    if (passkey === null) return { refuse: 'passkey' };
    const accountId = body.challenge_id;
    const recoveryHash = hashRecovery(body.recovery_code);
    const sessionHash = hash(body.session);
    await createAccount(db, { accountId, recoveryHash, passkey, sessionHash, date: today() });
    return { account: accountId };
  });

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
    const answer = body.answer as unknown as AuthenticationResponseJSON;
    const key = typeof answer.id === 'string' ? await findPasskey(db, answer.id) : null;
    if (challenge === null || key === null) return { refuse: 'passkey' };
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
          transports: key.transports as never,
        },
      });
      if (!result.verified) return { refuse: 'passkey' };
      const counter = result.authenticationInfo.newCounter;
      await storeSignIn(db, key, { counter, sessionHash: hash(body.session), date: today() });
      return { account: key.accountId };
    } catch {
      return { refuse: 'passkey' };
    }
  });

  // A lost passkey: the recovery code signs this device in, is replaced, and other sessions end.
  on('/accounts/recover', 'ip', RecoverAccountRequest, async ({ body }) => {
    const accountId = await recoverAccount(db, {
      recoveryHash: hashRecovery(body.recovery_code),
      newRecoveryHash: hashRecovery(body.new_recovery_code),
      sessionHash: hash(body.session),
      date: today(),
    });
    return accountId === null ? { refuse: 'code' } : { account: accountId };
  });

  on('/accounts/pair', 'ip', ClaimPairRequest, async ({ body }) => {
    const accountId = await claimPair(db, {
      codeHashHex: hashPairCode(body.code),
      sessionHash: hash(body.session),
      date: today(),
      now: now(),
    });
    return accountId === null ? { refuse: 'code' } : { account: accountId };
  });
}

/** Routes of a signed-in device. */
function signedInRoutes(kit: Kit): void {
  const { db, routes, gates, on, send, now, today, later, offer, registration, registered } = kit;
  routes.get('/accounts/me', gates.session, (c) => send(c, { account: c.get('accountId') }));

  on('/accounts/me/options/passkey', 'session', z.unknown(), async ({ accountId }) => {
    const info = await readAccount(db, accountId);
    const known = info?.passkeys.map((p) => p.credentialId) ?? [];
    return offer(
      'add_passkey',
      await registration(DEFAULT_ACCOUNT_NAME, accountId, known),
      accountId,
    );
  });

  on('/accounts/me/passkeys', 'session', AddPasskeyRequest, async ({ body, accountId }) => {
    const passkey = await registered(body, 'add_passkey', accountId);
    if (passkey === null) return { refuse: 'passkey' };
    await changePasskeys(db, accountId, { add: passkey, date: today() });
    return { account: accountId };
  });

  routes.post('/accounts/me/passkeys/:passkeyId/remove', gates.session, async (c) => {
    const accountId = c.get('accountId');
    const id = Number(c.req.param('passkeyId'));
    try {
      const removed =
        Number.isSafeInteger(id) &&
        id >= 1 &&
        (await changePasskeys(db, accountId, { remove: id }));
      return await send(c, removed ? { account: accountId } : { refuse: 'no_passkey' });
    } catch (err) {
      if (err instanceof AccountRefusal) return send(c, { refuse: err.reason });
      throw err;
    }
  });

  on('/accounts/me/recovery', 'session', NewRecoveryCodeRequest, async ({ body, accountId }) => {
    await replaceRecovery(db, accountId, hashRecovery(body.recovery_code));
    return { account: accountId };
  });

  on('/accounts/me/pair', 'session', StartPairRequest, async ({ body, accountId }) => {
    const pair = {
      id: randomUUID(),
      kind: 'pair' as const,
      secret: hashPairCode(body.code),
      accountId,
    };
    await putChallenge(db, pair, later(PAIR_CODE_TTL_SECONDS), now());
    return { body: { expires_in_seconds: PAIR_CODE_TTL_SECONDS } };
  });

  on('/accounts/me/sign-out', 'session', z.unknown(), async ({ sessionHash }) => {
    await endSession(db, sessionHash);
    return { body: { signed_out: true } };
  });

  // Its members stay in their groups, unlinked; each group logs it and its devices look again.
  on('/accounts/me/delete', 'session', z.unknown(), async ({ accountId }) => {
    const date = today();
    const groups = new Set<string>();
    await deleteAccount(db, accountId, async (tx, { groupId, memberId }) => {
      groups.add(groupId);
      await dropReset(tx, groupId, memberId);
      await logSecurity(tx, { groupId, date, memberId, kind: 'unlinked', actor: memberId });
      await settleAdmins(tx, groupId, date);
      await notifyGroupChanged(tx, groupId);
    });
    return { body: { deleted: true, groups: groups.size } };
  });
}

/** Device-code routes, the other way to add a device. */
function deviceCodeRoutes(kit: Kit): void {
  const { db, on, now, today, later } = kit;
  // Device codes: the new device offers a code and its secret's hash, a signed-in device approves
  // the code, and the new device collects a session with the secret it never sent before.
  on('/accounts/device-code', 'ip', StartDeviceCodeRequest, async ({ body }) => {
    const code = { codeHash: hash(body.code), secretHash: hash(body.secret), label: body.label };
    await putDeviceCode(db, { ...code, expiresAt: later(PAIR_CODE_TTL_SECONDS) }, now());
    return { body: { expires_in: PAIR_CODE_TTL_SECONDS } };
  });

  on('/accounts/device-code/claim', 'poll', ClaimDeviceCodeRequest, async ({ body }) => {
    const found = await claimDeviceCode(db, {
      codeHash: hash(body.code),
      secretHash: hash(body.secret),
      sessionHash: hash(body.session),
      date: today(),
      now: now(),
    });
    if (found === 'waiting') return { body: { status: DEVICE_CODE_WAITING }, status: 202 };
    if (found === 'wrong') return { refuse: 'code' };
    return found === 'gone' ? { refuse: 'gone' } : { account: found.accountId };
  });

  on('/accounts/me/device-code/peek', 'session', ApproveDeviceCodeRequest, async ({ body }) => {
    const label = await peekDeviceCode(db, hash(body.code), now());
    return label === null ? { refuse: 'code' } : { body: { label } };
  });

  on(
    '/accounts/me/device-code/approve',
    'session',
    ApproveDeviceCodeRequest,
    async ({ body, accountId }) => {
      const approved = await approveDeviceCode(db, hash(body.code), accountId, now());
      return approved ? { body: {} } : { refuse: 'code' };
    },
  );
}

/**
 * Account routes (D52) under the API prefix. Mounted only when `PASSKEY_ORIGIN` is set. No route
 * puts a session, code or key in a response, an error or a log. Sessions, codes and recovery codes
 * are made on the device; the server stores their SHA-256 only.
 */
export function accountRoutes(
  db: Database,
  limits: Pick<RateLimits, 'account' | 'devicePoll' | 'chargeAuthFailure'>,
  options: AccountRoutesOptions,
): Hono<AccountAuthEnv> {
  const kit = accountKit(db, limits, options);
  signInRoutes(kit);
  signedInRoutes(kit);
  deviceCodeRoutes(kit);
  return kit.routes;
}
