import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { project } from '@balance/core';
import type { z } from 'zod/mini';
import {
  ClientEvent,
  MAX_PULL_LIMIT,
  MAX_PUSH_EVENTS,
  newId,
  PullResponse,
  PushRejectedResponse,
  PushResponse,
} from '@balance/schema';
import type { Hono } from 'hono';
import { createApp } from '../../src/app';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { newGroupToken } from '../../src/auth/token';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';
import { createStreamHub, streamSettings } from '../../src/sync/stream-hub';
import {
  CREATOR,
  expenseEvent,
  groupCreated,
  groupUpdated,
  memberAdded,
  openTestDb,
  type TestDb,
} from '../db/helpers';

const UNAUTHORIZED = {
  error: { code: 'unauthorized', message: 'Missing or invalid group token.' },
};

let t: TestDb;
let app: Hono;
let loader: GroupStateLoader;
/** Heads that pushes reported to the live update streams. */
let appended: [string, number][];

beforeEach(async () => {
  t = await openTestDb();
  loader = createFoldingStateLoader();
  appended = [];
  const hub = createStreamHub({
    db: t.db,
    settings: streamSettings(PERMISSIVE_TEST_LIMITS.stream),
  });
  app = createApp({
    config: { maxBodyBytes: 1_048_576, version: 'test' },
    db: t.db,
    limits: PERMISSIVE_TEST_LIMITS,
    stateLoader: loader,
    streamHub: {
      ...hub,
      appended: (groupId, seq) => {
        appended.push([groupId, seq]);
        hub.appended(groupId, seq);
      },
    },
  });
});

afterEach(async () => {
  await t.client.close();
});

interface TestGroup {
  id: string;
  token: string;
}

/** Creates a group through the API with the creator `CREATOR`. */
async function createGroup(): Promise<TestGroup> {
  const id = newId();
  const token = newGroupToken();
  const res = await app.request('/v1/groups', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ events: [groupCreated(id), memberAdded(id, 'Ana', CREATOR)] }),
  });
  expect(res.status).toBe(201);
  return { id, token };
}

