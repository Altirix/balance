import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { ClientEvent, GroupResponse, newId } from '@balance/schema';
import type { Hono } from 'hono';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
import { DEFAULT_LIMITS, type LimitsConfig } from '../../src/config';
import { deleteGroupByMember, finishGroupPurge, pendingPurges } from '../../src/db/group-delete';
import { hashGroupId } from '../../src/db/group-security';
import {
  attachmentObjects,
  deletedGroups,
  devices,
  events,
  groups,
  pinGrants,
  recurringBills,
} from '../../src/db/schema/index';
import { createMemoryStorage, type MemoryStorage } from '../../src/storage/memory';
import { StorageError, type ObjectStorage } from '../../src/storage/types';
import { createFoldingStateLoader } from '../../src/sync/state-loader';
import * as f from '../attachments/fixtures';
import {
  CREATOR,
  DEVICE,
  groupCreated,
  groupUpdated,
  memberAdded,
  openTestDb,
  type TestDb,
} from '../db/helpers';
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
/** Name of every test group (`groupCreated`). */
const NAME = 'Flat 3';

let t: TestDb;
let storage: MemoryStorage;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
  storage = createMemoryStorage();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS, { storage });
});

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

function post(a: Hono, path: string, c: Creds, body?: unknown) {
  return a.request(
    `/v1${path}`,
    {
      method: 'POST',
      headers: headers(c),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    socket(IP),
  );
}

function del(g: Group, c: Creds = g, name = NAME, a: Hono = app) {
  return post(a, `/groups/${g.id}/delete`, c, { confirm_name: name });
}

function get(g: Group, c: Creds = g, a: Hono = app) {
  return a.request(`/v1/groups/${g.id}`, { headers: headers(c) }, socket(IP));
}

function pull(g: Group, c: Creds = g) {
  return app.request(`/v1/groups/${g.id}/events`, { headers: headers(c) }, socket(IP));
}

function push(g: Group, evs: ClientEvent[], c: Creds = g) {
  return post(app, `/groups/${g.id}/events`, c, { events: evs });
}

async function expectCode(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string } };
  expect(body.error.code).toBe(code);
}

/** Each upload gets other bytes, so no two pictures are the same file. */
let variant = 0;

async function upload(g: Group, c: Creds = g) {
  const id = newId();
  const bytes = f.webp(800, 600, (variant += 2));
  const res = await app.request(`/v1/groups/${g.id}/attachments/${id}`, {
    method: 'PUT',
    headers: {
      ...headers(c),
      'content-type': 'image/webp',
      'x-attachment-sha256': f.sha256(bytes),
    },
    body: bytes,
  });
  return { res, id };
}

function recurringCreated(groupId: string): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: groupId,
    entity_id: newId(),
    base_version: 0,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type: 'recurring.created',
    entity_type: 'recurring',
    payload: {
      title: 'Rent',
      amount: 90_000,
      currency: 'EUR',
      payer_member_id: CREATOR,
      preset_id: null,
      split: { method: 'equal', inputs: { participants: [{ member_id: CREATOR }] } },
      category_id: newId(),
      frequency: 'monthly',
      anchor_date: '2027-01-31',
      day_of_month: null,
      end_date: null,
      pro_rata: false,
    },
  });
}

/** Rows of a group in every table that holds group data. */
async function rowCounts(groupId: string) {
  const n = async (table: string) => {
    const r = (await t.db.execute(
      sql`select count(*)::int as n from ${sql.identifier(table)} where ${sql.identifier(
        table === 'groups' ? 'id' : 'group_id',
      )} = ${groupId}`,
    )) as unknown as { rows: { n: number }[] };
    return r.rows[0]?.n ?? 0;
  };
  return {
    groups: await n('groups'),
    events: await n('events'),
    devices: await n('devices'),
    pinGrants: await n('pin_grants'),
    recurringBills: await n('recurring_bills'),
    recurringOccurrences: await n('recurring_occurrences'),
    attachmentObjects: await n('attachment_objects'),
  };
}

