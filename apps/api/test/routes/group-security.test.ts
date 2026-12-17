import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { GroupResponse, GroupSecurityResponse, newId } from '@balance/schema';
import type { Hono } from 'hono';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
import { DEFAULT_LIMITS } from '../../src/config';
import { groups, pinGrants } from '../../src/db/schema/index';
import { openTestDb, type TestDb } from '../db/helpers';
import {
  createGroup,
  expectRateLimited,
  limitsWith,
  makeApp,
  oneMember,
  socket,
  type Group,
} from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

const IP = '198.51.100.1';
const PIN = '482916';
const PIN2 = '730215';
const DEVICE_A = 'device-a-0001';
const DEVICE_B = 'device-b-0002';

let t: TestDb;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS);
});

/** Credentials of one device: the group token and, when the group has a PIN, a grant. */
interface Creds {
  token: string;
  grant?: string;
}

function headers(c: Creds): Record<string, string> {
  const h: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${c.token}`,
  };
  if (c.grant !== undefined) h['x-pin-grant'] = c.grant;
  return h;
}

function post(a: Hono, path: string, c: Creds, body: unknown, ip = IP) {
  return a.request(
    `/v1${path}`,
    { method: 'POST', headers: headers(c), body: JSON.stringify(body) },
    socket(ip),
  );
}

function getGroup(a: Hono, g: Group, c: Creds, ip = IP) {
  return a.request(`/v1/groups/${g.id}`, { headers: headers(c) }, socket(ip));
}

function pullAs(a: Hono, g: Group, c: Creds, ip = IP) {
  return a.request(`/v1/groups/${g.id}/events`, { headers: headers(c) }, socket(ip));
}

function pushAs(a: Hono, g: Group, c: Creds, name: string, ip = IP) {
  return a.request(
    `/v1/groups/${g.id}/events`,
    {
      method: 'POST',
      headers: headers(c),
      body: JSON.stringify({ events: [oneMember(g, name)] }),
    },
    socket(ip),
  );
}

function setPin(
  a: Hono,
  g: Group,
  c: Creds,
  body: { current_pin: string | null; new_pin: string; grant: string; device_id?: string },
  ip = IP,
) {
  return post(a, `/groups/${g.id}/pin`, c, { device_id: DEVICE_A, ...body }, ip);
}

function unlock(
  a: Hono,
  g: Group,
  token: string,
  pin: string,
  grant: string,
  device = DEVICE_B,
  ip = IP,
) {
  return post(a, `/groups/${g.id}/unlock`, { token }, { pin, grant, device_id: device }, ip);
}

function rotate(a: Hono, g: Group, c: Creds, newToken: string, grant: string, ip = IP) {
  return post(a, `/groups/${g.id}/link`, c, { token: newToken, grant, device_id: DEVICE_A }, ip);
}

async function expectCode(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string } };
  expect(body.error.code).toBe(code);
}

/** A group with a PIN set by device A. Returns A's grant. */
async function groupWithPin(a: Hono = app): Promise<{ g: Group; grantA: string }> {
  const g = await createGroup(a);
  const grantA = newGroupToken();
  const res = await setPin(
    a,
    g,
    { token: g.token },
    { current_pin: null, new_pin: PIN, grant: grantA },
  );
  expect(res.status).toBe(200);
  expect(GroupSecurityResponse.parse(await res.json())).toEqual({ pin_set: true });
  return { g, grantA };
}

async function storedGroup(id: string) {
  const [row] = await t.db.select().from(groups).where(eq(groups.id, id));
  if (row === undefined) throw new Error('no group');
  return row;
}

describe('group PIN', () => {
  it('reports pin_set and guards every group route once a PIN is set', async () => {
    const g = await createGroup(app);
    const before = GroupResponse.parse(await (await getGroup(app, g, { token: g.token })).json());
    expect(before.pin_set).toBe(false);

    const grantA = newGroupToken();
    const res = await setPin(
      app,
      g,
      { token: g.token },
      { current_pin: null, new_pin: PIN, grant: grantA },
    );
    expect(res.status).toBe(200);

    // The token alone is no longer enough, for reads and writes alike.
    await expectCode(await getGroup(app, g, { token: g.token }), 403, 'pin_required');
    await expectCode(await pullAs(app, g, { token: g.token }), 403, 'pin_required');
    await expectCode(await pushAs(app, g, { token: g.token }, 'Eve'), 403, 'pin_required');
    // A malformed or unknown grant is the same 403.
    await expectCode(await pullAs(app, g, { token: g.token, grant: 'x' }), 403, 'pin_required');
    await expectCode(
      await pullAs(app, g, { token: g.token, grant: newGroupToken() }),
      403,
      'pin_required',
    );

    // The device that set the PIN keeps working with its grant.
    const a = { token: g.token, grant: grantA };
    const after = GroupResponse.parse(await (await getGroup(app, g, a)).json());
    expect(after.pin_set).toBe(true);
    expect((await pullAs(app, g, a)).status).toBe(200);
    expect((await pushAs(app, g, a, 'Ben')).status).toBe(200);
  });

  it('stores only a slow salted hash of the PIN and a SHA-256 hash of each grant', async () => {
    const { g, grantA } = await groupWithPin();
    const row = await storedGroup(g.id);
    expect(row.pinHash).toMatch(/^scrypt\$15\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(row.pinHash).not.toContain(PIN);
    const grants = await t.db.select().from(pinGrants).where(eq(pinGrants.groupId, g.id));
    expect(grants).toHaveLength(1);
    expect(grants[0]?.deviceId).toBe(DEVICE_A);
    expect(
      Buffer.from(grants[0]?.grantHash ?? []).equals(Buffer.from(hashGroupToken(grantA))),
    ).toBe(true);
    expect(grants[0]?.createdOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Same PIN on another group: another salt, another hash.
    const { g: other } = await groupWithPin();
    expect((await storedGroup(other.id)).pinHash).not.toBe(row.pinHash);
  });

  it('unlocks a device with the right PIN only', async () => {
    const { g } = await groupWithPin();
    const grantB = newGroupToken();
    await expectCode(await unlock(app, g, g.token, '000000', grantB), 403, 'pin_incorrect');
    await expectCode(await pullAs(app, g, { token: g.token, grant: grantB }), 403, 'pin_required');

    const ok = await unlock(app, g, g.token, PIN, grantB);
    expect(ok.status).toBe(200);
    expect(GroupSecurityResponse.parse(await ok.json())).toEqual({ pin_set: true });
    expect((await pullAs(app, g, { token: g.token, grant: grantB })).status).toBe(200);

    // A retry with the same grant (lost response) is fine and stores nothing new. A new grant
    // with the same device ID is added: grants are keyed by their hash, not the device (R4).
    expect((await unlock(app, g, g.token, PIN, grantB)).status).toBe(200);
    expect(await t.db.select().from(pinGrants).where(eq(pinGrants.groupId, g.id))).toHaveLength(2);
    const grantB2 = newGroupToken();
    expect((await unlock(app, g, g.token, PIN, grantB2)).status).toBe(200);
    expect((await pullAs(app, g, { token: g.token, grant: grantB })).status).toBe(200);
    expect((await pullAs(app, g, { token: g.token, grant: grantB2 })).status).toBe(200);
  });

  it('needs the token to try a PIN, and a grant opens only its own group', async () => {
    const { g } = await groupWithPin();
    const { g: other, grantA: otherGrant } = await groupWithPin();
    await expectCode(
      await unlock(app, g, newGroupToken(), PIN, newGroupToken()),
      401,
      'unauthorized',
    );
    // Token of group g with the grant of group other.
    await expectCode(
      await pullAs(app, g, { token: g.token, grant: otherGrant }),
      403,
      'pin_required',
    );
    // A token of another group on this path is the uniform 401.
    await expectCode(await unlock(app, g, other.token, PIN, newGroupToken()), 401, 'unauthorized');
  });

  it('unlock without a PIN stores nothing', async () => {
    const g = await createGroup(app);
    const res = await unlock(app, g, g.token, PIN, newGroupToken());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pin_set: false });
    expect(await t.db.select().from(pinGrants)).toEqual([]);
  });

  it('changes the PIN only with the current PIN, and revokes every grant', async () => {
    const { g, grantA } = await groupWithPin();
    const grantB = newGroupToken();
    expect((await unlock(app, g, g.token, PIN, grantB)).status).toBe(200);
    const a = { token: g.token, grant: grantA };

    // No current PIN, or a wrong one: refused, nothing changes.
    await expectCode(
      await setPin(app, g, a, { current_pin: null, new_pin: PIN2, grant: newGroupToken() }),
      403,
      'pin_incorrect',
    );
    await expectCode(
      await setPin(app, g, a, { current_pin: '111111', new_pin: PIN2, grant: newGroupToken() }),
      403,
      'pin_incorrect',
    );
    expect((await pullAs(app, g, { token: g.token, grant: grantB })).status).toBe(200);
    // A device without a grant cannot change it, even with the right PIN.
    await expectCode(
      await setPin(
        app,
        g,
        { token: g.token },
        { current_pin: PIN, new_pin: PIN2, grant: newGroupToken() },
      ),
      403,
      'pin_required',
    );

    const grantA2 = newGroupToken();
    const changed = await setPin(app, g, a, { current_pin: PIN, new_pin: PIN2, grant: grantA2 });
    expect(changed.status).toBe(200);
    // Every earlier grant is revoked, the one of the changing device included.
    await expectCode(await pullAs(app, g, { token: g.token, grant: grantB }), 403, 'pin_required');
    await expectCode(await pullAs(app, g, a), 403, 'pin_required');
    expect((await pullAs(app, g, { token: g.token, grant: grantA2 })).status).toBe(200);
    // The old PIN no longer unlocks; the new one does.
    await expectCode(await unlock(app, g, g.token, PIN, grantB), 403, 'pin_incorrect');
    expect((await unlock(app, g, g.token, PIN2, grantB)).status).toBe(200);
  });

  it('removes the PIN with the current PIN and revokes every grant', async () => {
    const { g, grantA } = await groupWithPin();
    const a = { token: g.token, grant: grantA };
    const remove = (pin: string) =>
      post(app, `/groups/${g.id}/pin/remove`, a, { current_pin: pin });
    await expectCode(await remove('999999'), 403, 'pin_incorrect');
    const res = await remove(PIN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pin_set: false });
    expect((await storedGroup(g.id)).pinHash).toBeNull();
    expect(await t.db.select().from(pinGrants)).toEqual([]);
    expect((await pullAs(app, g, { token: g.token })).status).toBe(200);
  });

  it('refuses malformed bodies with a fixed 400 that echoes nothing', async () => {
    const g = await createGroup(app);
    const bad = [
      { current_pin: null, new_pin: '12345', grant: newGroupToken(), device_id: DEVICE_A },
      { current_pin: null, new_pin: '12345a', grant: newGroupToken(), device_id: DEVICE_A },
      { current_pin: null, new_pin: '1'.repeat(13), grant: newGroupToken(), device_id: DEVICE_A },
      { current_pin: null, new_pin: PIN, grant: 'short', device_id: DEVICE_A },
      { current_pin: null, new_pin: PIN, grant: newGroupToken(), device_id: 'system' },
      { current_pin: null, new_pin: PIN, grant: newGroupToken(), device_id: DEVICE_A, x: 1 },
    ];
    for (const body of bad) {
      const res = await post(app, `/groups/${g.id}/pin`, { token: g.token }, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: { code: 'invalid_request', message: 'Request body is invalid.' },
      });
    }
    expect((await storedGroup(g.id)).pinHash).toBeNull();
  });

  it('limits the grants of one group: at the cap the oldest grant is dropped (R5)', async () => {
    const small = makeApp(t, limitsWith({}, { maxPinGrantsPerGroup: 2 }));
    const { g, grantA } = await groupWithPin(small);
    const grantB = newGroupToken();
    const grantC = newGroupToken();
    expect((await unlock(small, g, g.token, PIN, grantB, DEVICE_B)).status).toBe(200);
    // Made-up device IDs cannot block real devices: the oldest grant (A) makes room.
    expect((await unlock(small, g, g.token, PIN, grantC, 'device-c-0003')).status).toBe(200);
    expect(await t.db.select().from(pinGrants).where(eq(pinGrants.groupId, g.id))).toHaveLength(2);
    await expectCode(
      await pullAs(small, g, { token: g.token, grant: grantA }),
      403,
      'pin_required',
    );
    expect((await pullAs(small, g, { token: g.token, grant: grantB })).status).toBe(200);
    expect((await pullAs(small, g, { token: g.token, grant: grantC })).status).toBe(200);
    // A retry of a stored grant drops nothing.
    expect((await unlock(small, g, g.token, PIN, grantB, DEVICE_B)).status).toBe(200);
    expect((await pullAs(small, g, { token: g.token, grant: grantC })).status).toBe(200);
  });
});

describe('PIN attempt limits', () => {
  it('locks out PIN guesses per group without touching devices that hold a grant', async () => {
    const limited = makeApp(
      t,
      limitsWith({
        pinAttemptPerGroup: { max: 3, windowSeconds: 900 },
        pinAttemptPerIp: { max: 100, windowSeconds: 900 },
      }),
    );
    const { g, grantA } = await groupWithPin(limited);
    const a = { token: g.token, grant: grantA };
    // A stranger with the leaked link guesses from many addresses.
    for (let i = 0; i < 3; i += 1) {
      await expectCode(
        await unlock(limited, g, g.token, `00000${i}`, newGroupToken(), DEVICE_B, `203.0.113.${i}`),
        403,
        'pin_incorrect',
      );
    }
    await expectRateLimited(
      await unlock(limited, g, g.token, PIN, newGroupToken(), DEVICE_B, '203.0.113.50'),
    );
    // Even the right PIN waits now (no oracle), from any address.
    await expectRateLimited(await unlock(limited, g, g.token, PIN, newGroupToken(), DEVICE_B, IP));
    // A member whose device holds a grant is not affected at all.
    expect((await pullAs(limited, g, a)).status).toBe(200);
    expect((await pushAs(limited, g, a, 'Ben')).status).toBe(200);

    // A rotation by that member cuts off the old link and refills the group budget.
    const newToken = newGroupToken();
    const grantA2 = newGroupToken();
    expect((await rotate(limited, g, a, newToken, grantA2)).status).toBe(200);
    expect((await unlock(limited, g, newToken, PIN, newGroupToken())).status).toBe(200);
    await expectCode(
      await unlock(limited, g, g.token, PIN, newGroupToken(), DEVICE_B, '203.0.113.50'),
      401,
      'unauthorized',
    );
  });

  it('limits PIN guesses per IP, and a right PIN uses no budget', async () => {
    const limited = makeApp(
      t,
      limitsWith({
        pinAttemptPerGroup: { max: 100, windowSeconds: 900 },
        pinAttemptPerIp: { max: 2, windowSeconds: 900 },
      }),
    );
    const { g } = await groupWithPin(limited);
    for (let i = 0; i < 5; i += 1) {
      expect((await unlock(limited, g, g.token, PIN, newGroupToken(), DEVICE_B, IP)).status).toBe(
        200,
      );
    }
    const bad = '203.0.113.9';
    await expectCode(
      await unlock(limited, g, g.token, '111111', newGroupToken(), DEVICE_B, bad),
      403,
      'pin_incorrect',
    );
    await expectCode(
      await unlock(limited, g, g.token, '111112', newGroupToken(), DEVICE_B, bad),
      403,
      'pin_incorrect',
    );
    await expectRateLimited(await unlock(limited, g, g.token, PIN, newGroupToken(), DEVICE_B, bad));
    // Another address still works.
    expect((await unlock(limited, g, g.token, PIN, newGroupToken(), DEVICE_B, IP)).status).toBe(
      200,
    );
  });

  it('a burst of parallel guesses cannot pass the budget', async () => {
    const limited = makeApp(
      t,
      limitsWith({
        pinAttemptPerGroup: { max: 4, windowSeconds: 900 },
        pinAttemptPerIp: { max: 100, windowSeconds: 900 },
      }),
    );
    const { g } = await groupWithPin(limited);
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        unlock(
          limited,
          g,
          g.token,
          String(100000 + i),
          newGroupToken(),
          DEVICE_B,
          `203.0.113.${i}`,
        ),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 403)).toHaveLength(4);
    expect(statuses.filter((s) => s === 429)).toHaveLength(8);
  });
});

describe('link rotation', () => {
  it('replaces the token at once: the old token is refused, the new one works', async () => {
    const g = await createGroup(app);
    const newToken = newGroupToken();
    const res = await rotate(app, g, { token: g.token }, newToken, newGroupToken());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pin_set: false });
    await expectCode(await pullAs(app, g, { token: g.token }), 401, 'unauthorized');
    await expectCode(await pushAs(app, g, { token: g.token }, 'Eve'), 401, 'unauthorized');
    await expectCode(await getGroup(app, g, { token: g.token }), 401, 'unauthorized');
    expect((await pullAs(app, g, { token: newToken })).status).toBe(200);
    expect((await pushAs(app, g, { token: newToken }, 'Ben')).status).toBe(200);
    const row = await storedGroup(g.id);
    expect(Buffer.from(row.tokenHash).equals(Buffer.from(hashGroupToken(newToken)))).toBe(true);
    // No grant is stored for a group without a PIN.
    expect(await t.db.select().from(pinGrants)).toEqual([]);
  });

  it('is idempotent: a retry with the new token is a no-op, the old token stays refused', async () => {
    const { g, grantA } = await groupWithPin();
    const newToken = newGroupToken();
    const grantA2 = newGroupToken();
    const body = { token: newToken, grant: grantA2, device_id: DEVICE_A };
    expect(
      (await post(app, `/groups/${g.id}/link`, { token: g.token, grant: grantA }, body)).status,
    ).toBe(200);
    // Device B unlocks with the new link before the retry arrives.
    const grantB = newGroupToken();
    expect((await unlock(app, g, newToken, PIN, grantB, DEVICE_B)).status).toBe(200);
    // The response was lost. The device retries with what it saved before the call.
    const retry = await post(
      app,
      `/groups/${g.id}/link`,
      { token: newToken, grant: grantA2 },
      body,
    );
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ pin_set: true });
    expect((await pullAs(app, g, { token: newToken, grant: grantA2 })).status).toBe(200);
    // The retry revoked no grant: B still syncs.
    expect((await pullAs(app, g, { token: newToken, grant: grantB })).status).toBe(200);
    // A retry with the old credentials cannot undo or redo it.
    await expectCode(
      await post(app, `/groups/${g.id}/link`, { token: g.token, grant: grantA }, body),
      401,
      'unauthorized',
    );
  });

  it('revokes every grant; the rotating device keeps working with its new grant', async () => {
    const { g, grantA } = await groupWithPin();
    const grantB = newGroupToken();
    expect((await unlock(app, g, g.token, PIN, grantB)).status).toBe(200);
    const newToken = newGroupToken();
    const grantA2 = newGroupToken();
    expect(
      (await rotate(app, g, { token: g.token, grant: grantA }, newToken, grantA2)).status,
    ).toBe(200);

    // Device B has the new link (a member sent it) but its old grant is revoked.
    await expectCode(await pullAs(app, g, { token: newToken, grant: grantB }), 403, 'pin_required');
    await expectCode(await pullAs(app, g, { token: newToken, grant: grantA }), 403, 'pin_required');
    expect((await pullAs(app, g, { token: newToken, grant: grantA2 })).status).toBe(200);
    // B enters the PIN again with the new link.
    const grantB2 = newGroupToken();
    expect((await unlock(app, g, newToken, PIN, grantB2)).status).toBe(200);
    expect((await pullAs(app, g, { token: newToken, grant: grantB2 })).status).toBe(200);
  });

  it('needs a grant when the group has a PIN', async () => {
    const { g } = await groupWithPin();
    await expectCode(
      await rotate(app, g, { token: g.token }, newGroupToken(), newGroupToken()),
      403,
      'pin_required',
    );
    const row = await storedGroup(g.id);
    expect(Buffer.from(row.tokenHash).equals(Buffer.from(hashGroupToken(g.token)))).toBe(true);
  });

  it('two devices rotating at once: exactly one wins, the store is consistent', async () => {
    const g = await createGroup(app);
    const tokens = [newGroupToken(), newGroupToken(), newGroupToken()];
    const results = await Promise.all(
      tokens.map((n) => rotate(app, g, { token: g.token }, n, newGroupToken())),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 401)).toHaveLength(2);
    const winner = tokens[statuses.indexOf(200)] ?? '';
    const row = await storedGroup(g.id);
    expect(Buffer.from(row.tokenHash).equals(Buffer.from(hashGroupToken(winner)))).toBe(true);
    for (const n of tokens) {
      expect((await pullAs(app, g, { token: n })).status).toBe(n === winner ? 200 : 401);
    }
  });

  it('is atomic: a refused rotation changes nothing', async () => {
    const { g, grantA } = await groupWithPin();
    const other = await createGroup(app);
    const grantB = newGroupToken();
    expect((await unlock(app, g, g.token, PIN, grantB)).status).toBe(200);
    // The new token is the token of another group: the unique index refuses it.
    await expectCode(
      await rotate(app, g, { token: g.token, grant: grantA }, other.token, newGroupToken()),
      409,
      'token_in_use',
    );
    expect((await pullAs(app, g, { token: g.token, grant: grantA })).status).toBe(200);
    expect((await pullAs(app, g, { token: g.token, grant: grantB })).status).toBe(200);
    expect((await pullAs(app, other, { token: other.token })).status).toBe(200);
    expect(await t.db.select().from(pinGrants).where(eq(pinGrants.groupId, g.id))).toHaveLength(2);
  });

  it('refuses a path ID that is not the group of the token', async () => {
    const g = await createGroup(app);
    const res = await post(
      app,
      `/groups/${newId()}/link`,
      { token: g.token },
      {
        token: newGroupToken(),
        grant: newGroupToken(),
        device_id: DEVICE_A,
      },
    );
    await expectCode(res, 401, 'unauthorized');
    expect((await pullAs(app, g, { token: g.token })).status).toBe(200);
  });
});

describe('secrets', () => {
  it('never puts a PIN, token, or grant in a response or a log', async () => {
    const seen: string[] = [];
    const unhandled: Error[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        seen.push(args.map(String).join(' '));
      }),
    );
    try {
      const a2 = makeApp(t, PERMISSIVE_TEST_LIMITS, { onUnhandledError: (e) => unhandled.push(e) });
      const g = await createGroup(a2);
      const grantA = newGroupToken();
      const grantB = newGroupToken();
      const newToken = newGroupToken();
      const grantA2 = newGroupToken();
      const texts: string[] = [];
      const keep = async (res: Response) => {
        texts.push(String(res.status), await res.text(), JSON.stringify([...res.headers]));
      };
      await keep(
        await setPin(a2, g, { token: g.token }, { current_pin: null, new_pin: PIN, grant: grantA }),
      );
      await keep(await unlock(a2, g, g.token, PIN2, grantB));
      await keep(await unlock(a2, g, g.token, PIN, grantB));
      await keep(await getGroup(a2, g, { token: g.token, grant: grantB }));
      await keep(await rotate(a2, g, { token: g.token, grant: grantA }, newToken, grantA2));
      await keep(
        await setPin(
          a2,
          g,
          { token: newToken, grant: grantA2 },
          { current_pin: PIN2, new_pin: PIN, grant: grantA },
        ),
      );
      await keep(await post(a2, `/groups/${g.id}/pin`, { token: newToken }, { new_pin: PIN }));
      const all = [...seen, ...texts].join('\n');
      for (const secret of [PIN, PIN2, g.token, newToken, grantA, grantB, grantA2]) {
        expect(all).not.toContain(secret);
      }
      const hash = (await storedGroup(g.id)).pinHash ?? '';
      expect(all).not.toContain(hash);
      expect(all).not.toContain('scrypt');
      expect(unhandled).toEqual([]);
      expect(seen).toEqual([]);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

/** A push whose body waits until `release` is called. Its headers pass auth at once. */
/**
 * A push whose body waits for `release()`. `reading` settles when the route asks for the body,
 * that is, once the push has passed auth (highWaterMark 0: the stream reads nothing ahead).
 */
function stalledPush(a: Hono, g: Group, c: Creds, name: string) {
  let release!: () => void;
  let markReading!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const reading = new Promise<void>((r) => {
    markReading = r;
  });
  const payload = new TextEncoder().encode(JSON.stringify({ events: [oneMember(g, name)] }));
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(ctrl) {
        markReading();
        await gate;
        ctrl.enqueue(payload);
        ctrl.close();
      },
    },
    { highWaterMark: 0 },
  );
  const init = {
    method: 'POST',
    headers: { ...headers(c), 'content-length': String(payload.length) },
    body,
    duplex: 'half',
  } as RequestInit;
  const pending = a.request(`/v1/groups/${g.id}/events`, init, socket('203.0.113.9'));
  return { pending, reading, release };
}

describe('PIN review', () => {
  it('R1: right-PIN unlocks use a budget that nothing gives back', async () => {
    const limited = makeApp(t, DEFAULT_LIMITS);
    const { g, grantA } = await groupWithPin(limited);
    const statuses: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      statuses.push((await unlock(limited, g, g.token, PIN, newGroupToken())).status);
    }
    // Setting the PIN ran one hash too, so the IP has max - 1 checks left.
    const allowed = DEFAULT_LIMITS.rate.pinCheckPerIp.max - 1;
    expect(statuses.slice(0, allowed).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(allowed).every((s) => s === 429)).toBe(true);
    // Sync of a device that holds a grant is not touched (F3).
    const a = { token: g.token, grant: grantA };
    expect((await pullAs(limited, g, a)).status).toBe(200);
    expect((await pushAs(limited, g, a, 'Ben')).status).toBe(200);
  }, 60_000);

  it('R1: the group check budget holds across addresses and a rotation refills it', async () => {
    const limited = makeApp(t, limitsWith({ pinCheckPerGroup: { max: 3, windowSeconds: 900 } }));
    const { g, grantA } = await groupWithPin(limited);
    for (let i = 0; i < 2; i += 1) {
      const res = await unlock(
        limited,
        g,
        g.token,
        PIN,
        newGroupToken(),
        DEVICE_B,
        `203.0.113.${i}`,
      );
      expect(res.status).toBe(200);
    }
    await expectRateLimited(
      await unlock(limited, g, g.token, PIN, newGroupToken(), DEVICE_B, '203.0.113.7'),
    );
    const a = { token: g.token, grant: grantA };
    expect((await pullAs(limited, g, a)).status).toBe(200);
    const newToken = newGroupToken();
    expect((await rotate(limited, g, a, newToken, newGroupToken())).status).toBe(200);
    expect((await unlock(limited, g, newToken, PIN, newGroupToken())).status).toBe(200);
  });

  it('R1: unlock is behind the push limiter, in buckets apart from the group sync budget', async () => {
    const limited = makeApp(
      t,
      limitsWith({
        pushPerGroup: { max: 3, windowSeconds: 3600 },
        pushPerIp: { max: 1000, windowSeconds: 3600 },
      }),
    );
    const { g, grantA } = await groupWithPin(limited);
    // The PIN set used one push token of the group. A stranger with the link spams unlock.
    for (let i = 0; i < 3; i += 1) {
      const res = await unlock(
        limited,
        g,
        g.token,
        '000000',
        newGroupToken(),
        DEVICE_B,
        `203.0.113.${i}`,
      );
      expect(res.status).toBe(403);
    }
    await expectRateLimited(
      await unlock(limited, g, g.token, PIN, newGroupToken(), DEVICE_B, '203.0.113.8'),
    );
    // The member's pushes still have the group push budget.
    const a = { token: g.token, grant: grantA };
    expect((await pushAs(limited, g, a, 'Ben')).status).toBe(200);
    expect((await pushAs(limited, g, a, 'Cleo')).status).toBe(200);
  });

  it('R2: a push that passed auth before a rotation stores nothing after it', async () => {
    const g = await createGroup(app);
    const stalled = stalledPush(app, g, { token: g.token }, 'Mallory');
    await stalled.reading;
    const newToken = newGroupToken();
    expect((await rotate(app, g, { token: g.token }, newToken, newGroupToken())).status).toBe(200);
    stalled.release();
    await expectCode(await stalled.pending, 401, 'unauthorized');
    const log = await (await pullAs(app, g, { token: newToken })).text();
    expect(log).not.toContain('Mallory');
  });

  it('R2: a push that passed auth before a PIN change stores nothing after it', async () => {
    const { g, grantA } = await groupWithPin();
    const a = { token: g.token, grant: grantA };
    const stalled = stalledPush(app, g, a, 'Mallory');
    await stalled.reading;
    const grantA2 = newGroupToken();
    const changed = await setPin(app, g, a, { current_pin: PIN, new_pin: PIN2, grant: grantA2 });
    expect(changed.status).toBe(200);
    stalled.release();
    await expectCode(await stalled.pending, 403, 'pin_required');
    const log = await (await pullAs(app, g, { token: g.token, grant: grantA2 })).text();
    expect(log).not.toContain('Mallory');
  });

  it('R2: a push that passed auth before a PIN was first set stores nothing after it', async () => {
    const g = await createGroup(app);
    const stalled = stalledPush(app, g, { token: g.token }, 'Mallory');
    await stalled.reading;
    const grantA = newGroupToken();
    const res = await setPin(
      app,
      g,
      { token: g.token },
      { current_pin: null, new_pin: PIN, grant: grantA },
    );
    expect(res.status).toBe(200);
    stalled.release();
    await expectCode(await stalled.pending, 403, 'pin_required');
  });

  it('R3: filling the key map cannot refill a used PIN budget (fail closed)', async () => {
    const limited = makeApp(
      t,
      limitsWith({ maxTrackedKeys: 3, pinAttemptPerGroup: { max: 2, windowSeconds: 900 } }),
    );
    const { g: target } = await groupWithPin(limited);
    const wrong = (g: Group, ip: string) =>
      unlock(limited, g, g.token, '000000', newGroupToken(), DEVICE_B, ip);
    await expectCode(await wrong(target, '203.0.113.1'), 403, 'pin_incorrect');
    await expectCode(await wrong(target, '203.0.113.2'), 403, 'pin_incorrect');
    await expectRateLimited(await wrong(target, '203.0.113.3'));
    // The attacker's own groups with PINs try to push the target's key out of the map.
    const own = [
      await groupWithPin(limited),
      await groupWithPin(limited),
      await groupWithPin(limited),
    ];
    await expectCode(await wrong(own[0]!.g, '203.0.113.10'), 403, 'pin_incorrect');
    await expectCode(await wrong(own[1]!.g, '203.0.113.11'), 403, 'pin_incorrect');
    // The map is full of buckets in use: a new key is refused, none is dropped.
    await expectRateLimited(await wrong(own[2]!.g, '203.0.113.12'));
    await expectRateLimited(await wrong(target, '203.0.113.60'));
  });

  it('R4: an unlock with the device ID of another device does not touch its grant', async () => {
    const { g, grantA } = await groupWithPin();
    const a = { token: g.token, grant: grantA };
    expect((await getGroup(app, g, a)).status).toBe(200);
    const grantX = newGroupToken();
    expect((await unlock(app, g, g.token, PIN, grantX, DEVICE_A)).status).toBe(200);
    expect((await getGroup(app, g, a)).status).toBe(200);
    expect((await getGroup(app, g, { token: g.token, grant: grantX })).status).toBe(200);
  });

  it('R7: the same grant may exist in two groups; each opens only its own group', async () => {
    const { g: one } = await groupWithPin();
    const { g: two } = await groupWithPin();
    const shared = newGroupToken();
    expect((await unlock(app, one, one.token, PIN, shared)).status).toBe(200);
    expect((await unlock(app, two, two.token, PIN, shared)).status).toBe(200);
    expect((await getGroup(app, one, { token: one.token, grant: shared })).status).toBe(200);
    expect((await getGroup(app, two, { token: two.token, grant: shared })).status).toBe(200);
    // Changing the PIN of one group revokes the grant there only.
    const a2 = newGroupToken();
    const pins = await t.db.select().from(pinGrants).where(eq(pinGrants.groupId, one.id));
    expect(pins).toHaveLength(2);
    const holder = { token: one.token, grant: shared };
    const res = await setPin(app, one, holder, { current_pin: PIN, new_pin: PIN2, grant: a2 });
    expect(res.status).toBe(200);
    await expectCode(
      await getGroup(app, one, { token: one.token, grant: shared }),
      403,
      'pin_required',
    );
    expect((await getGroup(app, two, { token: two.token, grant: shared })).status).toBe(200);
  });
});
