import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, PushRejectedResponse, PushResponse, type ClientEvent } from '@balance/schema';
import { hashGroupToken, newGroupToken } from '../../src/auth/token';
import {
  appendEvents,
  createGroupWithEvents,
  EventsRejectedError,
  SERVER_CALLER,
} from '../../src/db/event-store';
import { groups } from '../../src/db/schema/index';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';
import { CREATOR, groupCreated, memberAdded, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, limitsWith, makeApp, oneMember, pull, push } from '../security/helpers';

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(async () => {
  await t.client.close();
});

/** A valid member event whose fields are changed after the schema check, as an old client could. */
function raw(groupId: string, change: Record<string, unknown>): ClientEvent {
  return { ...memberAdded(groupId, 'Ben'), ...change } as ClientEvent;
}

describe('push results carry what the client needs to confirm an event', () => {
  it('returns entity_version and server_ts for inserted and duplicate events', async () => {
    const app = makeApp(t, limitsWith());
    const g = await createGroup(app);
    const e = oneMember(g, 'M1');
    const first = PushResponse.parse(await (await push(app, g, [e])).json());
    const again = PushResponse.parse(await (await push(app, g, [e])).json());
    expect(first.results[0]).toMatchObject({ status: 'inserted', entity_version: 1 });
    expect(again.results[0]).toMatchObject({ status: 'duplicate', entity_version: 1 });
    expect(first.results[0]?.server_ts).not.toBeNull();
    expect(again.results[0]?.server_ts).toBe(first.results[0]?.server_ts);
    // The same event comes back from a pull with the same values.
    const page = (await (await pull(app, g)).json()) as {
      events: { id: string; server_ts: string; entity_version: number }[];
    };
    const stored = page.events.find((x) => x.id === e.id);
    expect(stored).toMatchObject({ server_ts: first.results[0]?.server_ts, entity_version: 1 });
  });

  it('has no version or time on a failed event', async () => {
    const app = makeApp(t, limitsWith());
    const g = await createGroup(app);
    const bad = raw(g.id, { author_member_id: newId() });
    const res = await push(app, g, [bad]);
    expect(res.status).toBe(422);
    const body = PushRejectedResponse.parse(await res.json());
    expect(body.results[0]).toMatchObject({
      status: 'invalid',
      entity_version: null,
      server_ts: null,
      clock_ahead: false,
    });
  });
});