const EMPTY = {
  groups: 0,
  events: 0,
  devices: 0,
  pinGrants: 0,
  recurringBills: 0,
  recurringOccurrences: 0,
  attachmentObjects: 0,
};

/** A group with a recurring bill, two files, and data in every table. */
async function fullGroup(): Promise<Group> {
  const g = await createGroup(app);
  expect((await push(g, [recurringCreated(g.id)])).status).toBe(200);
  expect((await upload(g)).res.status).toBe(201);
  expect((await upload(g)).res.status).toBe(201);
  return g;
}

async function setPin(g: Group, grant: string) {
  const res = await post(app, `/groups/${g.id}/pin`, g, {
    current_pin: null,
    new_pin: PIN,
    grant,
    device_id: 'device-a-0001',
  });
  expect(res.status).toBe(200);
}

describe('POST /groups/:id/delete', () => {
  it('removes every row and file of the group and keeps only a tombstone of two hashes', async () => {
    const g = await fullGroup();
    const other = await fullGroup();
    const before = await rowCounts(g.id);
    expect(before.events).toBeGreaterThan(0);
    expect(before.recurringBills).toBe(1);
    expect(before.devices).toBe(1);
    expect(before.attachmentObjects).toBe(2);

    const res = await del(g, g, '  flat   3 ');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });

    expect(await rowCounts(g.id)).toEqual(EMPTY);
    expect(storage.keys().filter((k) => k.startsWith(`${g.id}/`))).toEqual([]);
    const [tomb] = await t.db.select().from(deletedGroups);
    expect(Object.keys(tomb ?? {}).sort()).toEqual(['groupIdHash', 'tokenHash']);
    expect(Buffer.from(tomb!.groupIdHash).equals(Buffer.from(hashGroupId(g.id)))).toBe(true);
    expect(Buffer.from(tomb!.tokenHash).equals(Buffer.from(hashGroupToken(g.token)))).toBe(true);

    // The other group keeps all of its data.
    expect((await rowCounts(other.id)).attachmentObjects).toBe(2);
    expect(storage.keys().filter((k) => k.startsWith(`${other.id}/`))).toHaveLength(2);
    expect((await pull(other)).status).toBe(200);
  });

  it('compares the typed name with the current name, after a rename', async () => {
    const g = await createGroup(app);
    expect((await push(g, [groupUpdated(g.id, 1, 'Trip to Lisbon')])).status).toBe(200);
    await expectCode(await del(g, g, NAME), 422, 'confirmation_mismatch');
    expect((await del(g, g, 'trip to lisbon')).status).toBe(200);
  });

  it('refuses a wrong confirmation and changes nothing', async () => {
    const g = await fullGroup();
    const before = await rowCounts(g.id);
    await expectCode(await del(g, g, 'Flat 4'), 422, 'confirmation_mismatch');
    await expectCode(await del(g, g, ''), 422, 'confirmation_mismatch');
    expect((await post(app, `/groups/${g.id}/delete`, g, {})).status).toBe(400);
    expect((await post(app, `/groups/${g.id}/delete`, g, { confirm_name: 3 })).status).toBe(400);
    expect(await rowCounts(g.id)).toEqual(before);
    expect(storage.keys().filter((k) => k.startsWith(`${g.id}/`))).toHaveLength(2);
    expect((await pull(g)).status).toBe(200);
  });

  it('gives the uniform 401 to a wrong token and to a token of another group', async () => {
    const g = await createGroup(app);
    const other = await createGroup(app);
    await expectCode(await del(g, { token: newGroupToken() }), 401, 'unauthorized');
    await expectCode(await del(g, other), 401, 'unauthorized');
    expect((await rowCounts(g.id)).groups).toBe(1);
    expect((await rowCounts(other.id)).groups).toBe(1);
  });

  it('needs the PIN grant when the group has a PIN', async () => {
    const g = await createGroup(app);
    const grant = newGroupToken();
    await setPin(g, grant);
    await expectCode(await del(g, { token: g.token }), 403, 'pin_required');
    await expectCode(await del(g, { token: g.token, grant: newGroupToken() }), 403, 'pin_required');
    expect((await rowCounts(g.id)).groups).toBe(1);
    expect((await del(g, { token: g.token, grant })).status).toBe(200);
    expect(await rowCounts(g.id)).toEqual(EMPTY);
  });

  it('refuses the old token after a link rotation, with 401 before and after the delete', async () => {
    const g = await createGroup(app);
    const fresh = newGroupToken();
    const rot = await post(app, `/groups/${g.id}/link`, g, {
      token: fresh,
      grant: newGroupToken(),
      device_id: 'device-a-0001',
    });
    expect(rot.status).toBe(200);
    await expectCode(await del(g), 401, 'unauthorized');
    expect((await del(g, { token: fresh })).status).toBe(200);
    // The old token was never the last token: it still gets the uniform 401, not 410.
    await expectCode(await pull(g), 401, 'unauthorized');
    await expectCode(await pull(g, { token: fresh }), 410, 'group_deleted');
  });

  it('answers a repeat call, a late push, a pull, a read, an upload, and a keep with 410', async () => {
    const g = await createGroup(app);
    expect((await del(g)).status).toBe(200);
    await expectCode(await del(g), 410, 'group_deleted');
    await expectCode(await push(g, [oneMember(g, 'Late')]), 410, 'group_deleted');
    await expectCode(await pull(g), 410, 'group_deleted');
    await expectCode(await get(g), 410, 'group_deleted');
    await expectCode((await upload(g)).res, 410, 'group_deleted');
    await expectCode(await post(app, `/groups/${g.id}/keep`, g), 410, 'group_deleted');
    await expectCode(
      await post(app, `/groups/${g.id}/pin`, g, {
        current_pin: null,
        new_pin: PIN,
        grant: newGroupToken(),
        device_id: 'device-a-0001',
      }),
      410,
      'group_deleted',
    );
    expect(await rowCounts(g.id)).toEqual(EMPTY);
  });

  /** Sends a group create with this ID and token. */
  function create(groupId: string, token: string, a: Hono = app) {
    return a.request(
      '/v1/groups',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          events: [groupCreated(groupId), memberAdded(groupId, 'Ana', CREATOR)],
        }),
      },
      socket(IP),
    );
  }

  it('never lets a client make the same group ID again, and answers like an ID in use (T10)', async () => {
    const g = await createGroup(app);
    expect((await del(g)).status).toBe(200);
    // 409 as for a live group: a create does not tell that the group was deleted.
    await expectCode(await create(g.id, newGroupToken()), 409, 'group_exists');
    expect((await rowCounts(g.id)).groups).toBe(0);
  });

  it('refuses a create with the last token of a deleted group (T6)', async () => {
    const g = await createGroup(app);
    expect((await del(g)).status).toBe(200);
    const id = newId();
    await expectCode(await create(id, g.token), 409, 'group_exists');
    expect((await rowCounts(id)).groups).toBe(0);
    // Late devices of the deleted group still get 410.
    await expectCode(await pull(g), 410, 'group_deleted');
  });

  it('refuses a link rotation to the last token of a deleted group (T6)', async () => {
    const g = await createGroup(app);
    const other = await createGroup(app);
    expect((await del(g)).status).toBe(200);
    const rot = await post(app, `/groups/${other.id}/link`, other, {
      token: g.token,
      grant: newGroupToken(),
      device_id: 'device-a-0001',
    });
    await expectCode(rot, 409, 'token_in_use');
    expect((await pull(other)).status).toBe(200);
    await expectCode(await pull(g), 410, 'group_deleted');
  });

  it('keeps the group ID hash of a group whose last token is already in a tombstone (T6)', async () => {
    const first = await createGroup(app);
    expect((await del(first)).status).toBe(200);
    // A group made before the fix, with the last token of the deleted group.
    const second = await createGroup(app);
    await t.db
      .update(groups)
      .set({ tokenHash: hashGroupToken(first.token) })
      .where(eq(groups.id, second.id));
    expect((await del(second, { token: first.token })).status).toBe(200);
    const tombs = await t.db.select().from(deletedGroups);
    expect(tombs).toHaveLength(2);
    const ids = tombs.map((r) => Buffer.from(r.groupIdHash).toString('hex'));
    expect(ids).toContain(Buffer.from(hashGroupId(second.id)).toString('hex'));
    await expectCode(await create(second.id, newGroupToken()), 409, 'group_exists');
    await expectCode(await pull(first), 410, 'group_deleted');
  });

  it('answers 429 before the tombstone read when the failed-auth budget is spent (T9)', async () => {
    const limited = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 900 } }), {
      storage,
    });
    const g = await createGroup(limited);
    expect((await del(g, g, NAME, limited)).status).toBe(200);
    // The last token is proof: it gets 410 and uses no budget.
    await expectCode(await get(g, g, limited), 410, 'group_deleted');
    await expectCode(await get(g, { token: newGroupToken() }, limited), 401, 'unauthorized');
    // The budget is spent: even the last token of a deleted group gets 429, with no read.
    await expectRateLimited(await get(g, g, limited));
  });

  it('has its own rate budget', async () => {
    const limited = makeApp(
      t,
      limitsWith({ groupDeletePerGroup: { max: 1, windowSeconds: 3600 } }),
      {
        storage,
      },
    );
    const g = await createGroup(limited);
    await expectCode(await del(g, g, 'wrong', limited), 422, 'confirmation_mismatch');
    await expectRateLimited(await del(g, g, NAME, limited));
    expect((await rowCounts(g.id)).groups).toBe(1);
    // Sync is not affected.
    expect(
      (await limited.request(`/v1/groups/${g.id}/events`, { headers: headers(g) }, socket(IP)))
        .status,
    ).toBe(200);
  });
});

