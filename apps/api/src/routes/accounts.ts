import { createHash, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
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
  type DeviceCodeInfo,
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
import { hashGroupToken } from '../auth/token';
import type { PasskeyConfig } from '../config';
import {
  addPasskey,
  claimPair,
  createAccount,
  credentialIdsOf,
  deleteAccount,
  endSession,
  findPasskey,
  PasskeyInUseError,
  PasskeyLimitError,
  putChallenge,
  readAccount,
  recoverAccount,
  RecoveryInUseError,
  removePasskey,
  replaceRecovery,
  storeSignIn,
  takeChallenge,
  type NewPasskey,
  type StoredPasskey,
} from '../db/accounts';
import type { Database } from '../db/client';
import {
  approveDeviceCode,
  claimDeviceCode,
  DeviceCodeInUseError,
  peekDeviceCode,
  putDeviceCode,
} from '../db/device-codes';
import { logSecurity, settleAdmins } from '../db/group-admins';
import { utcDate } from '../db/group-security';
import { dropReset } from '../db/member-resets';
import { notifyGroupChanged } from '../db/head-notify';
import { errorBody } from '../http/errors';
import type { RateLimits } from '../security/rate-limit';

/** Name of the site in the passkey prompt. */
const RP_NAME = 'Balance';

/** Name of an account in the passkey list of the device when the person gave none. */
const DEFAULT_ACCOUNT_NAME = 'Balance account';

/** Body of the options route of a new account: the name the passkey list shows. Not stored. */
const CreateOptionsRequest = z.strictObject({ name: PasskeyLabel.optional() });

/** Options of `accountRoutes`. */
export interface AccountRoutesOptions {
  passkey: PasskeyConfig;
  /** Clock. Tests only. */
  now?: () => Date;
}

/** Reads a JSON body with a fixed 400: these bodies hold sessions and codes. */
async function readBody<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    raw = undefined;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json(errorBody('invalid_request', 'Request body is invalid.'), 400),
    };
  }
  return { ok: true, data: parsed.data };
}

/** SHA-256 of a recovery code. 125 random bits: a fast hash is enough. */
function hashRecovery(code: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(code, 'utf8').digest());
}

/** SHA-256 hex of a pairing code, as `account_challenges.secret` stores it. */
function hashPairCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

/** The 16 bytes of a UUID, as the WebAuthn user ID of an account. */
function uuidBytes(id: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(id.replace(/-/g, ''), 'hex'));
}

function passkeyFailed(c: Context): Response {
  return c.json(errorBody(PASSKEY_FAILED_CODE, 'The passkey could not be checked.'), 403);
}

function codeIncorrect(c: Context): Response {
  return c.json(errorBody(CODE_INCORRECT_CODE, 'The code is not right, or it ran out.'), 403);
}

function secretInUse(c: Context): Response {
  return c.json(errorBody(TOKEN_IN_USE_CODE, 'Make a new code and try again.'), 409);
}