describe('client clocks (F6)', () => {
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();

  it('stores a far-future time as sent and flags it; old and near times are not flagged', async () => {
    const app = makeApp(t, limitsWith());
    const g = await createGroup(app);
    const day = 86_400_000;
    const future = raw(g.id, { client_ts: at(2 * day) });
    const near = { ...oneMember(g, 'Near'), client_ts: at(60 * 60 * 1000) };
    const old = { ...oneMember(g, 'Old'), client_ts: '2020-01-01T00:00:00.000Z' };
    const res = await push(app, g, [future, near, old]);
    expect(res.status).toBe(200);
    const body = PushResponse.parse(await res.json());
    expect(body.results.map((r) => [r.status, r.clock_ahead])).toEqual([
      ['inserted', true],
      ['inserted', false],
      ['inserted', false],
    ]);
    // Stored as sent: the server does not change or refuse the client time.
    const page = (await (await pull(app, g)).json()) as {
      events: { id: string; client_ts: string; seq: number }[];
    };
    expect(page.events.find((e) => e.id === future.id)?.client_ts).toBe(future.client_ts);
    expect(page.events.find((e) => e.id === old.id)?.client_ts).toBe(old.client_ts);
    // Order is the server seq, not the client time: the 2020 event has the highest seq.
    expect(page.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    // A retry says the same.
    const again = PushResponse.parse(await (await push(app, g, [future])).json());
    expect(again.results[0]).toMatchObject({ status: 'duplicate', clock_ahead: true });
  });

  it('uses the limit from config', async () => {
    const app = makeApp(t, limitsWith({}, {}, { maxClientClockAheadSeconds: 10 }));
    const g = await createGroup(app);
    const e = { ...oneMember(g, 'Soon'), client_ts: at(60_000) };
    const body = PushResponse.parse(await (await push(app, g, [e])).json());
    expect(body.results[0]?.clock_ahead).toBe(true);
  });
});

describe('input the database cannot hold becomes a per-event result, never a 500 (F6)', () => {
  const cases: [string, (groupId: string) => ClientEvent][] = [
    [
      'a lone surrogate in text',
      (id) => {
        const e = memberAdded(id, 'Ben');
        return { ...e, payload: { ...e.payload, name: 'bad\ud800' } } as ClientEvent;
      },
    ],
    [
      'a NUL character in text',
      (id) => {
        const e = memberAdded(id, 'Ben');
        return { ...e, payload: { ...e.payload, name: 'bad\u0000' } } as ClientEvent;
      },
    ],
    ['year 0000 in client_ts', (id) => raw(id, { client_ts: '0000-01-01T00:00:00.000Z' })],
    ['a NUL in the device ID', (id) => raw(id, { device_id: 'dev\u0000ice' })],
  ];

  for (const [name, make] of cases) {
    it(`store level: ${name}`, async () => {
      const app = makeApp(t, limitsWith());
      const g = await createGroup(app);
      const good = oneMember(g, 'Good');
      const bad = make(g.id);
      const out = await appendEvents(t.db, g.id, [good, bad], {
        loader: createFoldingStateLoader(),
        caller: SERVER_CALLER,
      });
      expect(out.accepted).toBe(false);
      expect(out.results.map((r) => r.status)).toEqual(['aborted', 'invalid']);
      expect(out.results[1]).toMatchObject({ code: 'INVARIANT_VIOLATION', seq: null });
      expect(out.results[1]?.reason).toBe('Event holds a value that cannot be stored');
      // The outbox is not blocked: the same push without the bad event is stored.
      expect((await push(app, g, [good])).status).toBe(200);
    });

    it(`route level: ${name}`, async () => {
      const app = makeApp(t, limitsWith());
      const g = await createGroup(app);
      const good = oneMember(g, 'Good');
      const res = await push(app, g, [good, make(g.id)]);
      expect(res.status).toBe(422);
      const body = PushRejectedResponse.parse(await res.json());
      expect(body.results.map((r) => r.status)).toEqual(['aborted', 'invalid']);
      expect(body.results[1]?.code).toBe('INVARIANT_VIOLATION');
      expect((await push(app, g, [good])).status).toBe(200);
    });
  }

  it('a group create with such a value stores no group', async () => {
    const id = newId();
    const created = groupCreated(id);
    const bad = { ...created, payload: { ...created.payload, name: 'bad\ud800' } } as ClientEvent;
    // Store level, past any schema check: a rejection with a per-event result, no group row.
    const err = await createGroupWithEvents(
      t.db,
      {
        tokenHash: hashGroupToken(newGroupToken()),
        event: bad,
        followUp: [memberAdded(id, 'Ana', CREATOR)],
      },
      { loader: createFoldingStateLoader() },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EventsRejectedError);
    expect((err as EventsRejectedError).results.map((r) => r.status)).toEqual([
      'invalid',
      'aborted',
    ]);
    expect(await t.db.select().from(groups).where(eq(groups.id, id))).toHaveLength(0);
    // Route level: the request is refused with a 4xx and creates no group.
    const res = await makeApp(t, limitsWith()).request('/v1/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${newGroupToken()}` },
      body: JSON.stringify({ events: [bad, memberAdded(id, 'Ana', CREATOR)] }),
    });
    expect([400, 422]).toContain(res.status);
    expect(await t.db.select().from(groups).where(eq(groups.id, id))).toHaveLength(0);
  });
});