async function push(g: TestGroup, events: unknown[], token = g.token): Promise<Response> {
  return app.request(`/v1/groups/${g.id}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ events }),
  });
}

async function pushOk(g: TestGroup, events: ClientEvent[]): Promise<z.infer<typeof PushResponse>> {
  const res = await push(g, events);
  expect(res.status).toBe(200);
  return PushResponse.parse(await res.json());
}

async function pull(g: TestGroup, query = ''): Promise<Response> {
  return app.request(`/v1/groups/${g.id}/events${query}`, {
    headers: { authorization: `Bearer ${g.token}` },
  });
}

async function pullOk(g: TestGroup, query = ''): Promise<PullResponse> {
  const res = await pull(g, query);
  expect(res.status).toBe(200);
  return PullResponse.parse(await res.json());
}

/** Pulls the whole log page by page, following `next` until `has_more` is false. */
async function pullAll(g: TestGroup, limit = MAX_PULL_LIMIT): Promise<PullResponse['events']> {
  const all: PullResponse['events'] = [];
  let after = 0;
  for (;;) {
    const page = await pullOk(g, `?after=${after}&limit=${limit}`);
    all.push(...page.events);
    after = page.next;
    if (!page.has_more) return all;
  }
}

/** State the server computed for the group, read through the injected loader. */
async function serverState(g: TestGroup, head: number) {
  return (await t.db.transaction((tx) => loader.load(tx, g.id, head))).state;
}

describe('POST /v1/groups/:id/events', () => {
  it('round trips: pushed events come back by pull in seq order', async () => {
    const g = await createGroup();
    const ben = newId();
    const batch = [
      memberAdded(g.id, 'Ben', ben),
      expenseEvent(g.id, 'expense.created', {
        payers: [[CREATOR, 3001]],
        shares: [
          [CREATOR, 1501],
          [ben, 1500],
        ],
      }),
    ];
    const body = await pushOk(g, batch);
    expect(body.head_seq).toBe(4);
    expect(body.results).toMatchObject([
      { id: batch[0]!.id, status: 'inserted', seq: 3, conflict: false, code: null, reason: null },
      { id: batch[1]!.id, status: 'inserted', seq: 4, conflict: false, code: null, reason: null },
    ]);
    const page = await pullOk(g, '?after=2');
    expect(page).toMatchObject({ next: 4, has_more: false, head_seq: 4 });
    expect(page.events.map((e) => e.id)).toEqual(batch.map((e) => e.id));
    expect(page.events[1]).toMatchObject({
      ...batch[1],
      seq: 4,
      entity_version: 1,
      conflict: false,
    });
  });

  it('is idempotent: a re-pushed batch returns duplicates and uses no new seq', async () => {
    const g = await createGroup();
    const batch = [memberAdded(g.id, 'Ben'), groupUpdated(g.id, 1, 'Flat 4')];
    const first = await pushOk(g, batch);
    const again = await pushOk(g, batch);
    expect(again.results.map((r) => [r.status, r.seq])).toEqual([
      ['duplicate', 3],
      ['duplicate', 4],
    ]);
    expect(again.head_seq).toBe(first.head_seq);
    expect((await pullOk(g)).events).toHaveLength(4);
    // Only the push that stored events told the live streams about a new head.
    expect(appended).toEqual([[g.id, 4]]);
  });

  it('stores only the new events of a partly stored batch', async () => {
    const g = await createGroup();
    const a = memberAdded(g.id, 'Ben');
    const b = memberAdded(g.id, 'Cy');
    await pushOk(g, [a]);
    const out = await pushOk(g, [a, b, groupUpdated(g.id, 1)]);
    expect(out.results.map((r) => [r.status, r.seq])).toEqual([
      ['duplicate', 3],
      ['inserted', 4],
      ['inserted', 5],
    ]);
    expect(out.head_seq).toBe(5);
    expect((await pullOk(g)).events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('stores a stale base_version with conflict true and keeps both versions (D07)', async () => {
    const g = await createGroup();
    const expense = newId();
    const create = expenseEvent(g.id, 'expense.created', {
      id: expense,
      payers: [[CREATOR, 100]],
      shares: [[CREATOR, 100]],
    });
    await pushOk(g, [create]);
    const fromA = expenseEvent(g.id, 'expense.updated', {
      id: expense,
      baseVersion: 1,
      title: 'From A',
      payers: [[CREATOR, 200]],
      shares: [[CREATOR, 200]],
    });
    const fromB = expenseEvent(g.id, 'expense.updated', {
      id: expense,
      baseVersion: 1,
      title: 'From B',
      payers: [[CREATOR, 300]],
      shares: [[CREATOR, 300]],
    });
    expect((await pushOk(g, [fromA])).results[0]).toMatchObject({ seq: 4, conflict: false });
    expect((await pushOk(g, [fromB])).results[0]).toMatchObject({ seq: 5, conflict: true });
    const log = (await pullOk(g, '?after=3')).events;
    expect(log.map((e) => [e.id, e.entity_version, e.conflict])).toEqual([
      [fromA.id, 2, false],
      [fromB.id, 3, true],
    ]);
    const state = project(await pullAll(g), g.id);
    expect(state.expenses[expense]?.data.title).toBe('From B');
    expect(state.conflicts.map((c) => c.eventId)).toEqual([fromB.id]);
  });

  it('stores nothing when one event of the batch is invalid', async () => {
    const g = await createGroup();
    const ben = newId();
    const batch = [
      memberAdded(g.id, 'Ben', ben),
      expenseEvent(g.id, 'expense.created', {
        payers: [[CREATOR, 3001]],
        shares: [
          [CREATOR, 1500],
          [ben, 1500],
        ],
      }),
    ];
    const res = await push(g, batch);
    expect(res.status).toBe(422);
    const body = PushRejectedResponse.parse(await res.json());
    expect(body.error.code).toBe('events_rejected');
    expect(body.head_seq).toBe(2);
    expect(body.results.map((r) => [r.status, r.code, r.seq])).toEqual([
      ['aborted', 'ABORTED', null],
      ['invalid', 'INVARIANT_VIOLATION', null],
    ]);
    expect((await pullOk(g)).head_seq).toBe(2);
    // The client drops the failing event and pushes the rest again.
    expect((await pushOk(g, [batch[0]!])).results[0]).toMatchObject({ status: 'inserted', seq: 3 });
  });

  it('rejects an event for another group, and unknown entities and authors', async () => {
    const g = await createGroup();
    const other = await createGroup();
    const cases: [ClientEvent, string][] = [
      [memberAdded(other.id, 'Ben'), 'WRONG_GROUP'],
      [
        expenseEvent(g.id, 'expense.updated', {
          baseVersion: 1,
          payers: [[CREATOR, 1]],
          shares: [[CREATOR, 1]],
        }),
        'UNKNOWN_ENTITY',
      ],
      [memberAdded(g.id, 'Zed', newId(), newId()), 'AUTHOR_NOT_MEMBER'],
      [groupCreated(g.id), 'ENTITY_EXISTS'],
    ];
    for (const [event, code] of cases) {
      const res = await push(g, [event]);
      expect(res.status).toBe(422);
      const body = PushRejectedResponse.parse(await res.json());
      expect(body.results[0]).toMatchObject({ status: 'invalid', code });
    }
    expect((await pullOk(g)).head_seq).toBe(2);
    expect((await pullOk(other)).head_seq).toBe(2);
  });

  it('rejects a malformed envelope with 400', async () => {
    const g = await createGroup();
    const tooMany = Array.from({ length: MAX_PUSH_EVENTS + 1 }, () => memberAdded(g.id, 'X'));
    // No usable event ID on the bad event: no per-event answer is possible, so a plain 400.
    const noId = { ...memberAdded(g.id, 'Ben'), id: 'nope' };
    for (const events of [[], tooMany, [noId], [{}], ['x']]) {
      const res = await push(g, events as ClientEvent[]);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: 'invalid_request' } });
    }
    const res = await app.request(`/v1/groups/${g.id}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
      body: '{nope',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_json' } });
  });

  it('answers per event when one event of a well-formed batch fails the schema', async () => {
    const g = await createGroup();
    const good = memberAdded(g.id, 'Ben');
    const withSeq = { ...memberAdded(g.id, 'Cy'), seq: 3 };
    const empty = { id: newId() };
    const res = await push(g, [good, withSeq, empty] as ClientEvent[]);
    expect(res.status).toBe(422);
    const body = PushRejectedResponse.parse(await res.json());
    expect(body.head_seq).toBe(2);
    expect(body.results.map((r) => [r.id, r.status])).toEqual([
      [good.id, 'aborted'],
      [withSeq.id, 'invalid'],
      [empty.id, 'invalid'],
    ]);
    expect(body.results[1]).toMatchObject({ code: 'INVARIANT_VIOLATION', seq: null });
    // The reason is a fixed text: it never echoes request data.
    expect(body.results[1]?.reason).toBe('Event does not match the event schema');
    expect((await pullOk(g)).head_seq).toBe(2);
    // The same batch without the bad events is stored: nothing was left half done.
    expect((await push(g, [good])).status).toBe(200);
  });

  it('accepts two concurrent pushes with gapless seq and one consistent state', async () => {
    const g = await createGroup();
    const a = Array.from({ length: 20 }, (_, i) => memberAdded(g.id, `A${i}`));
    const b = [
      ...Array.from({ length: 10 }, (_, i) => memberAdded(g.id, `B${i}`)),
      groupUpdated(g.id, 1, 'Renamed'),
    ];
    const [ra, rb] = await Promise.all([push(g, a), push(g, b)]);
    expect(ra.status).toBe(200);
    expect(rb.status).toBe(200);
    const seqs = [
      ...PushResponse.parse(await ra.json()).results,
      ...PushResponse.parse(await rb.json()).results,
    ].map((r) => r.seq);
    expect([...seqs].sort((x, y) => x! - y!)).toEqual(Array.from({ length: 31 }, (_, i) => i + 3));
    const log = await pullAll(g);
    expect(log.map((e) => e.seq)).toEqual(Array.from({ length: 33 }, (_, i) => i + 1));
    const state = project(log, g.id);
    expect(Object.keys(state.members)).toHaveLength(31);
    expect(state.group?.data.name).toBe('Renamed');
    expect(await serverState(g, 33)).toEqual(state);
  });

  it('folds pulled events with core project() into the state the server computed', async () => {
    const g = await createGroup();
    const ben = newId();
    const expense = newId();
    await pushOk(g, [memberAdded(g.id, 'Ben', ben)]);
    await pushOk(g, [
      expenseEvent(g.id, 'expense.created', {
        id: expense,
        payers: [[ben, 1000]],
        shares: [
          [CREATOR, 500],
          [ben, 500],
        ],
      }),
      groupUpdated(g.id, 1, 'Flat 4'),
    ]);
    await pushOk(g, [groupUpdated(g.id, 1, 'Flat 5')]);
    const log = await pullAll(g, 2);
    const head = (await pullOk(g)).head_seq;
    expect(head).toBe(6);
    // A fresh loader folds the stored log; the app's loader holds the state built at push time.
    const fresh = (await t.db.transaction((tx) => createFoldingStateLoader().load(tx, g.id, head)))
      .state;
    expect(project(log, g.id)).toEqual(fresh);
    expect(await serverState(g, head)).toEqual(fresh);
  });
});

