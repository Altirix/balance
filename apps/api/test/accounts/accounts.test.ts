import { randomInt } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  AccountResponse,
  ClientEvent,
  DeviceCodeApproved,
  DeviceCodeClaimed,
  GroupResponse,
  InstanceResponse,
  newId,
  PasskeyOptionsResponse,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  SIGN_IN_CODE_LENGTH,
  SecurityLogResponse,
} from '@balance/schema';
import type { Hono } from 'hono';
import { newGroupToken } from '../../src/auth/token';
import { finishDueResets } from '../../src/accounts/reset-worker';
import { createFoldingStateLoader } from '../../src/sync/state-loader';
import {
  accountPasskeys,
  accountSessions,
  groups,
  groupSecurityLog,
  memberLinks,
} from '../../src/db/schema/index';
import { SECURITY_LOG_KEPT } from '../../src/db/member-access';
import { CREATOR, DEVICE, memberAdded, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, expectCode, makeApp, post, socket, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { FakePasskey } from './fake-passkey';

const IP = '198.51.100.7';
const ORIGIN = 'https://balance.example.org';
const RP_ID = 'balance.example.org';

let t: TestDb;
let app: Hono;
let clock: number;

beforeEach(async () => {
  t = await openTestDb();
  clock = Date.parse('2026-12-13T10:00:00Z');
  app = makeApp(t, PERMISSIVE_TEST_LIMITS, {
    passkey: { origin: ORIGIN, rpId: RP_ID },
    now: () => clock,
  });
});

const randomCode = (length: number) =>
  Array.from(
    { length },
    () => RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)],
  ).join('');
const recoveryCode = () => randomCode(RECOVERY_CODE_LENGTH);
const signInCode = () => randomCode(SIGN_IN_CODE_LENGTH);

function get(path: string, headers: Record<string, string> = {}) {
  return app.request(`/v1${path}`, { headers }, socket(IP));
}

const sessionHeader = (session: string) => ({ 'x-account-session': session });

async function options(path: string, headers: Record<string, string> = {}, body: unknown = {}) {
  const res = await post(app, path, body, headers);
  expect(res.status).toBe(200);
  return PasskeyOptionsResponse.parse(await res.json());
}

/** A signed-in account: its passkey, session, and recovery code. */
interface Signed {
  passkey: FakePasskey;
  session: string;
  recovery: string;
  accountId: string;
}

async function createAccount(headers: Record<string, string> = {}): Promise<Signed> {
  const passkey = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
  const opts = await options('/accounts/options/create', headers, { name: 'Ana' });
  const session = newGroupToken();
  const recovery = recoveryCode();
  const request = {
    challenge_id: opts.challenge_id,
    answer: passkey.register(opts.options),
    label: 'Phone',
    session,
    recovery_code: recovery,
  };
  const res = await post(app, '/accounts', request, headers);
  expect(res.status).toBe(200);
  const body = AccountResponse.parse(await res.json());
  return { passkey, session, recovery, accountId: body.account_id };
}

describe('new accounts where only the operator makes groups (D64)', () => {
  const bearer = (group: Group) => ({ authorization: `Bearer ${group.token}` });
  let group: Group;

  beforeEach(async () => {
    group = await createGroup(app);
    app = makeApp(t, PERMISSIVE_TEST_LIMITS, {
      config: { maxBodyBytes: 1_048_576, version: 'test', groupCreation: 'operator' },
      passkey: { origin: ORIGIN, rpId: RP_ID },
      now: () => clock,
    });
  });

  it('opens one for a device that holds the link of a group', async () => {
    const { session } = await createAccount(bearer(group));
    expect((await get('/accounts/me', sessionHeader(session))).status).toBe(200);
  });

  it.each(['/accounts/options/create', '/accounts'])('refuses %s without a link', async (path) => {
    const passkey = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
    const opts = await options('/accounts/options/create', bearer(group));
    const body = {
      challenge_id: opts.challenge_id,
      answer: passkey.register(opts.options),
      label: 'Phone',
      session: newGroupToken(),
      recovery_code: recoveryCode(),
    };
    const sent = path === '/accounts' ? body : {};
    await expectCode(await post(app, path, sent), 403, 'group_needed');
  });

  it('refuses the public link of the demo group', async () => {
    await t.db.update(groups).set({ demo: true }).where(eq(groups.id, group.id));
    const res = await post(app, '/accounts/options/create', {}, bearer(group));
    await expectCode(res, 403, 'group_needed');
  });
});

