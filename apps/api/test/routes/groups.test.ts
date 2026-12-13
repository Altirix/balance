import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  CreateGroupResponse,
  GroupResponse,
  newId,
  PushRejectedResponse,
  StoredEvent,
} from '@balance/schema';
import type { Hono } from 'hono';
import { createApp } from '../../src/app';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
import { toStoredEventJson } from '../../src/db/event-store';
import { devices, events, groups } from '../../src/db/schema/index';
import { openTestDb, type TestDb } from '../db/helpers';

const DEVICE = 'device-route-1';
const UNAUTHORIZED = {
  error: { code: 'unauthorized', message: 'Missing or invalid group token.' },
};

let t: TestDb;
let app: Hono;
let unhandled: Error[];

beforeEach(async () => {
  t = await openTestDb();
  unhandled = [];
  app = createApp({
    config: { maxBodyBytes: 1_048_576, version: 'test' },
    db: t.db,
    limits: PERMISSIVE_TEST_LIMITS,
    onUnhandledError: (err) => unhandled.push(err),
  });
});

afterEach(async () => {
  if (!t.client.closed) await t.client.close();
});

interface Envelope {
  id: string;
  group_id: string;
  entity_id: string;
  base_version: number;
  author_kind: 'member';
  author_member_id: string;
  device_id: string;
  batch_id: null;
  client_ts: string;
  schema_version: number;
}

/** Client-made create body: group.created, the creator's member.added, and extra members. */
function createBody(extra: string[] = []) {
  const groupId = newId();
  const creatorId = newId();
  const env = (entityId: string): Envelope => ({
    id: newId(),
    group_id: groupId,
    entity_id: entityId,
    base_version: 0,
    author_kind: 'member',
    author_member_id: creatorId,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T09:00:00.000Z',
    schema_version: 1,
  });
  const member = (entityId: string, name: string) => ({
    ...env(entityId),
    type: 'member.added',
    entity_type: 'member',
    payload: {
      name,
      periods: [{ join_date: '2026-01-01', leave_date: null }],
      payment_handles: [],
    },
  });
  const body = {
    events: [
      {
        ...env(groupId),
        type: 'group.created',
        entity_type: 'group',
        payload: { name: 'Flat 3', base_currency: 'EUR', time_zone: 'Europe/Berlin' },
      } as Record<string, unknown>,
      member(creatorId, 'Ana') as Record<string, unknown>,
      ...extra.map((name) => member(newId(), name) as Record<string, unknown>),
    ],
  };
  return { body, groupId, creatorId };
}