describe('backstop for a data exception at insert time', () => {
  it('names the event that the database refused and stores nothing', async () => {
    const app = makeApp(t, limitsWith());
    const g = await createGroup(app);
    const good = oneMember(g, 'Good');
    // Passes every check of this code, and is not a uuid for Postgres: SQLSTATE 22P02.
    const bad = raw(g.id, { batch_id: 'not-a-uuid' });
    const out = await appendEvents(t.db, g.id, [good, bad], {
      loader: createFoldingStateLoader(),
      caller: SERVER_CALLER,
    });
    expect(out.accepted).toBe(false);
    expect(out.results.map((r) => r.status)).toEqual(['aborted', 'invalid']);
    expect(out.results[1]).toMatchObject({ code: 'INVARIANT_VIOLATION' });
    expect(out.headSeq).toBe(2);
    expect((await push(app, g, [good])).status).toBe(200);
  });
});

describe('database data exceptions that get through are a 4xx, other errors a 500', () => {
  const failingLoader = (error: Error): GroupStateLoader => {
    const real = createFoldingStateLoader();
    return {
      load: () => Promise.reject(error),
      remember: real.remember,
    } as GroupStateLoader;
  };
  const dbError = (code: string) =>
    Object.assign(new Error('secret SQL and parameters'), { name: 'DatabaseError', code });

  it('maps SQLSTATE class 22 to 422 data_rejected with a fixed body', async () => {
    const app = makeApp(t, limitsWith(), { stateLoader: failingLoader(dbError('22021')) });
    const g = await createGroup(makeApp(t, limitsWith()));
    const res = await push(app, g, [oneMember(g, 'M1')]);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: { code: 'data_rejected', message: 'A value in the request cannot be stored.' },
    });
  });

  it('also finds the code on the cause of a wrapped error', async () => {
    const wrapped = Object.assign(new Error('Failed query: insert ...'), {
      cause: dbError('22P05'),
    });
    const app = makeApp(t, limitsWith(), { stateLoader: failingLoader(wrapped) });
    const g = await createGroup(makeApp(t, limitsWith()));
    expect((await push(app, g, [oneMember(g, 'M1')])).status).toBe(422);
  });

  it('keeps a real server fault a 500 and reports only a safe label', async () => {
    const seen: Error[] = [];
    const app = makeApp(t, limitsWith(), {
      stateLoader: failingLoader(dbError('XX000')),
      onUnhandledError: (e) => seen.push(e),
    });
    const g = await createGroup(makeApp(t, limitsWith()));
    const res = await push(app, g, [oneMember(g, 'M1')]);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
    expect(seen).toHaveLength(1);
  });
});

describe('id_reuse does not say where the ID is stored (F14)', () => {
  it('gives the same result for an ID of another group and for a changed event in this group', async () => {
    const app = makeApp(t, limitsWith());
    const a = await createGroup(app);
    const b = await createGroup(app);
    const inB = oneMember(b, 'Ben');
    expect((await push(app, b, [inB])).status).toBe(200);
    const inA = oneMember(a, 'Ana2');
    expect((await push(app, a, [inA])).status).toBe(200);
    // Same ID as an event of group B, sent by group A.
    const elsewhere = { ...oneMember(a, 'Cy'), id: inB.id };
    // Same ID as an event of group A, changed, sent by group A.
    const changed = { ...inA, payload: { ...inA.payload, name: 'Other' } } as ClientEvent;
    const r1 = await push(app, a, [elsewhere]);
    const r2 = await push(app, a, [changed]);
    expect(r1.status).toBe(422);
    expect(r2.status).toBe(422);
    const x = PushRejectedResponse.parse(await r1.json()).results[0];
    const y = PushRejectedResponse.parse(await r2.json()).results[0];
    expect({ ...x, id: '' }).toEqual({ ...y, id: '' });
    expect(x).toMatchObject({ status: 'id_reuse', code: 'ID_REUSE', seq: null });
  });
});