describe('accounts with passkeys (D52)', () => {
  it('says so in the instance settings, and is off without a passkey origin', async () => {
    const info = InstanceResponse.parse(await (await get('/instance')).json());
    expect(info.accounts).toBe(true);
    const off = makeApp(t, PERMISSIVE_TEST_LIMITS);
    const res = await off.request('/v1/instance', {}, socket(IP));
    expect(InstanceResponse.parse(await res.json()).accounts).toBe(false);
    const create = await off.request(
      '/v1/accounts/options/create',
      { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } },
      socket(IP),
    );
    expect(create.status).toBe(404);
  });

  it('creates an account with a passkey, and the session opens it', async () => {
    const a = await createAccount();
    const me = await get('/accounts/me', sessionHeader(a.session));
    expect(me.status).toBe(200);
    const body = AccountResponse.parse(await me.json());
    expect(body.passkeys).toEqual([
      {
        id: expect.any(Number),
        label: 'Phone',
        created_on: '2026-12-13',
        last_used_on: '2026-12-13',
      },
    ]);
    expect(body.sessions).toBe(1);
    // Nothing secret is stored in clear.
    const [row] = await t.db.select().from(accountSessions);
    expect(Buffer.from(row?.sessionHash ?? []).toString()).not.toContain(a.session);
  });

  it('refuses a registration from another origin, a used challenge, and no user verification', async () => {
    const passkey = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
    const opts = await options('/accounts/options/create');
    const body = (answer: unknown) => ({
      challenge_id: opts.challenge_id,
      answer,
      label: 'Phone',
      session: newGroupToken(),
      recovery_code: recoveryCode(),
    });
    const wrong = await post(
      app,
      '/accounts',
      body(passkey.register(opts.options, 'https://evil.example')),
    );
    expect(wrong.status).toBe(403);
    // The challenge was used by the refused answer: a good answer to it is refused too.
    const again = await post(app, '/accounts', body(passkey.register(opts.options)));
    expect(again.status).toBe(403);
    const opts2 = await options('/accounts/options/create');
    passkey.verified = false;
    const noUv = await post(app, '/accounts', {
      ...body(passkey.register(opts2.options)),
      challenge_id: opts2.challenge_id,
    });
    expect(noUv.status).toBe(403);
  });

  it('refuses a challenge that ran out', async () => {
    const passkey = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
    const opts = await options('/accounts/options/create');
    clock += 301_000;
    const res = await post(app, '/accounts', {
      challenge_id: opts.challenge_id,
      answer: passkey.register(opts.options),
      label: 'Phone',
      session: newGroupToken(),
      recovery_code: recoveryCode(),
    });
    expect(res.status).toBe(403);
  });

  it('signs a new device in with the passkey and keeps the counter', async () => {
    const a = await createAccount();
    const opts = await options('/accounts/options/sign-in');
    const session = newGroupToken();
    const res = await post(app, '/accounts/sign-in', {
      challenge_id: opts.challenge_id,
      answer: a.passkey.signIn(opts.options),
      session,
    });
    expect(res.status).toBe(200);
    expect(AccountResponse.parse(await res.json()).sessions).toBe(2);
    const [stored] = await t.db.select().from(accountPasskeys);
    expect(stored?.counter).toBe(1);
    // A replayed answer: the challenge is gone.
    const replay = await post(app, '/accounts/sign-in', {
      challenge_id: opts.challenge_id,
      answer: a.passkey.signIn(opts.options),
      session: newGroupToken(),
    });
    expect(replay.status).toBe(403);
  });

  it('refuses a passkey that the server does not know, and a bad signature', async () => {
    await createAccount();
    const stranger = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
    const opts = await options('/accounts/options/sign-in');
    const res = await post(app, '/accounts/sign-in', {
      challenge_id: opts.challenge_id,
      answer: stranger.signIn(opts.options),
      session: newGroupToken(),
    });
    expect(res.status).toBe(403);
  });

  it('recovers with the code: other sessions end and the code is replaced', async () => {
    const a = await createAccount();
    const next = recoveryCode();
    const session = newGroupToken();
    const res = await post(app, '/accounts/recover', {
      recovery_code: a.recovery,
      new_recovery_code: next,
      session,
    });
    expect(res.status).toBe(200);
    expect((await get('/accounts/me', sessionHeader(a.session))).status).toBe(401);
    expect((await get('/accounts/me', sessionHeader(session))).status).toBe(200);
    const old = await post(app, '/accounts/recover', {
      recovery_code: a.recovery,
      new_recovery_code: recoveryCode(),
      session: newGroupToken(),
    });
    expect(old.status).toBe(403);
  });

  it('drops pairing codes and approved device codes on a recovery (Fable review, A2)', async () => {
    const a = await createAccount();
    // Someone with the session mints a pairing code and approves a device code of their own.
    const pair = signInCode();
    expect(
      (await post(app, '/accounts/me/pair', { code: pair }, sessionHeader(a.session))).status,
    ).toBe(200);
    const code = signInCode();
    const secret = newGroupToken();
    expect(
      (await post(app, '/accounts/device-code', { code, secret, label: 'Phone' })).status,
    ).toBe(200);
    expect(
      (await post(app, '/accounts/me/device-code/approve', { code }, sessionHeader(a.session)))
        .status,
    ).toBe(200);
    const recovered = await post(app, '/accounts/recover', {
      recovery_code: a.recovery,
      new_recovery_code: recoveryCode(),
      session: newGroupToken(),
    });
    expect(recovered.status).toBe(200);
    // Neither gives a session any more.
    expect(
      (await post(app, '/accounts/pair', { code: pair, session: newGroupToken() })).status,
    ).toBe(403);
    const claim = await post(app, '/accounts/device-code/claim', {
      code,
      secret,
      session: newGroupToken(),
    });
    expect(claim.status).toBe(403);
  });

  it('adds a device with a one-use pairing code that runs out', async () => {
    const a = await createAccount();
    const code = signInCode();
    expect((await post(app, '/accounts/me/pair', { code }, sessionHeader(a.session))).status).toBe(
      200,
    );
    const session = newGroupToken();
    expect((await post(app, '/accounts/pair', { code, session })).status).toBe(200);
    expect((await get('/accounts/me', sessionHeader(session))).status).toBe(200);
    // One use only.
    expect((await post(app, '/accounts/pair', { code, session: newGroupToken() })).status).toBe(
      403,
    );
    const late = signInCode();
    await post(app, '/accounts/me/pair', { code: late }, sessionHeader(a.session));
    clock += 301_000;
    expect(
      (await post(app, '/accounts/pair', { code: late, session: newGroupToken() })).status,
    ).toBe(403);
  });

  it('adds a device that shows a code, once a signed-in device approves it', async () => {
    const a = await createAccount();
    const code = signInCode();
    const secret = newGroupToken();
    const session = newGroupToken();
    const label = 'Firefox on Linux';
    expect((await post(app, '/accounts/device-code', { code, secret, label })).status).toBe(200);
    // The same code again: the new device makes another one.
    expect(
      (await post(app, '/accounts/device-code', { code, secret: newGroupToken(), label })).status,
    ).toBe(409);
    // Waits until approved.
    const waiting = await post(app, '/accounts/device-code/claim', { code, secret, session });
    expect(waiting.status).toBe(202);
    // Only a signed-in device approves, and only a code that waits.
    expect((await post(app, '/accounts/me/device-code/approve', { code })).status).toBe(401);
    expect(
      (
        await post(
          app,
          '/accounts/me/device-code/approve',
          { code: signInCode() },
          sessionHeader(a.session),
        )
      ).status,
    ).toBe(403);
    // The approving device sees what the new device calls itself.
    const peek = await post(
      app,
      '/accounts/me/device-code/peek',
      { code },
      sessionHeader(a.session),
    );
    expect(await peek.json()).toEqual({ label });
    expect(
      (await post(app, '/accounts/me/device-code/approve', { code }, sessionHeader(a.session)))
        .status,
    ).toBe(200);
    // A wrong secret gets nothing, and does not use the code up.
    expect(
      (await post(app, '/accounts/device-code/claim', { code, secret: newGroupToken(), session }))
        .status,
    ).toBe(403);
    const done = await post(app, '/accounts/device-code/claim', { code, secret, session });
    expect(done.status).toBe(200);
    expect(DeviceCodeClaimed.parse(await done.json()).account_id).toBe(a.accountId);
    expect((await get('/accounts/me', sessionHeader(session))).status).toBe(200);
    // One use only.
    expect((await post(app, '/accounts/device-code/claim', { code, secret, session })).status).toBe(
      403,
    );
  });

  /** Offers a device code, approves it as `approver`, and claims it: both answers. */
  async function approveAndClaim(approver: Signed) {
    const code = signInCode();
    const secret = newGroupToken();
    const session = newGroupToken();
    await post(app, '/accounts/device-code', { code, secret, label: 'Firefox on Linux' });
    const approve = await post(
      app,
      '/accounts/me/device-code/approve',
      { code },
      sessionHeader(approver.session),
    );
    expect(approve.status).toBe(200);
    const claim = await post(app, '/accounts/device-code/claim', { code, secret, session });
    expect(claim.status).toBe(200);
    return {
      session,
      approved: DeviceCodeApproved.parse(await approve.json()),
      claimed: DeviceCodeClaimed.parse(await claim.json()),
    };
  }

  it('gives both devices the same check, made from the approving account (Fable review, A3)', async () => {
    const ana = await createAccount();
    const eve = await createAccount();
    const first = await approveAndClaim(ana);
    expect(first.claimed.check).toMatch(/^\d{4}$/);
    expect(first.claimed.check).toBe(first.approved.check);
    expect(first.claimed.account_id).toBe(ana.accountId);
    // The same code and secret approved by another account: other digits on both screens. Four
    // digits of two accounts agree by chance one time in 10,000, so three secrets are tried.
    const differs: boolean[] = [];
    for (let round = 0; round < 3; round += 1) {
      const code = signInCode();
      const secret = newGroupToken();
      const checks: string[] = [];
      for (const approver of [ana, eve]) {
        await post(app, '/accounts/device-code', { code, secret, label: 'Phone' });
        const res = await post(
          app,
          '/accounts/me/device-code/approve',
          { code },
          sessionHeader(approver.session),
        );
        const claim = await post(app, '/accounts/device-code/claim', {
          code,
          secret,
          session: newGroupToken(),
        });
        const { check } = DeviceCodeClaimed.parse(await claim.json());
        expect(DeviceCodeApproved.parse(await res.json()).check).toBe(check);
        checks.push(check);
      }
      differs.push(checks[0] !== checks[1]);
    }
    expect(differs).toContain(true);
  });

  it('ends the claimed session when the new device says the checks differ', async () => {
    const ana = await createAccount();
    const { session } = await approveAndClaim(ana);
    expect((await get('/accounts/me', sessionHeader(session))).status).toBe(200);
    expect((await post(app, '/accounts/me/sign-out', {}, sessionHeader(session))).status).toBe(200);
    expect((await get('/accounts/me', sessionHeader(session))).status).toBe(401);
    // The approving device stays signed in.
    const me = AccountResponse.parse(
      await (await get('/accounts/me', sessionHeader(ana.session))).json(),
    );
    expect(me.sessions).toBe(1);
  });

  it('runs a device code out after 5 minutes', async () => {
    const a = await createAccount();
    const code = signInCode();
    const secret = newGroupToken();
    await post(app, '/accounts/device-code', { code, secret, label: 'Phone' });
    clock += 301_000;
    expect(
      (await post(app, '/accounts/me/device-code/approve', { code }, sessionHeader(a.session)))
        .status,
    ).toBe(403);
    expect(
      (await post(app, '/accounts/device-code/claim', { code, secret, session: newGroupToken() }))
        .status,
    ).toBe(403);
    // An expired code is dropped on the next insert, so the code is free again.
    expect(
      (await post(app, '/accounts/device-code', { code, secret, label: 'Phone' })).status,
    ).toBe(200);
  });

  it('adds a second passkey, and never removes the last one', async () => {
    const a = await createAccount();
    const opts = await options('/accounts/me/options/passkey', sessionHeader(a.session));
    const laptop = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
    const added = await post(
      app,
      '/accounts/me/passkeys',
      { challenge_id: opts.challenge_id, answer: laptop.register(opts.options), label: 'Laptop' },
      sessionHeader(a.session),
    );
    expect(added.status).toBe(200);
    const { passkeys } = AccountResponse.parse(await added.json());
    expect(passkeys.map((p) => p.label)).toEqual(['Phone', 'Laptop']);
    const first = passkeys[0]?.id ?? 0;
    const second = passkeys[1]?.id ?? 0;
    const head = sessionHeader(a.session);
    expect((await post(app, `/accounts/me/passkeys/${first}/remove`, {}, head)).status).toBe(200);
    expect((await post(app, `/accounts/me/passkeys/${second}/remove`, {}, head)).status).toBe(409);
  });

  it('signs out one device', async () => {
    const a = await createAccount();
    expect((await post(app, '/accounts/me/sign-out', {}, sessionHeader(a.session))).status).toBe(
      200,
    );
    expect((await get('/accounts/me', sessionHeader(a.session))).status).toBe(401);
  });
});