describe('GET /v1/groups/:id/events', () => {
  it('pages across the limit with a stable cursor', async () => {
    const g = await createGroup();
    for (let i = 0; i < 3; i += 1) {
      await pushOk(
        g,
        Array.from({ length: MAX_PUSH_EVENTS }, (_, j) => memberAdded(g.id, `M${i}-${j}`)),
      );
    }
    const total = 2 + 3 * MAX_PUSH_EVENTS;
    const first = await pullOk(g);
    expect(first.events).toHaveLength(MAX_PULL_LIMIT);
    expect(first).toMatchObject({ next: MAX_PULL_LIMIT, has_more: true, head_seq: total });
    const second = await pullOk(g, `?after=${first.next}`);
    expect(second.events.map((e) => e.seq)).toEqual(
      Array.from({ length: total - MAX_PULL_LIMIT }, (_, i) => MAX_PULL_LIMIT + i + 1),
    );
    expect(second).toMatchObject({ next: total, has_more: false });
    const end = await pullOk(g, `?after=${second.next}`);
    expect(end).toEqual({ events: [], next: total, has_more: false, head_seq: total });
    const small = await pullAll(g, 7);
    expect(small.map((e) => e.seq)).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    expect(await pullOk(g, `?after=${total + 10}`)).toEqual({
      events: [],
      next: total + 10,
      has_more: false,
      head_seq: total,
    });
  });

  it('rejects an invalid query with 400', async () => {
    const g = await createGroup();
    for (const q of [
      `?limit=${MAX_PULL_LIMIT + 1}`,
      '?limit=0',
      '?after=-1',
      '?after=abc',
      '?after=1.5',
      '?cursor=3',
    ]) {
      const res = await pull(g, q);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: 'invalid_request' } });
    }
  });
});