/** Posts a create request with `token` in the Authorization header (null: no header). */
function post(body: unknown, token: string | null = newGroupToken()): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return Promise.resolve(
    app.request('/v1/groups', {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

async function create(extra: string[] = []) {
  const token = newGroupToken();
  const res = await post(createBody(extra).body, token);
  expect(res.status).toBe(201);
  return { ...CreateGroupResponse.parse(await res.json()), token };
}

function get(path: string, headers: Record<string, string> = {}): Promise<Response> {
  return Promise.resolve(app.request(path, { headers }));
}

/** Every stored row of the API tables, as JSON text. */
async function allRowsText(): Promise<string> {
  const res = await t.client.query<{ t: string }>(
    `select coalesce(string_agg(x::text, ' '), '') as t from (
       select row_to_json(g) as x from groups g
       union all select row_to_json(e) from events e
       union all select row_to_json(d) from devices d) s`,
  );
  return res.rows[0]?.t ?? '';
}

describe('POST /v1/groups', () => {
  it('creates the group with the client token and never echoes the token', async () => {
    const token = newGroupToken();
    const res = await post(createBody(['Ben']).body, token);
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain(token);
    const body = CreateGroupResponse.parse(JSON.parse(text));
    expect(body.head_seq).toBe(3);
    expect(body.results.map((r) => [r.status, r.seq])).toEqual([
      ['inserted', 1],
      ['inserted', 2],
      ['inserted', 3],
    ]);
  });

  it('stores only the SHA-256 token hash, never the raw token', async () => {
    const { group_id, token } = await create();
    const [g] = await t.db.select().from(groups).where(eq(groups.id, group_id));
    expect(Buffer.from(g!.tokenHash).equals(Buffer.from(hashGroupToken(token)))).toBe(true);
    const text = await allRowsText();
    expect(text).toContain(group_id);
    expect(text).not.toContain(token);
    expect(text).not.toContain(Buffer.from(token, 'base64url').toString('hex'));
  });

  it('stores the initial events as seq 1 to n that validate, plus the device', async () => {
    const { group_id } = await create(['Ben', 'Cy']);
    const rows = await t.db
      .select()
      .from(events)
      .where(eq(events.groupId, group_id))
      .orderBy(events.seq);
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
    expect(rows.map((r) => r.type)).toEqual([
      'group.created',
      'member.added',
      'member.added',
      'member.added',
    ]);
    for (const row of rows) StoredEvent.parse(toStoredEventJson(row));
    const [g] = await t.db.select().from(groups).where(eq(groups.id, group_id));
    expect(g?.headSeq).toBe(4);
    const [d] = await t.db.select().from(devices).where(eq(devices.groupId, group_id));
    expect(d?.deviceId).toBe(DEVICE);
    expect(d?.lastMemberId).toBe(rows[1]?.entityId);
  });

  it('rejects invalid bodies with 400 and stores nothing', async () => {
    const wrongFirst = createBody();
    wrongFirst.body.events.reverse();
    const badZone = createBody();
    (badZone.body.events[0]!.payload as { time_zone: string }).time_zone = 'Mars/Olympus';
    const otherAuthor = createBody();
    otherAuthor.body.events[1]!.author_member_id = newId();
    const onlyGroup = createBody();
    onlyGroup.body.events.pop();
    const systemDevice = createBody();
    for (const e of systemDevice.body.events) e.device_id = 'system';
    for (const bad of [wrongFirst, badZone, otherAuthor, onlyGroup, systemDevice]) {
      const res = await post(bad.body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: 'invalid_request' } });
    }
    const res = await post('{not json');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_json' } });
    expect(await t.db.select().from(groups)).toHaveLength(0);
  });

  it('rejects a missing or malformed token with 400 and stores nothing', async () => {
    const token = newGroupToken();
    const bad = [
      null,
      `${token}=`,
      token.slice(1),
      `${token.slice(0, 21)}B`,
      `${token.slice(0, 21)}+`,
      `${token}A`,
      newId(),
    ];
    for (const value of bad) {
      const res = await post(createBody().body, value);
      expect(res.status).toBe(400);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ error: { code: 'invalid_token' } });
      if (value !== null) expect(text).not.toContain(value);
    }
    const basic = await app.request('/v1/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${token}` },
      body: JSON.stringify(createBody().body),
    });
    expect(basic.status).toBe(400);
    expect(await t.db.select().from(groups)).toHaveLength(0);
  });

  it('returns the same 201 for a retry with the same ID, token, and events', async () => {
    const first = createBody(['Ben']);
    const token = newGroupToken();
    const a = await post(first.body, token);
    expect(a.status).toBe(201);
    const original = await a.json();
    // Another device joins before the retry arrives: the replay still matches the first answer.
    const ben = await app.request(`/v1/groups/${first.groupId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        events: [{ ...first.body.events[1], id: newId(), entity_id: newId() }],
      }),
    });
    expect(ben.status).toBe(200);
    for (let i = 0; i < 2; i += 1) {
      const retry = await post(first.body, token);
      expect(retry.status).toBe(201);
      expect(await retry.json()).toEqual(original);
    }
    expect(await t.db.select().from(events).where(eq(events.groupId, first.groupId))).toHaveLength(
      4,
    );
    expect(await t.db.select().from(devices)).toHaveLength(1);
  });

  it('returns one uniform 409 for the same group ID with another token or other events', async () => {
    const first = createBody();
    const token = newGroupToken();
    expect((await post(first.body, token)).status).toBe(201);
    const otherEvents = createBody();
    otherEvents.body.events = otherEvents.body.events.map((e) => ({
      ...e,
      group_id: first.groupId,
      ...(e.type === 'group.created' ? { entity_id: first.groupId } : {}),
    }));
    const changed = structuredClone(first.body);
    (changed.events[0]!.payload as { name: string }).name = 'Flat 9';
    const more = structuredClone(first.body);
    more.events.push({ ...more.events[1]!, id: newId(), entity_id: newId() });
    const attempts = [
      await post(first.body, newGroupToken()),
      await post(otherEvents.body, token),
      await post(changed, token),
      await post(more, token),
    ];
    const bodies = [];
    for (const res of attempts) {
      expect(res.status).toBe(409);
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0]!)).toEqual({
      error: {
        code: 'group_exists',
        message: 'This group could not be created. Make a new link and try again.',
      },
    });
    expect(bodies[0]).not.toContain(token);
  });

  it('returns 409 when the token already opens another group', async () => {
    const token = newGroupToken();
    expect((await post(createBody().body, token)).status).toBe(201);
    const res = await post(createBody().body, token);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: 'group_exists' } });
  });

  it('returns 422 for a reused event ID or an invalid initial event and rolls back', async () => {
    const first = createBody();
    expect((await post(first.body)).status).toBe(201);
    const reuse = createBody();
    reuse.body.events[1]!.id = first.body.events[1]!.id;
    const res = await post(reuse.body);
    expect(res.status).toBe(422);
    const body = PushRejectedResponse.parse(await res.json());
    expect(body.error.code).toBe('events_rejected');
    expect(body.results.map((r) => r.status)).toEqual(['aborted', 'id_reuse']);
    expect(await t.db.select().from(groups).where(eq(groups.id, reuse.groupId))).toHaveLength(0);

    const overlap = createBody();
    (overlap.body.events[1]!.payload as { periods: unknown[] }).periods = [
      { join_date: '2026-01-01', leave_date: null },
      { join_date: '2026-02-01', leave_date: null },
    ];
    const bad = await post(overlap.body);
    expect(bad.status).toBe(422);
    const badBody = PushRejectedResponse.parse(await bad.json());
    expect(badBody.results[1]).toMatchObject({ status: 'invalid', code: 'INVARIANT_VIOLATION' });
    expect(await t.db.select().from(groups).where(eq(groups.id, overlap.groupId))).toHaveLength(0);
  });
});

describe('GET /v1/groups/:id and group auth', () => {
  it('returns metadata for the right token', async () => {
    const { group_id, token } = await create();
    const res = await get(`/v1/groups/${group_id}`, { authorization: `Bearer ${token}` });
    expect(res.status).toBe(200);
    expect(GroupResponse.parse(await res.json())).toEqual({
      id: group_id,
      name: 'Flat 3',
      base_currency: 'EUR',
      time_zone: 'Europe/Berlin',
      head_seq: 2,
      pin_set: false,
      deletion_planned_on: null,
      demo: null,
      member_links: [],
      acting_member_id: null,
      admins: [],
    });
  });

  it('gives one uniform 401 for every failure', async () => {
    const a = await create();
    const b = await create();
    const wrong = `${a.token.slice(0, 10)}${a.token[10] === 'A' ? 'B' : 'A'}${a.token.slice(11)}`;
    const path = `/v1/groups/${a.group_id}`;
    const failures: Response[] = [
      await get(path),
      await get(path, { authorization: `Bearer ${wrong}` }),
      await get(path, { authorization: `Bearer ${newId()}` }),
      await get(path, { authorization: `Basic ${a.token}` }),
      await get(path, { authorization: a.token }),
      await get(`${path}?t=${a.token}`),
      await get(`${path}?token=${a.token}`),
      await get(`/v1/groups/${a.token}`),
      // A valid token for group B cannot read group A, nor a group that does not exist.
      await get(path, { authorization: `Bearer ${b.token}` }),
      await get(`/v1/groups/${newId()}`, { authorization: `Bearer ${b.token}` }),
      await get('/v1/groups/not-a-uuid', { authorization: `Bearer ${b.token}` }),
    ];
    for (const res of failures) {
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe('Bearer');
      const text = await res.text();
      expect(JSON.parse(text)).toEqual(UNAUTHORIZED);
      expect(text).not.toContain(a.token);
      expect(text).not.toContain(b.token);
    }
  });

  it('puts no token in thrown errors or the 500 body', async () => {
    const { group_id, token } = await create();
    await t.client.close();
    const res = await get(`/v1/groups/${group_id}`, { authorization: `Bearer ${token}` });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(token);
    const created = await post(createBody().body);
    expect(created.status).toBe(500);
    expect(await created.json()).not.toHaveProperty('token');
    expect(unhandled.length).toBeGreaterThanOrEqual(2);
    for (const err of unhandled) {
      const parts: unknown[] = [err.message, err.stack];
      for (let c: unknown = err.cause; c instanceof Error; c = c.cause) {
        parts.push(c.message, c.stack);
      }
      expect(parts.join('\n')).not.toContain(token);
    }
  });
});