describe('crash safety of the purge', () => {
  const loader = createFoldingStateLoader();

  it('after step 1 alone every route answers 410, and the purge finishes later', async () => {
    const g = await fullGroup();
    await deleteGroupByMember(t.db, {
      groupId: g.id,
      credentials: { tokenHash: hashGroupToken(g.token), grantHash: null },
      confirmName: NAME,
      loader,
    });
    // The crash: no purge ran. The data is still stored but nothing can read or add to it.
    expect((await rowCounts(g.id)).events).toBeGreaterThan(0);
    expect(storage.keys().filter((k) => k.startsWith(`${g.id}/`))).toHaveLength(2);
    await expectCode(await pull(g), 410, 'group_deleted');
    await expectCode(await push(g, [oneMember(g, 'Late')]), 410, 'group_deleted');
    await expectCode(await get(g), 410, 'group_deleted');
    await expectCode((await upload(g)).res, 410, 'group_deleted');
    expect(await pendingPurges(t.db, 10)).toEqual([g.id]);

    expect(await finishGroupPurge(t.db, storage, g.id)).toBe(true);
    expect(await rowCounts(g.id)).toEqual(EMPTY);
    expect(storage.keys()).toEqual([]);
    expect(await pendingPurges(t.db, 10)).toEqual([]);
    // A repeat finds nothing to do.
    expect(await finishGroupPurge(t.db, storage, g.id)).toBe(false);
    await expectCode(await pull(g), 410, 'group_deleted');
  });

  it('a store failure during the delete leaves a marked group that a later call purges', async () => {
    let down = true;
    const flaky: ObjectStorage = {
      ...storage,
      deleteByPrefix: async (prefix) => {
        if (down) throw new StorageError('down');
        return storage.deleteByPrefix(prefix);
      },
    };
    const errors: Error[] = [];
    const flakyApp = makeApp(t, PERMISSIVE_TEST_LIMITS, {
      storage: flaky,
      onUnhandledError: (e) => errors.push(e),
    });
    const g = await createGroup(flakyApp);
    expect((await upload(g)).res.status).toBe(201);
    expect((await del(g, g, NAME, flakyApp)).status).toBe(200);
    expect(errors.map((e) => e.name)).toEqual(['StorageError']);
    // Deleted for every client, but the purge is not done.
    await expectCode(await pull(g), 410, 'group_deleted');
    expect(await pendingPurges(t.db, 10)).toEqual([g.id]);
    expect(storage.keys()).toHaveLength(1);
    down = false;
    expect(await finishGroupPurge(t.db, flaky, g.id)).toBe(true);
    expect(await rowCounts(g.id)).toEqual(EMPTY);
    expect(storage.keys()).toEqual([]);
  });

  it('a crash after the rows went still leaves no readable data and finishes', async () => {
    const g = await fullGroup();
    await deleteGroupByMember(t.db, {
      groupId: g.id,
      credentials: { tokenHash: hashGroupToken(g.token), grantHash: null },
      confirmName: NAME,
      loader,
    });
    // Steps 2 and 3 ran, then the process died before the second prefix pass and the row delete.
    let calls = 0;
    const dies: ObjectStorage = {
      ...storage,
      deleteByPrefix: async (prefix) => {
        calls += 1;
        if (calls === 2) throw new StorageError('crash');
        return storage.deleteByPrefix(prefix);
      },
    };
    await expect(finishGroupPurge(t.db, dies, g.id)).rejects.toBeInstanceOf(StorageError);
    expect({ ...(await rowCounts(g.id)), groups: 0 }).toEqual(EMPTY);
    expect((await rowCounts(g.id)).groups).toBe(1);
    await expectCode(await pull(g), 410, 'group_deleted');
    expect(await finishGroupPurge(t.db, storage, g.id)).toBe(true);
    expect(await rowCounts(g.id)).toEqual(EMPTY);
  });

  it('an object put after the first prefix pass is removed by the second', async () => {
    const g = await createGroup(app);
    const { id } = await upload(g);
    await deleteGroupByMember(t.db, {
      groupId: g.id,
      credentials: { tokenHash: hashGroupToken(g.token), grantHash: null },
      confirmName: NAME,
      loader,
    });
    let first = true;
    const racing: ObjectStorage = {
      ...storage,
      deleteByPrefix: async (prefix) => {
        const n = await storage.deleteByPrefix(prefix);
        if (first) {
          first = false;
          // An upload reserved before the mark puts its object now.
          await storage.put(`${g.id}/${id}`, f.webp(), 'image/webp');
        }
        return n;
      },
    };
    expect(await finishGroupPurge(t.db, racing, g.id)).toBe(true);
    expect(storage.keys()).toEqual([]);
  });

  it('never purges a group that is not marked', async () => {
    const g = await fullGroup();
    const before = await rowCounts(g.id);
    expect(await finishGroupPurge(t.db, storage, g.id)).toBe(false);
    expect(await rowCounts(g.id)).toEqual(before);
    expect(storage.keys()).toHaveLength(2);
  });

  it('keeps pin grants and devices of other groups', async () => {
    const a = await createGroup(app);
    const b = await createGroup(app);
    await setPin(b, newGroupToken());
    expect((await del(a)).status).toBe(200);
    expect(await t.db.select().from(pinGrants).where(eq(pinGrants.groupId, b.id))).toHaveLength(1);
    expect(await t.db.select().from(devices).where(eq(devices.groupId, b.id))).toHaveLength(1);
    expect(await t.db.select().from(events).where(eq(events.groupId, b.id))).not.toHaveLength(0);
    expect(await t.db.select().from(recurringBills)).toHaveLength(0);
    expect(await t.db.select().from(attachmentObjects)).toHaveLength(0);
  });
});