describe('event route auth', () => {
  it('gives one uniform 401 for every failure on push and pull', async () => {
    const a = await createGroup();
    const b = await createGroup();
    const wrong = `${a.token.slice(0, 10)}${a.token[10] === 'A' ? 'B' : 'A'}${a.token.slice(11)}`;
    const path = `/v1/groups/${a.id}/events`;
    const body = JSON.stringify({ events: [memberAdded(a.id, 'Ben')] });
    const headerSets: Record<string, string>[] = [
      {},
      { authorization: `Bearer ${wrong}` },
      { authorization: `Basic ${a.token}` },
      { authorization: a.token },
      // A valid token for group B cannot read or write group A.
      { authorization: `Bearer ${b.token}` },
    ];
    const failures: Response[] = [];
    for (const headers of headerSets) {
      failures.push(await app.request(path, { headers }));
      failures.push(
        await app.request(path, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body,
        }),
      );
    }
    failures.push(await app.request(`${path}?t=${a.token}`));
    failures.push(
      await app.request(`/v1/groups/${newId()}/events`, {
        headers: { authorization: `Bearer ${b.token}` },
      }),
    );
    for (const res of failures) {
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe('Bearer');
      const text = await res.text();
      expect(JSON.parse(text)).toEqual(UNAUTHORIZED);
      expect(text).not.toContain(a.token);
    }
    expect((await pullOk(a)).head_seq).toBe(2);
  });
});