/** Shared parts of the account routes: the clock, the passkey checks, the account body. */
function accountKit(db: Database, options: AccountRoutesOptions) {
  const { origin, rpId } = options.passkey;
  const now = () => options.now?.() ?? new Date();
  const today = () => utcDate(now());
  const expiry = (seconds: number) => new Date(now().getTime() + seconds * 1000);

  /** Checks a registration answer against a challenge. Null when it does not check out. */
  async function checkRegistration(
    answer: Record<string, unknown>,
    challenge: string,
    label: string,
  ): Promise<NewPasskey | null> {
    try {
      const result = await verifyRegistrationResponse({
        response: answer as unknown as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpId,
        requireUserVerification: true,
      });
      if (!result.verified) return null;
      const { credential } = result.registrationInfo;
      return {
        credentialId: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        transports: credential.transports ?? [],
        label,
      };
    } catch {
      return null;
    }
  }

  async function account(c: Context, accountId: string): Promise<Response> {
    const info = await readAccount(db, accountId);
    if (info === null) return c.json(errorBody('not_found', 'No such account.'), 404);
    const body: AccountResponse = {
      account_id: info.accountId,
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

  /** Checks a sign-in answer: the stored passkey and its new counter, or null. */
  async function checkSignIn(
    raw: Record<string, unknown>,
    challenge: string,
  ): Promise<{ stored: StoredPasskey; counter: number } | null> {
    const answer = raw as unknown as AuthenticationResponseJSON;
    const credentialId = typeof answer.id === 'string' ? answer.id : '';
    const stored = credentialId === '' ? null : await findPasskey(db, credentialId);
    if (stored === null) return null;
    try {
      const result = await verifyAuthenticationResponse({
        response: answer,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpId,
        requireUserVerification: true,
        credential: {
          id: stored.credentialId,
          publicKey: new Uint8Array(stored.publicKey),
          counter: stored.counter,
          transports: stored.transports as never,
        },
      });
      return result.verified ? { stored, counter: result.authenticationInfo.newCounter } : null;
    } catch {
      return null;
    }
  }

  return { rpId, now, today, expiry, checkRegistration, checkSignIn, account };
}

type Kit = ReturnType<typeof accountKit>;

/** Account routes of a device with no session yet: create, sign in, recover, pair. */
function publicAccountRoutes(
  db: Database,
  limits: Pick<RateLimits, 'account' | 'chargeAuthFailure'>,
  kit: Kit,
): Hono {
  const routes = new Hono();
  const { rpId, now, today, expiry, checkRegistration, checkSignIn, account } = kit;

  routes.post('/accounts/options/create', limits.account, async (c) => {
    const body = await readBody(c, CreateOptionsRequest);
    if (!body.ok) return body.response;
    // The challenge ID is the ID the new account gets, so the passkey carries it as its user ID.
    const accountId = randomUUID();
    const opts = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: rpId,
      userName: body.data.name ?? DEFAULT_ACCOUNT_NAME,
      userID: uuidBytes(accountId),
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    await putChallenge(
      db,
      {
        id: accountId,
        kind: 'register',
        secret: opts.challenge,
        accountId: null,
        expiresAt: expiry(PASSKEY_CHALLENGE_TTL_SECONDS),
      },
      now(),
    );
    const out: PasskeyOptionsResponse = { challenge_id: accountId, options: { ...opts } };
    return c.json(out);
  });

  routes.post('/accounts', limits.account, async (c) => {
    const body = await readBody(c, CreateAccountRequest);
    if (!body.ok) return body.response;
    const challenge = await takeChallenge(db, body.data.challenge_id, 'register', now());
    if (challenge === null) return passkeyFailed(c);
    const passkey = await checkRegistration(body.data.answer, challenge.secret, body.data.label);
    if (passkey === null) return passkeyFailed(c);
    try {
      await createAccount(db, {
        accountId: body.data.challenge_id,
        recoveryHash: hashRecovery(body.data.recovery_code),
        passkey,
        sessionHash: hashGroupToken(body.data.session),
        date: today(),
      });
    } catch (err) {
      if (err instanceof RecoveryInUseError || err instanceof PasskeyInUseError) {
        return secretInUse(c);
      }
      throw err;
    }
    return account(c, body.data.challenge_id);
  });

  routes.post('/accounts/options/sign-in', limits.account, async (c) => {
    // Discoverable passkeys: no list of credentials, so nothing about any account is shown.
    const opts = await generateAuthenticationOptions({ rpID: rpId, userVerification: 'required' });
    const id = randomUUID();
    await putChallenge(
      db,
      {
        id,
        kind: 'sign_in',
        secret: opts.challenge,
        accountId: null,
        expiresAt: expiry(PASSKEY_CHALLENGE_TTL_SECONDS),
      },
      now(),
    );
    const out: PasskeyOptionsResponse = { challenge_id: id, options: { ...opts } };
    return c.json(out);
  });

  routes.post('/accounts/sign-in', limits.account, async (c) => {
    const body = await readBody(c, SignInRequest);
    if (!body.ok) return body.response;
    const challenge = await takeChallenge(db, body.data.challenge_id, 'sign_in', now());
    if (challenge === null) return passkeyFailed(c);
    const checked = await checkSignIn(body.data.answer, challenge.secret);
    if (checked === null) return passkeyFailed(c);
    const { stored, counter } = checked;
    await storeSignIn(db, {
      passkeyId: stored.id,
      accountId: stored.accountId,
      counter,
      sessionHash: hashGroupToken(body.data.session),
      date: today(),
    });
    return account(c, stored.accountId);
  });

  return routes;
}

/** Account routes that sign a device in with a code: the recovery code, or a pairing code. */
function codeAccountRoutes(
  db: Database,
  limits: Pick<RateLimits, 'account' | 'chargeAuthFailure'>,
  kit: Kit,
): Hono {
  const routes = new Hono();
  const { now, today, account } = kit;

  routes.post('/accounts/recover', limits.account, async (c) => {
    const body = await readBody(c, RecoverAccountRequest);
    if (!body.ok) return body.response;
    let accountId: string | null;
    try {
      accountId = await recoverAccount(db, {
        recoveryHash: hashRecovery(body.data.recovery_code),
        newRecoveryHash: hashRecovery(body.data.new_recovery_code),
        sessionHash: hashGroupToken(body.data.session),
        date: today(),
      });
    } catch (err) {
      if (err instanceof RecoveryInUseError) return secretInUse(c);
      throw err;
    }
    if (accountId === null) {
      // A wrong code also uses the failed-auth budget of the IP.
      limits.chargeAuthFailure(c);
      return codeIncorrect(c);
    }
    return account(c, accountId);
  });

  routes.post('/accounts/pair', limits.account, async (c) => {
    const body = await readBody(c, ClaimPairRequest);
    if (!body.ok) return body.response;
    const accountId = await claimPair(db, {
      codeHashHex: hashPairCode(body.data.code),
      sessionHash: hashGroupToken(body.data.session),
      date: today(),
      now: now(),
    });
    if (accountId === null) {
      limits.chargeAuthFailure(c);
      return codeIncorrect(c);
    }
    return account(c, accountId);
  });

  return routes;
}

/** Account routes of a signed-in device. */
function signedInAccountRoutes(
  db: Database,
  limits: Pick<RateLimits, 'chargeAuthFailure'>,
  kit: Kit,
): Hono<AccountAuthEnv> {
  const routes = new Hono<AccountAuthEnv>();
  const signedIn = accountAuth(db, limits);
  const { rpId, now, today, expiry, checkRegistration, account } = kit;

  routes.get('/accounts/me', signedIn, (c) => account(c, c.get('accountId')));

  routes.post('/accounts/me/options/passkey', signedIn, async (c) => {
    const accountId = c.get('accountId');
    const existing = await credentialIdsOf(db, accountId);
    const opts = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: rpId,
      userName: DEFAULT_ACCOUNT_NAME,
      userID: uuidBytes(accountId),
      attestationType: 'none',
      excludeCredentials: existing.map((id) => ({ id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    const id = randomUUID();
    await putChallenge(
      db,
      {
        id,
        kind: 'add_passkey',
        secret: opts.challenge,
        accountId,
        expiresAt: expiry(PASSKEY_CHALLENGE_TTL_SECONDS),
      },
      now(),
    );
    const out: PasskeyOptionsResponse = { challenge_id: id, options: { ...opts } };
    return c.json(out);
  });

  routes.post('/accounts/me/passkeys', signedIn, async (c) => {
    const accountId = c.get('accountId');
    const body = await readBody(c, AddPasskeyRequest);
    if (!body.ok) return body.response;
    const challenge = await takeChallenge(db, body.data.challenge_id, 'add_passkey', now());
    if (challenge?.accountId !== accountId) return passkeyFailed(c);
    const passkey = await checkRegistration(body.data.answer, challenge.secret, body.data.label);
    if (passkey === null) return passkeyFailed(c);
    try {
      await addPasskey(db, accountId, passkey, today());
    } catch (err) {
      if (err instanceof PasskeyInUseError) return secretInUse(c);
      if (err instanceof PasskeyLimitError) {
        return c.json(errorBody('passkey_limit', 'This account has too many passkeys.'), 409);
      }
      throw err;
    }
    return account(c, accountId);
  });

  routes.post('/accounts/me/passkeys/:passkeyId/remove', signedIn, async (c) => {
    const accountId = c.get('accountId');
    const id = Number(c.req.param('passkeyId'));
    if (!Number.isSafeInteger(id) || id < 1)
      return c.json(errorBody('not_found', 'No such passkey.'), 404);
    try {
      if (!(await removePasskey(db, accountId, id))) {
        return c.json(errorBody('not_found', 'No such passkey.'), 404);
      }
    } catch (err) {
      if (err instanceof PasskeyLimitError) {
        return c.json(errorBody(LAST_PASSKEY_CODE, 'An account keeps at least one passkey.'), 409);
      }
      throw err;
    }
    return account(c, accountId);
  });

  routes.post('/accounts/me/recovery', signedIn, async (c) => {
    const body = await readBody(c, NewRecoveryCodeRequest);
    if (!body.ok) return body.response;
    try {
      await replaceRecovery(db, c.get('accountId'), hashRecovery(body.data.recovery_code));
    } catch (err) {
      if (err instanceof RecoveryInUseError) return secretInUse(c);
      throw err;
    }
    return account(c, c.get('accountId'));
  });

  routes.post('/accounts/me/pair', signedIn, async (c) => {
    const body = await readBody(c, StartPairRequest);
    if (!body.ok) return body.response;
    try {
      await putChallenge(
        db,
        {
          id: randomUUID(),
          kind: 'pair',
          secret: hashPairCode(body.data.code),
          accountId: c.get('accountId'),
          expiresAt: expiry(PAIR_CODE_TTL_SECONDS),
        },
        now(),
      );
    } catch {
      return secretInUse(c);
    }
    return c.json({ expires_in_seconds: PAIR_CODE_TTL_SECONDS });
  });

  routes.post('/accounts/me/sign-out', signedIn, async (c) => {
    await endSession(db, c.get('sessionHash'));
    return c.json({ signed_out: true });
  });

  routes.post('/accounts/me/delete', signedIn, async (c) => {
    const date = today();
    const groupIds = await deleteAccount(db, c.get('accountId'), async (tx, link) => {
      await dropReset(tx, link.groupId, link.memberId);
      const entry = { groupId: link.groupId, date, memberId: link.memberId };
      await logSecurity(tx, { ...entry, kind: 'unlinked', actor: link.memberId });
      await settleAdmins(tx, link.groupId, date);
      // Devices of the group look at the links again.
      await notifyGroupChanged(tx, link.groupId);
    });
    return c.json({ deleted: true, groups: groupIds.length });
  });

  return routes;
}

/**
 * Device code routes (D52): the other way to add a device. The new device offers a code and its
 * secret's hash, a signed-in device approves the code, and the new device collects a session with
 * the secret. The code is only a name; the secret never leaves the new device before the claim.
 */
function deviceCodeRoutes(
  db: Database,
  limits: Pick<RateLimits, 'account' | 'devicePoll' | 'chargeAuthFailure'>,
  kit: Kit,
): Hono<AccountAuthEnv> {
  const routes = new Hono<AccountAuthEnv>();
  const { now, today, expiry, account } = kit;

  routes.post('/accounts/device-code', limits.account, async (c) => {
    const body = await readBody(c, StartDeviceCodeRequest);
    if (!body.ok) return body.response;
    try {
      await putDeviceCode(db, {
        codeHash: hashGroupToken(body.data.code),
        secretHash: hashGroupToken(body.data.secret),
        label: body.data.label,
        expiresAt: expiry(PAIR_CODE_TTL_SECONDS),
        now: now(),
      });
    } catch (err) {
      if (err instanceof DeviceCodeInUseError) return secretInUse(c);
      throw err;
    }
    return c.json({ expires_in: PAIR_CODE_TTL_SECONDS });
  });

  routes.post('/accounts/device-code/claim', limits.devicePoll, async (c) => {
    const body = await readBody(c, ClaimDeviceCodeRequest);
    if (!body.ok) return body.response;
    const found = await claimDeviceCode(db, {
      codeHash: hashGroupToken(body.data.code),
      secretHash: hashGroupToken(body.data.secret),
      sessionHash: hashGroupToken(body.data.session),
      date: today(),
      now: now(),
    });
    if (found.kind === 'waiting') return c.json({ status: DEVICE_CODE_WAITING }, 202);
    if (found.kind === 'signed_in') return account(c, found.accountId);
    if (found.kind === 'wrong') limits.chargeAuthFailure(c);
    return codeIncorrect(c);
  });

  const signedIn = accountAuth(db, limits);

  routes.post('/accounts/me/device-code/peek', signedIn, async (c) => {
    const body = await readBody(c, ApproveDeviceCodeRequest);
    if (!body.ok) return body.response;
    const label = await peekDeviceCode(db, {
      codeHash: hashGroupToken(body.data.code),
      now: now(),
    });
    if (label === null) {
      limits.chargeAuthFailure(c);
      return codeIncorrect(c);
    }
    return c.json({ label } satisfies DeviceCodeInfo);
  });

  routes.post('/accounts/me/device-code/approve', signedIn, async (c) => {
    const body = await readBody(c, ApproveDeviceCodeRequest);
    if (!body.ok) return body.response;
    const approved = await approveDeviceCode(db, {
      codeHash: hashGroupToken(body.data.code),
      accountId: c.get('accountId'),
      now: now(),
    });
    if (!approved) {
      limits.chargeAuthFailure(c);
      return codeIncorrect(c);
    }
    return c.json({});
  });

  return routes;
}

/**
 * Account routes (D52) under the API prefix. Mounted only when `PASSKEY_ORIGIN` is set. No route
 * puts a session, code, or key in a response, an error, or a log.
 *
 * | Route | Auth | Effect |
 * |---|---|---|
 * | `POST /accounts/options/create` | IP budget | passkey options for a new account |
 * | `POST /accounts` | IP budget | new account, first passkey, session, recovery code |
 * | `POST /accounts/options/sign-in` | IP budget | passkey options to sign in |
 * | `POST /accounts/sign-in` | IP budget | passkey answer: a session for this device |
 * | `POST /accounts/recover` | IP budget | recovery code: a session, a new code, other sessions end |
 * | `POST /accounts/pair` | IP budget | pairing code of a signed-in device: a session |
 * | `GET /accounts/me` | session | the account, its passkeys, its device count |
 * | `POST /accounts/me/options/passkey` | session | passkey options for one more passkey |
 * | `POST /accounts/me/passkeys` | session | adds the passkey |
 * | `POST /accounts/me/passkeys/:passkeyId/remove` | session | removes a passkey, never the last |
 * | `POST /accounts/me/recovery` | session | replaces the recovery code |
 * | `POST /accounts/me/pair` | session | offers a pairing code for 5 minutes |
 * | `POST /accounts/device-code` | IP budget | a new device offers a device code for 5 minutes |
 * | `POST /accounts/device-code/claim` | poll budget | the new device collects its session once approved (202 while it waits) |
 * | `POST /accounts/me/device-code/peek` | session | the label of a waiting device code |
 * | `POST /accounts/me/device-code/approve` | session | approves a device code for this account |
 * | `POST /accounts/me/sign-out` | session | ends this session |
 * | `POST /accounts/me/delete` | session | deletes the account; its members are unlinked |
 */
export function accountRoutes(
  db: Database,
  limits: Pick<RateLimits, 'account' | 'devicePoll' | 'chargeAuthFailure'>,
  options: AccountRoutesOptions,
): Hono {
  const kit = accountKit(db, options);
  const routes = new Hono();
  routes.route('/', publicAccountRoutes(db, limits, kit));
  routes.route('/', codeAccountRoutes(db, limits, kit));
  routes.route('/', signedInAccountRoutes(db, limits, kit));
  routes.route('/', deviceCodeRoutes(db, limits, kit));
  return routes;
}
