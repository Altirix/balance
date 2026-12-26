import { addDays, utcDate } from '@balance/core';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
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
  CreateAccountRequest,
  DEVICE_CHECK_LENGTH,
  DEVICE_CODE_WAITING,
  NewRecoveryCodeRequest,
  PAIR_CODE_TTL_SECONDS,
  PASSKEY_CHALLENGE_TTL_SECONDS,
  PasskeyLabel,
  RecoverAccountRequest,
  SignInRequest,
  StartDeviceCodeRequest,
  StartPairRequest,
  type AccountResponse,
  type PasskeyOptionsResponse,
  type SsoResult,
  type StartSsoRequest,
} from '@balance/schema';
import { groupsAllowed, SsoError, type SsoChecks } from '../accounts/sso/client';
import { SSO_CALLBACK_PATH } from '../accounts/sso/config';
import { holdsGroupLink } from '../auth/group-auth';
import { hashGroupToken as hash, tokenHashesEqual } from '../auth/token';
import {
  approveDeviceCode,
  changePasskeys,
  claimDeviceCode,
  claimPair,
  createAccount,
  deleteAccount,
  endSession,
  findPasskey,
  linkSso,
  moveToSsoOnly,
  peekDeviceCode,
  putChallenge,
  putDeviceCode,
  putSsoFlow,
  readAccount,
  recoverAccount,
  replaceRecovery,
  ssoSignIn,
  storeSignIn,
  takeChallenge,
  takeSsoFlow,
  unlinkSso,
  type ChallengeKind,
  type NewPasskey,
  type SsoFlow,
} from '../db/accounts';
import { notifyGroupChanged } from '../db/head-notify';
import { afterUnlink } from '../db/member-access';
import { Refusal, refusalResponse, tooManyRequests, type RefusalCode } from '../http/errors';
import { feature, type Api, type ApiContext } from '../http/route';

/** Accounts (D52) and SSO (D57): devices make their session secret; only hashes are stored. */

const RP_NAME = 'Balance';
const DEFAULT_ACCOUNT_NAME = 'Balance account';

/** The name the passkey list shows. Not stored. */
export const CreateOptionsRequest = z.strictObject({ name: z.optional(PasskeyLabel) });

/** A wrong `code` also charges the IP's failed-auth budget; a `gone` code does not. */
type Reply =
  | { account: string; check?: string }
  | { refuse: RefusalCode | 'gone' }
  | { body: Record<string, unknown>; status?: 202 }
  | { limited: number };

interface Call<B> {
  c: ApiContext;
  api: Api;
  body: B;
  accountId: string;
  sessionHash: Uint8Array;
}

type Run<B> = (call: Call<B>) => Promise<Reply>;

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8');
/** Recovery codes have 125 random bits: a fast hash is enough. */
const hashRecovery = (code: string) => new Uint8Array(sha256(code).digest());
const hashPairCode = (code: string) => sha256(code).digest('hex');

/** Device check (A3): an HMAC of the approving account keyed with the secret's hash. */
function deviceCheck(accountId: string, secretHash: Uint8Array): string {
  const mac = createHmac('sha256', secretHash).update(`device-check:${accountId}`, 'utf8').digest();
  const digits = mac.readUInt32BE(0) % 10 ** DEVICE_CHECK_LENGTH;
  return String(digits).padStart(DEVICE_CHECK_LENGTH, '0');
}

const now = (api: Api) => api.now();
const today = (api: Api) => utcDate(api.now());
const later = (api: Api, seconds: number) => new Date(api.now().getTime() + seconds * 1000);
const passkeyOf = (api: Api) => feature(api.passkey);
const ssoOf = (api: Api) => feature(api.sso);
/** On an SSO-only server passkeys, recovery codes and device codes do not sign in (D57). */
const ssoOnly = (api: Api) => api.sso?.config.only === true;

async function accountBody(api: Api, accountId: string): Promise<AccountResponse | null> {
  const info = await readAccount(api.db, accountId);
  if (info === null) return null;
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
    sso:
      info.sso === null
        ? null
        : { linked_on: info.sso.linkedOn, last_used_on: info.sso.lastUsedOn },
    recovery: info.recovery,
    link_only: ssoOnly(api) && info.sso === null,
  };
}

async function send(c: ApiContext, api: Api, reply: Reply): Promise<Response> {
  if ('body' in reply) return c.json(reply.body, reply.status ?? 200);
  if ('limited' in reply) return tooManyRequests(c, reply.limited);
  if ('refuse' in reply) {
    if (reply.refuse === 'code') {
      const budget = api.rate.chargeAuthFailure(c);
      if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
    }
    return refusalResponse(c, reply.refuse === 'gone' ? 'code' : reply.refuse);
  }
  const body = await accountBody(api, reply.account);
  if (body === null) return refusalResponse(c, 'no_account');
  return c.json(reply.check === undefined ? body : { ...body, check: reply.check });
}

