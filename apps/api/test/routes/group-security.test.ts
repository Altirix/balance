import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { GroupResponse, GroupSecurityResponse, newId } from '@balance/schema';
import type { Hono } from 'hono';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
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

afterEach(async () => {
  if (!t.client.closed) await t.client.close();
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

    // A retry with the same grant (lost response) is fine, and a new grant of the same device
    // replaces the old one.
    expect((await unlock(app, g, g.token, PIN, grantB)).status).toBe(200);
    const grantB2 = newGroupToken();
    expect((await unlock(app, g, g.token, PIN, grantB2)).status).toBe(200);
    await expectCode(await pullAs(app, g, { token: g.token, grant: grantB }), 403, 'pin_required');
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

  it('limits the grants of one group', async () => {
    const small = makeApp(t, limitsWith({}, { maxPinGrantsPerGroup: 2 }));
    const { g } = await groupWithPin(small);
    expect((await unlock(small, g, g.token, PIN, newGroupToken(), DEVICE_B)).status).toBe(200);
    await expectCode(
      await unlock(small, g, g.token, PIN, newGroupToken(), 'device-c-0003'),
      409,
      'pin_devices_full',
    );
    // A device that holds a grant may renew it.
    expect((await unlock(small, g, g.token, PIN, newGroupToken(), DEVICE_B)).status).toBe(200);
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