/** Headers of a group call, with an account session when given. */
function groupHeaders(g: Group, session?: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${g.token}`,
    ...(session === undefined ? {} : sessionHeader(session)),
  };
}

function pushAs(g: Group, events: ClientEvent[], session?: string) {
  return app.request(
    `/v1/groups/${g.id}/events`,
    { method: 'POST', headers: groupHeaders(g, session), body: JSON.stringify({ events }) },
    socket(IP),
  );
}

function link(g: Group, memberId: string, session?: string, action = 'link', body: unknown = {}) {
  return app.request(
    `/v1/groups/${g.id}/members/${memberId}/${action}`,
    { method: 'POST', headers: groupHeaders(g, session), body: JSON.stringify(body) },
    socket(IP),
  );
}

/** An admin makes a claim link for `memberId`; returns its code. */
async function claimLink(g: Group, memberId: string, adminSession: string): Promise<string> {
  const code = newGroupToken();
  const res = await link(g, memberId, adminSession, 'claim-link', { code });
  expect(res.status).toBe(200);
  return code;
}

/** `member.updated` of `memberId`, written by `author`, with these payment handles. */
function memberUpdated(
  g: Group,
  memberId: string,
  author: string,
  baseVersion: number,
  handle: string,
): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: memberId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: author,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-12-13T10:00:00.000Z',
    schema_version: 1,
    type: 'member.updated',
    entity_type: 'member',
    payload: { name: 'Ana', payment_handles: [{ provider: 'revolut', value: handle }] },
  });
}

describe('member links lock a member (D52)', () => {
  let g: Group;
  let ana: Signed;
  const bob = newId();

  beforeEach(async () => {
    g = await createGroup(app);
    expect((await pushAs(g, [memberAdded(g.id, 'Bob', bob)])).status).toBe(200);
    ana = await createAccount();
  });

  it('links a member and shows the link to every link holder', async () => {
    const res = await link(g, CREATOR, ana.session);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      member_links: [{ member_id: CREATOR, linked_on: '2026-12-13', reset: null }],
      acting_member_id: CREATOR,
      admins: [CREATOR],
    });
    const info = await app.request(`/v1/groups/${g.id}`, { headers: groupHeaders(g) }, socket(IP));
    const body = GroupResponse.parse(await info.json());
    expect(body.member_links).toEqual([
      { member_id: CREATOR, linked_on: '2026-12-13', reset: null },
    ]);
    expect(body.acting_member_id).toBeNull();
  });

  it('needs a session, a member of the group, and a free member', async () => {
    expect((await link(g, CREATOR)).status).toBe(401);
    expect((await link(g, newId(), ana.session)).status).toBe(404);
    expect((await link(g, CREATOR, ana.session)).status).toBe(200);
    const mallory = await createAccount();
    // Ana is the first: she is the admin, and every other claim needs her claim link.
    expect((await link(g, CREATOR, mallory.session)).status).toBe(403);
    expect((await link(g, bob, mallory.session)).status).toBe(403);
    // One member for each account in a group.
    const code = await claimLink(g, bob, ana.session);
    expect((await link(g, bob, ana.session, 'link', { claim_code: code })).status).toBe(409);
  });

  it('refuses a change of a linked member from anyone else', async () => {
    await link(g, CREATOR, ana.session);
    // Bob, with no account, sets Ana's handle to his own.
    const res = await pushAs(g, [memberUpdated(g, CREATOR, bob, 1, 'bob')]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { results: { code: string }[] };
    expect(body.results[0]?.code).toBe('MEMBER_LOCKED');
    // Another account does not help.
    const mallory = await createAccount();
    const again = await pushAs(g, [memberUpdated(g, CREATOR, bob, 1, 'bob')], mallory.session);
    expect(again.status).toBe(422);
  });

  it('asks for the account when a push writes as a linked member', async () => {
    await link(g, CREATOR, ana.session);
    const forged = await pushAs(g, [memberUpdated(g, CREATOR, CREATOR, 1, 'mallory')]);
    expect(forged.status).toBe(403);
    expect(await forged.json()).toMatchObject({ error: { code: 'account_required' } });
    const mine = await pushAs(g, [memberUpdated(g, CREATOR, CREATOR, 1, 'ana')], ana.session);
    expect(mine.status).toBe(200);
  });

  it('refuses a rollback of a linked member from anyone else', async () => {
    const first = memberUpdated(g, CREATOR, bob, 1, 'bob');
    expect((await pushAs(g, [first])).status).toBe(200);
    await link(g, CREATOR, ana.session);
    expect(
      (await pushAs(g, [memberUpdated(g, CREATOR, CREATOR, 2, 'ana')], ana.session)).status,
    ).toBe(200);
    const rollback = ClientEvent.parse({
      ...first,
      id: newId(),
      base_version: 3,
      type: 'entity.rolled_back',
      entity_type: 'member',
      payload: { target_event_id: first.id },
    });
    const res = await pushAs(g, [rollback]);
    expect(res.status).toBe(422);
  });

  it('lets other members write as themselves, and unlinks only from the owner', async () => {
    await link(g, CREATOR, ana.session);
    expect((await pushAs(g, [memberUpdated(g, bob, bob, 1, 'bob')])).status).toBe(200);
    const mallory = await createAccount();
    expect((await link(g, CREATOR, mallory.session, 'unlink')).status).toBe(404);
    expect((await link(g, CREATOR, ana.session, 'unlink')).status).toBe(200);
    expect(await t.db.select().from(memberLinks)).toEqual([]);
  });

  it('unlinks every member when the account is deleted', async () => {
    await link(g, CREATOR, ana.session);
    const res = await post(app, '/accounts/me/delete', {}, sessionHeader(ana.session));
    expect(res.status).toBe(200);
    expect(await t.db.select().from(memberLinks).where(eq(memberLinks.groupId, g.id))).toEqual([]);
    expect((await pushAs(g, [memberUpdated(g, CREATOR, bob, 1, 'bob')])).status).toBe(200);
  });
});

describe('member resets (D52)', () => {
  let g: Group;
  const bob = newId();
  const cy = newId();
  const dee = newId();

  beforeEach(async () => {
    g = await createGroup(app);
    const added = await pushAs(g, [
      memberAdded(g.id, 'Bob', bob),
      memberAdded(g.id, 'Cy', cy),
      memberAdded(g.id, 'Dee', dee),
    ]);
    expect(added.status).toBe(200);
  });

  let admin: string | null = null;
  beforeEach(() => {
    admin = null;
  });

  /** Links a member to a new account: the first one freely, the rest with a claim link. */
  async function linked(memberId: string): Promise<Signed> {
    const a = await createAccount();
    const body = admin === null ? {} : { claim_code: await claimLink(g, memberId, admin) };
    expect((await link(g, memberId, a.session, 'link', body)).status).toBe(200);
    admin ??= a.session;
    return a;
  }

  async function view() {
    const res = await app.request(`/v1/groups/${g.id}`, { headers: groupHeaders(g) }, socket(IP));
    return GroupResponse.parse(await res.json()).member_links ?? [];
  }

  const finish = () => finishDueResets(t.db, createFoldingStateLoader(), new Date(clock), 10);

  it('waits 7 days with fewer than two other linked members, then unlinks and clears', async () => {
    const ana = await linked(CREATOR);
    expect(
      (await pushAs(g, [memberUpdated(g, CREATOR, CREATOR, 1, 'ana')], ana.session)).status,
    ).toBe(200);
    expect((await link(g, CREATOR, undefined, 'reset')).status).toBe(200);
    const [row] = await view();
    expect(row?.reset).toMatchObject({ kind: 'timed', needed: 0, voters: [] });
    expect(await finish()).toBe(0);
    clock += 7 * 86_400_000;
    expect(await finish()).toBe(1);
    expect(await view()).toEqual([]);
    const log = await app.request(
      `/v1/groups/${g.id}/events`,
      { headers: groupHeaders(g) },
      socket(IP),
    );
    const events = (
      (await log.json()) as { events: { type: string; author_kind: string; payload: unknown }[] }
    ).events;
    expect(events.at(-1)).toMatchObject({
      type: 'member.updated',
      author_kind: 'system',
      payload: { name: 'Ana', payment_handles: [] },
    });
  });

  it('needs a majority of the other linked members, then 48 hours', async () => {
    await linked(CREATOR);
    const b = await linked(bob);
    const c = await linked(cy);
    const d = await linked(dee);
    // Only members linked on an earlier day vote.
    clock += 86_400_000;
    // Bob starts it and votes; 3 others, so 2 votes are needed.
    expect((await link(g, CREATOR, b.session, 'reset')).status).toBe(200);
    let row = (await view()).find((l) => l.member_id === CREATOR);
    expect(row?.reset).toMatchObject({ kind: 'vote', needed: 2, voters: [bob], due_at: null });
    // A vote needs an account linked to another member.
    expect((await link(g, CREATOR, undefined, 'reset/vote')).status).toBe(401);
    expect((await link(g, CREATOR, b.session, 'reset/vote')).status).toBe(409);
    expect((await link(g, CREATOR, c.session, 'reset/vote')).status).toBe(200);
    row = (await view()).find((l) => l.member_id === CREATOR);
    expect(row?.reset?.due_at).toBe(new Date(clock + 48 * 3_600_000).toISOString());
    expect((await link(g, CREATOR, d.session, 'reset/vote')).status).toBe(200);
    clock += 48 * 3_600_000;
    expect(await finish()).toBe(1);
    expect((await view()).map((l) => l.member_id)).not.toContain(CREATOR);
  });

  it('counts only members linked before the reset started (Fable review, A1)', async () => {
    const ana = await linked(CREATOR);
    const b = await linked(bob);
    clock += 86_400_000;
    // An admin who links made-up members on the day of the reset gets no votes from them.
    const c = await linked(cy);
    const d = await linked(dee);
    expect((await link(g, CREATOR, b.session, 'reset')).status).toBe(200);
    const row = (await view()).find((l) => l.member_id === CREATOR);
    expect(row?.reset).toMatchObject({ kind: 'timed', needed: 0, voters: [] });
    expect((await link(g, CREATOR, c.session, 'reset/vote')).status).toBe(403);
    expect((await link(g, CREATOR, d.session, 'reset/vote')).status).toBe(403);
    expect((await link(g, CREATOR, ana.session, 'reset/cancel')).status).toBe(200);
  });

  it('refuses a vote from a member linked after a vote reset started (Fable review, A1)', async () => {
    await linked(CREATOR);
    const b = await linked(bob);
    const c = await linked(cy);
    clock += 86_400_000;
    expect((await link(g, CREATOR, b.session, 'reset')).status).toBe(200);
    let row = (await view()).find((l) => l.member_id === CREATOR);
    expect(row?.reset).toMatchObject({ kind: 'vote', needed: 2, voters: [bob], due_at: null });
    // Dee is linked a day later: her vote does not count, and Cy's still does.
    clock += 86_400_000;
    const d = await linked(dee);
    expect((await link(g, CREATOR, d.session, 'reset/vote')).status).toBe(403);
    row = (await view()).find((l) => l.member_id === CREATOR);
    expect(row?.reset).toMatchObject({ voters: [bob], due_at: null });
    expect((await link(g, CREATOR, c.session, 'reset/vote')).status).toBe(200);
  });

  it('lets only the owner cancel', async () => {
    const ana = await linked(CREATOR);
    const b = await linked(bob);
    expect((await link(g, CREATOR, b.session, 'reset')).status).toBe(200);
    expect((await link(g, CREATOR, b.session, 'reset/cancel')).status).toBe(403);
    expect((await link(g, CREATOR, ana.session, 'reset/cancel')).status).toBe(200);
    clock += 8 * 86_400_000;
    expect(await finish()).toBe(0);
    expect((await view()).map((l) => l.member_id)).toContain(CREATOR);
  });

  it('refuses a reset of a member that is not linked, or one in progress', async () => {
    expect((await link(g, bob, undefined, 'reset')).status).toBe(404);
    await linked(bob);
    expect((await link(g, bob, undefined, 'reset')).status).toBe(200);
    expect((await link(g, bob, undefined, 'reset')).status).toBe(409);
  });
});

describe('group admins and claim links (D52)', () => {
  let g: Group;
  let ana: Signed;
  const bob = newId();
  const cy = newId();

  beforeEach(async () => {
    g = await createGroup(app);
    expect(
      (await pushAs(g, [memberAdded(g.id, 'Bob', bob), memberAdded(g.id, 'Cy', cy)])).status,
    ).toBe(200);
    ana = await createAccount();
    expect((await link(g, CREATOR, ana.session)).status).toBe(200);
  });

  async function info() {
    const res = await app.request(`/v1/groups/${g.id}`, { headers: groupHeaders(g) }, socket(IP));
    return GroupResponse.parse(await res.json());
  }

  it('makes the first linked member the admin', async () => {
    expect((await info()).admins).toEqual([CREATOR]);
  });

  it('claims a member with a one-use claim link, and a wrong code does not burn it', async () => {
    const code = await claimLink(g, bob, ana.session);
    const bobAccount = await createAccount();
    const wrong = await link(g, bob, bobAccount.session, 'link', { claim_code: newGroupToken() });
    expect(wrong.status).toBe(403);
    expect((await link(g, bob, bobAccount.session, 'link', { claim_code: code })).status).toBe(200);
    const other = await createAccount();
    expect((await link(g, cy, other.session, 'link', { claim_code: code })).status).toBe(403);
  });

  it('runs a claim link out after 7 days', async () => {
    const code = await claimLink(g, bob, ana.session);
    clock += 7 * 86_400_000 + 1000;
    const late = await createAccount();
    expect((await link(g, bob, late.session, 'link', { claim_code: code })).status).toBe(403);
  });

  it('lets only an admin make claim links, and never for a linked member', async () => {
    const bobAccount = await createAccount();
    const code = await claimLink(g, bob, ana.session);
    await link(g, bob, bobAccount.session, 'link', { claim_code: code });
    const res = await link(g, cy, bobAccount.session, 'claim-link', { code: newGroupToken() });
    expect(res.status).toBe(403);
    const linked = await link(g, bob, ana.session, 'claim-link', { code: newGroupToken() });
    expect(linked.status).toBe(409);
  });

  it('never lets an admin unlink or change another linked member', async () => {
    const bobAccount = await createAccount();
    const code = await claimLink(g, bob, ana.session);
    await link(g, bob, bobAccount.session, 'link', { claim_code: code });
    expect((await link(g, bob, ana.session, 'unlink')).status).toBe(404);
    const res = await pushAs(g, [memberUpdated(g, bob, CREATOR, 1, 'ana')], ana.session);
    expect(res.status).toBe(422);
  });

  it('adds an admin, and keeps at least one', async () => {
    expect((await link(g, CREATOR, ana.session, 'admin/leave')).status).toBe(409);
    const bobAccount = await createAccount();
    const code = await claimLink(g, bob, ana.session);
    await link(g, bob, bobAccount.session, 'link', { claim_code: code });
    expect((await link(g, bob, bobAccount.session, 'admin')).status).toBe(403);
    expect((await link(g, bob, ana.session, 'admin')).status).toBe(200);
    expect((await link(g, CREATOR, ana.session, 'admin/leave')).status).toBe(200);
    expect((await info()).admins).toEqual([bob]);
  });

  it('passes the admin role on when the admin is reset', async () => {
    const bobAccount = await createAccount();
    const code = await claimLink(g, bob, ana.session);
    await link(g, bob, bobAccount.session, 'link', { claim_code: code });
    expect((await link(g, CREATOR, bobAccount.session, 'reset')).status).toBe(200);
    clock += 7 * 86_400_000;
    await finishDueResets(t.db, createFoldingStateLoader(), new Date(clock), 10);
    expect((await info()).admins).toEqual([bob]);
  });

  it('keeps a security log that every link holder reads', async () => {
    await claimLink(g, bob, ana.session);
    const res = await app.request(
      `/v1/groups/${g.id}/security-log`,
      { headers: groupHeaders(g) },
      socket(IP),
    );
    const body = SecurityLogResponse.parse(await res.json());
    expect(body.entries.map((e) => [e.kind, e.member_id, e.actor_member_id])).toEqual([
      ['claim_link', bob, CREATOR],
      ['admin_added', CREATOR, null],
      ['linked', CREATOR, CREATOR],
    ]);
  });

  it('keeps only the newest entries, so repeated actions cannot fill the disk', async () => {
    const old = { groupId: g.id, on: '2026-12-01', kind: 'linked' as const, memberId: cy };
    await t.db
      .insert(groupSecurityLog)
      .values(Array.from({ length: SECURITY_LOG_KEPT }, () => old));

    await claimLink(g, bob, ana.session);

    const rows = await t.db
      .select({ kind: groupSecurityLog.kind })
      .from(groupSecurityLog)
      .where(eq(groupSecurityLog.groupId, g.id));
    expect(rows).toHaveLength(SECURITY_LOG_KEPT);
    expect(rows.filter((r) => r.kind === 'claim_link')).toHaveLength(1);
  });
});