const account =
  <B>(run: Run<B>) =>
  async (c: ApiContext, api: Api, body: B): Promise<Response> => {
    const call = { c, api, body, accountId: c.get('accountId'), sessionHash: c.get('sessionHash') };
    return send(c, api, await run(call));
  };

const open =
  <B>(run: Run<B>): Run<B> =>
  (call) =>
    ssoOnly(call.api) ? Promise.resolve({ refuse: 'sso_only' }) : run(call);

/** Where only the operator makes groups, a new passkey account needs the link of one (D64). */
const invited =
  <B>(run: Run<B>): Run<B> =>
  async (call) => {
    const { api, c } = call;
    const welcome = api.groupCreation === 'open' || (await holdsGroupLink(api.db, c));
    return welcome ? run(call) : { refuse: 'group_needed' };
  };

/** A 40-bit code is checked only while failed-auth budget is left (A4). */
const guessing =
  <B>(run: Run<B>): Run<B> =>
  (call) => {
    const budget = call.api.rate.checkAuthFailure(call.c);
    return budget.allowed ? run(call) : Promise.resolve({ limited: budget.retryAfterSeconds });
  };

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
  generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: passkeyOf(api).rpId,
    userName,
    userID: new Uint8Array(Buffer.from(accountId.replace(/-/g, ''), 'hex')),
    attestationType: 'none',
    excludeCredentials: exclude.map((id) => ({ id })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });

/** Shapes checked before `@simplewebauthn/server` reads them; it checks every value. */
const Credential = {
  id: z.string(),
  rawId: z.string(),
  authenticatorAttachment: z.optional(z.enum(['cross-platform', 'platform'])),
  clientExtensionResults: z.looseObject({}),
  type: z.literal('public-key'),
};
const RegistrationAnswer = z.looseObject({
  ...Credential,
  response: z.looseObject({
    clientDataJSON: z.string(),
    attestationObject: z.string(),
    authenticatorData: z.optional(z.string()),
    transports: z.optional(z.array(z.string())),
    publicKeyAlgorithm: z.optional(z.number()),
    publicKey: z.optional(z.string()),
  }),
});
const AuthenticationAnswer = z.looseObject({
  ...Credential,
  response: z.looseObject({
    clientDataJSON: z.string(),
    authenticatorData: z.string(),
    signature: z.string(),
    userHandle: z.optional(z.string()),
  }),
});