describe('retention date and "Keep group" (O3)', () => {
  /** Moves the last activity of a group back by days. */
  async function idle(g: Group, days: number) {
    await t.db.execute(
      sql`update groups set last_activity_at = now() - make_interval(days => ${days}::int) where id = ${g.id}`,
    );
  }

  async function planned(g: Group, a: Hono = app): Promise<string | null | undefined> {
    const res = await get(g, g, a);
    expect(res.status).toBe(200);
    return GroupResponse.parse(await res.json()).deletion_planned_on;
  }

  async function lastActivity(g: Group): Promise<Date> {
    const [row] = await t.db
      .select({ at: groups.lastActivityAt })
      .from(groups)
      .where(eq(groups.id, g.id));
    return row!.at;
  }

  it('reports no date for an active group', async () => {
    const g = await createGroup(app);
    expect(await planned(g)).toBeNull();
  });

  it('reports the planned UTC date inside the warning period only', async () => {
    const g = await createGroup(app);
    // 24 months is at least 730 days. 650 days idle is well before the warning period of 30 days.
    await idle(g, 650);
    expect(await planned(g)).toBeNull();
    await idle(g, 720);
    const expected = (
      (await t.db.execute(
        sql`select to_char((last_activity_at + interval '24 months') at time zone 'UTC', 'YYYY-MM-DD') as d from groups where id = ${g.id}`,
      )) as unknown as { rows: { d: string }[] }
    ).rows[0]?.d;
    expect(await planned(g)).toBe(expected);
  });

  it('moves the date to the warning record plus the warning days when that is later', async () => {
    const g = await createGroup(app);
    await idle(g, 800);
    await t.db.execute(
      sql`update groups set retention_warned_at = now() - interval '2 days' where id = ${g.id}`,
    );
    const expected = (
      (await t.db.execute(
        sql`select to_char((now() - interval '2 days' + interval '30 days') at time zone 'UTC', 'YYYY-MM-DD') as d`,
      )) as unknown as { rows: { d: string }[] }
    ).rows[0]?.d;
    expect(await planned(g)).toBe(expected);
  });

  it('"Keep group" counts as activity inside the warning period', async () => {
    const g = await createGroup(app);
    await idle(g, 720);
    await t.db.execute(sql`update groups set retention_warned_at = now() where id = ${g.id}`);
    const res = await post(app, `/groups/${g.id}/keep`, g);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deletion_planned_on: null });
    expect(await planned(g)).toBeNull();
    expect(Date.now() - (await lastActivity(g)).getTime()).toBeLessThan(60_000);
    const [row] = await t.db
      .select({ warned: groups.retentionWarnedAt })
      .from(groups)
      .where(eq(groups.id, g.id));
    expect(row?.warned).toBeNull();
  });

  it('"Keep group" stores nothing outside the warning period', async () => {
    const g = await createGroup(app);
    await idle(g, 100);
    const before = await lastActivity(g);
    const res = await post(app, `/groups/${g.id}/keep`, g);
    expect(res.status).toBe(200);
    expect(await lastActivity(g)).toEqual(before);
  });

  it('"Keep group" needs the token and the PIN grant', async () => {
    const g = await createGroup(app);
    await expectCode(
      await post(app, `/groups/${g.id}/keep`, { token: newGroupToken() }),
      401,
      'unauthorized',
    );
    await setPin(g, newGroupToken());
    await expectCode(await post(app, `/groups/${g.id}/keep`, g), 403, 'pin_required');
  });

  it('a member event ends the warning', async () => {
    const g = await createGroup(app);
    await idle(g, 720);
    await t.db.execute(sql`update groups set retention_warned_at = now() where id = ${g.id}`);
    expect((await push(g, [oneMember(g, 'Ben')])).status).toBe(200);
    expect(await planned(g)).toBeNull();
  });

  it('reports no date when retention is off', async () => {
    const off: LimitsConfig = {
      ...PERMISSIVE_TEST_LIMITS,
      retention: { ...DEFAULT_LIMITS.retention, enabled: false },
    };
    const a = makeApp(t, off, { storage });
    const g = await createGroup(a);
    await idle(g, 720);
    expect(await planned(g, a)).toBeNull();
  });
});
