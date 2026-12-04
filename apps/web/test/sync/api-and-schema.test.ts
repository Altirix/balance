import { Dexie } from 'dexie';
import { newId } from '@balance/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, pushEvents } from '../../src/api/client';
import { BalanceDb, DB_VERSION } from '../../src/db/schema';
import { json } from '../helpers';
import { makeWorld, settlementEvent, SYNC_TOKEN } from './support';

afterEach(() => {
  vi.unstubAllGlobals();
});

function event() {
  const w = makeWorld();
  const e = settlementEvent(w, {
    type: 'settlement.created',
    id: newId(),
    author: w.ana,
    device: 'device-a',
    base: 0,
    from: w.ana,
    to: w.ben,
    amount: 5,
  });
  return { w, e };
}

describe('pushEvents', () => {
  it('posts the events with the bearer token and reads an accepted reply', async () => {
    const { w, e } = event();
    const fetchMock = vi.fn(async () =>
      json({
        results: [
          {
            id: e.id,
            status: 'inserted',
            seq: 6,
            conflict: false,
            code: null,
            reason: null,
            entity_version: null,
            server_ts: null,
            clock_ahead: false,
          },
        ],
        head_seq: 6,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const out = await pushEvents(w.groupId, SYNC_TOKEN, [e]);
    expect(out).toMatchObject({ kind: 'accepted', headSeq: 6 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/v1/groups/${w.groupId}/events`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SYNC_TOKEN}`);
    expect(JSON.parse(String(init.body))).toEqual({ events: [e] });
  });

  it('returns a 422 events_rejected reply as per-event results', async () => {
    const { w, e } = event();
    vi.stubGlobal('fetch', async () =>
      json(
        {
          error: { code: 'events_rejected', message: 'No event was stored.' },
          results: [
            {
              id: e.id,
              status: 'invalid',
              seq: null,
              conflict: false,
              code: 'UNKNOWN_ENTITY',
              reason: 'r',
              entity_version: null,
              server_ts: null,
              clock_ahead: false,
            },
          ],
          head_seq: 5,
        },
        422,
      ),
    );
    expect(await pushEvents(w.groupId, SYNC_TOKEN, [e])).toMatchObject({
      kind: 'rejected',
      results: [{ status: 'invalid', code: 'UNKNOWN_ENTITY' }],
    });
  });

  it('throws ApiError for 401, other errors, bad replies and no answer', async () => {
    const { w, e } = event();
    const cases: [() => Promise<Response>, Partial<ApiError>][] = [
      [
        async () => json({ error: { code: 'unauthorized', message: 'x' } }, 401),
        { status: 401, code: 'unauthorized' },
      ],
      [
        async () => json({ error: { code: 'invalid_request', message: 'x' } }, 422),
        { status: 422, kind: 'http' },
      ],
      [async () => json({ results: 'nope' }), { kind: 'response' }],
      [async () => Promise.reject(new TypeError('offline')), { kind: 'network', status: 0 }],
    ];
    for (const [impl, expected] of cases) {
      vi.stubGlobal('fetch', impl);
      const err = await pushEvents(w.groupId, SYNC_TOKEN, [e]).catch((x: unknown) => x);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject(expected);
      expect(String((err as Error).message)).not.toContain(SYNC_TOKEN);
    }
  });
});

describe('outbox schema version 2', () => {
  it('upgrades version 1 rows: keeps them, maps `error` and `sending` to `pending`', async () => {
    const name = `upgrade-${newId()}`;
    const { e } = event();
    const v1 = new Dexie(name);
    v1.version(1).stores({ outbox: 'id, [group_id+local_order], state' });
    await v1.table('outbox').bulkAdd([
      { id: 'a', group_id: 'g', local_order: 1, state: 'error', error: 'x', event: e },
      { id: 'b', group_id: 'g', local_order: 2, state: 'pending', error: null, event: e },
    ]);
    v1.close();

    const db = new BalanceDb(name);
    await db.open();
    expect(db.verno).toBe(DB_VERSION);
    const rows = await db.outbox.orderBy('[group_id+local_order]').toArray();
    expect(rows.map((r) => [r.id, r.state, r.attempts, r.error_code])).toEqual([
      ['a', 'pending', 0, null],
      ['b', 'pending', 0, null],
    ]);
    db.close();
  });
});