async function registered(
  api: Api,
  body: { challenge_id: string; answer: Record<string, unknown>; label: string },
  kind: 'register' | 'add_passkey',
  accountId: string | null,
): Promise<NewPasskey | null> {
  const challenge = await takeChallenge(api.db, body.challenge_id, kind, now(api));
  const answer: RegistrationResponseJSON | undefined = RegistrationAnswer.safeParse(
    body.answer,
  ).data;
  if (challenge === null || challenge.accountId !== accountId || answer === undefined) return null;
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

/** The challenge ID is the ID the account gets, so the passkey carries it. */
export const createOptions = account(
  open(
    invited(async ({ api, body }: Call<z.infer<typeof CreateOptionsRequest>>) => {
      const accountId = randomUUID();
      const opts = await registration(api, body.name ?? DEFAULT_ACCOUNT_NAME, accountId);
      return offer(api, 'register', opts, null, accountId);
    }),
  ),
);

export const create = account(
  open(
    invited(async ({ api, body }: Call<CreateAccountRequest>) => {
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
  ),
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
  const answer: AuthenticationResponseJSON | undefined = AuthenticationAnswer.safeParse(
    body.answer,
  ).data;
  const key = answer === undefined ? null : await findPasskey(db, answer.id);
  if (challenge === null || answer === undefined || key === null) return { refuse: 'passkey' };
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
    // A code live for another account gets the same answer and stays theirs (A4).
    try {
      await putChallenge(api.db, pairCode, later(api, PAIR_CODE_TTL_SECONDS), now(api));
    } catch (err) {
      if (!(err instanceof Refusal && err.code === 'in_use')) throw err;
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

// Device codes (A3): the new device collects its session with a secret it never sent before.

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
      return { body: { check: deviceCheck(accountId, approved.secretHash) } };
    }),
  ),
);

// SSO (D57): state, nonce and PKCE stay here; a `__Host-` cookie binds the browser.

const SSO_FLOW_TTL_SECONDS = 600;
const BROWSER_COOKIE = 'balance-sso';
const COOKIE_OPTIONS = {
  prefix: 'host',
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'Lax',
} as const;

const LINK_REFUSALS: Partial<Record<RefusalCode, SsoResult>> = {
  sso_in_use: 'in_use',
  sso_linked: 'already_linked',
};

async function startSso(
  c: ApiContext,
  api: Api,
  purpose: Pick<SsoFlow, 'sessionHash' | 'accountId' | 'existingOnly'>,
): Promise<Reply> {
  let opened: { url: string; checks: SsoChecks };
  try {
    opened = await ssoOf(api).client.start();
  } catch {
    return { refuse: 'sso_unavailable' };
  }
  const browser = randomBytes(32).toString('base64url');
  const { state, nonce, codeVerifier } = opened.checks;
  const flow = { stateHash: hash(state), browserHash: hash(browser), nonce, codeVerifier };
  await putSsoFlow(api.db, { ...flow, ...purpose }, later(api, SSO_FLOW_TTL_SECONDS), now(api));
  setCookie(c, BROWSER_COOKIE, browser, { ...COOKIE_OPTIONS, maxAge: SSO_FLOW_TTL_SECONDS });
  return { body: { url: opened.url } };
}

export const ssoStart = account(({ api, body, c }: Call<StartSsoRequest>) =>
  startSso(c, api, {
    sessionHash: hash(body.session),
    accountId: null,
    existingOnly: body.existing_only === true,
  }),
);

/** A link-only session may link: it is the way out of link-only on an SSO-only server. */
export const ssoStartLink = account(({ api, accountId, c }: Call<unknown>) =>
  startSso(c, api, { sessionHash: null, accountId, existingOnly: false }),
);

/** Never throws for a bad answer: it names it. */
async function finishSso(c: ApiContext, api: Api): Promise<SsoResult> {
  const { db } = api;
  const { config, client } = ssoOf(api);
  const state = c.req.query('state');
  if (state === undefined || state.length > 512) return 'failed';
  const flow = await takeSsoFlow(db, hash(state), now(api));
  if (flow === null) return 'expired';
  const browser = getCookie(c, BROWSER_COOKIE, 'host');
  if (browser === undefined || !tokenHashesEqual(hash(browser), flow.browserHash)) return 'failed';
  // The address on the public origin, never from the Host header.
  const callback = new URL(`${SSO_CALLBACK_PATH}${new URL(c.req.url).search}`, api.passkey?.origin);
  let identity;
  try {
    identity = await client.finish(callback, {
      state,
      nonce: flow.nonce,
      codeVerifier: flow.codeVerifier,
    });
  } catch (err) {
    return err instanceof SsoError ? err.reason : 'failed';
  }
  if (!groupsAllowed(config.allowedGroups, identity.groups)) return 'not_allowed';
  const { identityHash } = identity;
  const date = today(api);
  const expiresOn = addDays(date, config.sessionDays);
  try {
    if (flow.sessionHash !== null) {
      const signedIn = await ssoSignIn(db, {
        identityHash,
        sessionHash: flow.sessionHash,
        newAccountId: randomUUID(),
        date,
        expiresOn,
        existingOnly: flow.existingOnly,
      });
      if (signedIn === null) return 'no_account';
      return signedIn.created ? 'created' : 'signed_in';
    }
    if (flow.accountId === null) return 'failed';
    await linkSso(db, {
      accountId: flow.accountId,
      identityHash,
      date,
      expiresOn: config.only ? expiresOn : null,
    });
    return 'linked';
  } catch (err) {
    // A sign-in whose session another account holds is refused; nothing changed.
    if (err instanceof Refusal) return LINK_REFUSALS[err.code] ?? 'failed';
    throw err;
  }
}

export async function ssoCallback(c: ApiContext, api: Api): Promise<Response> {
  const result = await finishSso(c, api);
  deleteCookie(c, BROWSER_COOKIE, COOKIE_OPTIONS);
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  return c.redirect(`/account?sso=${result}`, 303);
}

/** Never on an SSO-only server: there the link is the only way in. */
export const ssoUnlink = account(async ({ api, accountId }: Call<unknown>) => {
  if (ssoOf(api).config.only) return { refuse: 'sso_only' };
  await unlinkSso(api.db, accountId);
  return { account: accountId };
});

/** Passkeys and the recovery code go; the account and its members stay (D57). */
export const ssoMove = account(async ({ api, accountId }: Call<unknown>) => {
  await moveToSsoOnly(api.db, accountId);
  return { account: accountId };
});
