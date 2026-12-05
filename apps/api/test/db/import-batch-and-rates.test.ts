import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { project } from '@balance/core';
import { ClientEvent, newId, type StoredEvent } from '@balance/schema';
import type { Hono } from 'hono';
import { appendEvents, SERVER_CALLER } from '../../src/db/event-store';
import { fxRates } from '../../src/db/schema/fx-rates';
import { createFoldingStateLoader } from '../../src/sync/state-loader';
import { CREATOR, DEVICE, openTestDb, type TestDb } from './helpers';
import { createGroup, limitsWith, makeApp, push, type Group } from '../security/helpers';

let t: TestDb;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
  app = makeApp(t, limitsWith({}, { maxOpenBatchesPerGroup: 1 }));
});

afterEach(async () => {
  if (!t.client.closed) await t.client.close();
});

interface EventOptions {
  baseVersion?: number;
  batchId?: string | null;
  device?: string;
}

function ev(
  g: Group,
  entityId: string,
  type: string,
  payload: object,
  o: EventOptions = {},
): ClientEvent {
  const entityType = type === 'import.committed' ? 'batch' : type.split('.')[0];
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: entityId,
    base_version: o.baseVersion ?? 0,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: o.device ?? DEVICE,
    batch_id: o.batchId ?? null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type,
    entity_type: entityType,
    payload,
  });
}

function memberEvent(g: Group, id: string, o: EventOptions = {}) {
  return ev(
    g,
    id,
    'member.added',
    {
      name: 'Imported',
      periods: [{ join_date: '2026-01-01', leave_date: null }],
      payment_handles: [],
    },
    o,
  );
}

function settlementEvent(g: Group, from: string, to: string, o: EventOptions = {}) {
  return ev(
    g,
    newId(),
    'settlement.created',
    {
      from_member_id: from,
      to_member_id: to,
      amount: 100,
      currency: 'EUR',
      rate: '1',
      base_amount: 100,
      settled_date: '2026-01-20',
      method: 'manual',
      note: null,
    },
    o,
  );
}

function commitEvent(g: Group, batchId: string, count: number, o: EventOptions = {}) {
  return ev(
    g,
    batchId,
    'import.committed',
    { source: 'splitwise', file_sha256: 'a'.repeat(64), event_count: count },
    { batchId, ...o },
  );
}

interface PushBody {
  error?: { code: string };
  results: { id: string; status: string; code: string | null }[];
}

async function pushOk(g: Group, events: ClientEvent[]): Promise<void> {
  const res = await push(app, g, events);
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
}

/** Pushes and expects a 422 with `code` on the event at `index`. */
async function pushRefused(g: Group, events: ClientEvent[], index: number, code: string) {
  const res = await push(app, g, events);
  expect(res.status).toBe(422);
  const body = (await res.json()) as PushBody;
  expect(body.error?.code).toBe('events_rejected');
  expect(body.results[index]).toMatchObject({ status: 'invalid', code });
}

/** The projection of the whole log, read through the pull route page by page. */
async function serverState(g: Group) {
  const all: StoredEvent[] = [];
  let after = 0;
  for (;;) {
    const res = await app.request(`/v1/groups/${g.id}/events?after=${after}&limit=500`, {
      headers: { authorization: `Bearer ${g.token}` },
    });
    const body = (await res.json()) as { events: StoredEvent[]; next: number; has_more: boolean };
    all.push(...body.events);
    after = body.next;
    if (!body.has_more) break;
  }
  return project(all);
}

describe('import batch over several pushes', () => {
  it('stores a batch of 300 events in two pushes and shows it only after the commit', async () => {
    const g = await createGroup(app);
    const batchId = newId();
    const imported = newId();
    const batch = [
      memberEvent(g, imported, { batchId }),
      ...Array.from({ length: 299 }, () => settlementEvent(g, imported, CREATOR, { batchId })),
    ];
    await pushOk(g, batch.slice(0, 200));
    // Another member writes between the pushes.
    const between = newId();
    await pushOk(g, [memberEvent(g, between, { device: 'device-test-2' })]);
    await pushOk(g, batch.slice(200));
    const before = await serverState(g);
    expect(Object.keys(before.settlements)).toHaveLength(0);
    expect(before.members[imported]).toBeUndefined();
    expect(before.stagedBatches[batchId]).toHaveLength(300);

    await pushOk(g, [commitEvent(g, batchId, 300)]);
    const after = await serverState(g);
    expect(Object.keys(after.settlements)).toHaveLength(299);
    expect(after.members[imported]).toBeDefined();

    // The rollback of the whole batch still works.
    await pushOk(g, [
      ev(g, batchId, 'batch.rolled_back', { target_batch_id: batchId }, { baseVersion: 1 }),
    ]);
    const rolled = await serverState(g);
    expect(Object.values(rolled.settlements).every((s) => s.deleted)).toBe(true);
    expect(rolled.members[imported]?.archived).toBe(true);
  });

  it('refuses a commit whose count differs from the stored batch events', async () => {
    const g = await createGroup(app);
    const batchId = newId();
    const imported = newId();
    await pushOk(g, [memberEvent(g, imported, { batchId })]);
    await pushRefused(g, [commitEvent(g, batchId, 2)], 0, 'BATCH_INVALID');
    await pushOk(g, [
      settlementEvent(g, imported, CREATOR, { batchId }),
      commitEvent(g, batchId, 2),
    ]);
  });

  it('refuses an event after the commit, from another device, and a reused batch ID', async () => {
    const g = await createGroup(app);
    const batchId = newId();
    const imported = newId();
    await pushOk(g, [memberEvent(g, imported, { batchId })]);
    await pushRefused(
      g,
      [settlementEvent(g, imported, CREATOR, { batchId, device: 'device-test-2' })],
      0,
      'BATCH_INVALID',
    );
    await pushOk(g, [commitEvent(g, batchId, 1)]);
    await pushRefused(g, [settlementEvent(g, imported, CREATOR, { batchId })], 0, 'BATCH_INVALID');
    await pushRefused(g, [commitEvent(g, batchId, 1, { batchId: null })], 0, 'ENTITY_EXISTS');
  });

  it('refuses a second open batch with BATCH_OPEN_LIMIT until the first is closed', async () => {
    const g = await createGroup(app);
    const first = newId();
    const second = newId();
    await pushOk(g, [memberEvent(g, newId(), { batchId: first })]);
    await pushRefused(g, [memberEvent(g, newId(), { batchId: second })], 0, 'BATCH_OPEN_LIMIT');
    // An abandoned import: the rollback closes the open batch and frees its place.
    await pushOk(g, [ev(g, first, 'batch.rolled_back', { target_batch_id: first })]);
    await pushOk(g, [memberEvent(g, newId(), { batchId: second })]);
    await pushRefused(g, [memberEvent(g, newId(), { batchId: first })], 0, 'BATCH_INVALID');
    const state = await serverState(g);
    expect(state.batches[first]).toMatchObject({ data: null, rolledBack: true });
  });
});

describe('provider rate check (security review M3-14, S3)', () => {
  const SATURDAY = '2026-01-10';

  beforeEach(async () => {
    const row = (date: string, rate: string) => ({
      date,
      base: 'EUR',
      quote: 'USD',
      rate,
      source: 'frankfurter',
      fetchedAt: new Date('2026-01-13T00:00:00Z'),
    });
    // 1 EUR = 2 USD on Friday, so 1 USD = 0.5 EUR. Monday makes Saturday's lock final.
    await t.db.insert(fxRates).values([row('2026-01-09', '2'), row('2026-01-12', '4')]);
  });

  function usdExpense(
    g: Group,
    id: string,
    type: 'expense.created' | 'expense.updated',
    fields: { rate: string; rate_source: string; rate_date?: string; expense_date?: string },
    baseVersion = 0,
  ) {
    const rate = Number(fields.rate);
    return ev(
      g,
      id,
      type,
      {
        title: 'Taxi',
        expense_date: SATURDAY,
        category_id: newId(),
        amount: 200,
        currency: 'USD',
        base_amount: 200 * rate,
        payers: [{ member_id: CREATOR, amount: 200, base_amount: 200 * rate }],
        split: { method: 'equal', inputs: { participants: [{ member_id: CREATOR }] } },
        shares: [{ member_id: CREATOR, amount: 200, base_amount: 200 * rate }],
        items: [],
        preset_id: null,
        recurring_bill_id: null,
        occurrence_date: null,
        note: null,
        ...fields,
      },
      { baseVersion },
    );
  }

  function confirmation(
    g: Group,
    id: string,
    rate: string,
    baseVersion: number,
    rateDate?: string,
  ) {
    const base = Math.round(200 * Number(rate));
    return ev(
      g,
      id,
      'expense.rate_confirmed',
      {
        rate,
        ...(rateDate === undefined ? {} : { rate_date: rateDate }),
        base_amount: base,
        payers: [{ member_id: CREATOR, base_amount: base }],
        shares: [{ member_id: CREATOR, base_amount: base }],
      },
      { baseVersion },
    );
  }

  it('takes a confirmation with the server rate, in any decimal form', async () => {
    const g = await createGroup(app);
    const id = newId();
    await pushOk(g, [
      usdExpense(g, id, 'expense.created', { rate: '1', rate_source: 'provisional' }),
    ]);
    await pushOk(g, [confirmation(g, id, '0.50', 1, '2026-01-09')]);
    const state = await serverState(g);
    expect(state.expenses[id]?.data).toMatchObject({ rate: '0.50', rate_source: 'provider' });
  });

  it('refuses a made-up confirmed rate with RATE_MISMATCH and stores nothing of the push', async () => {
    const g = await createGroup(app);
    const id = newId();
    await pushOk(g, [
      usdExpense(g, id, 'expense.created', { rate: '1', rate_source: 'provisional' }),
    ]);
    await pushRefused(g, [confirmation(g, id, '0.01', 1, '2026-01-09')], 0, 'RATE_MISMATCH');
    // The right rate with another published day is refused too.
    await pushRefused(g, [confirmation(g, id, '0.5', 1, SATURDAY)], 0, 'RATE_MISMATCH');
    expect((await serverState(g)).expenses[id]?.data.rate_source).toBe('provisional');
  });

  it('refuses a confirmation for a date the server has no final rate for', async () => {
    const g = await createGroup(app);
    const id = newId();
    await pushOk(g, [
      usdExpense(g, id, 'expense.created', {
        rate: '1',
        rate_source: 'provisional',
        expense_date: '2026-01-13',
      }),
    ]);
    await pushRefused(g, [confirmation(g, id, '0.25', 1)], 0, 'RATE_UNAVAILABLE');
  });

  it('does not check a stale confirmation, which changes nothing', async () => {
    const g = await createGroup(app);
    const id = newId();
    await pushOk(g, [
      usdExpense(g, id, 'expense.created', { rate: '1', rate_source: 'provisional' }),
    ]);
    await pushOk(g, [confirmation(g, id, '0.01', 0, '2026-01-09')]);
    expect((await serverState(g)).expenses[id]?.data.rate_source).toBe('provisional');
  });

  it('checks a new expense or an edit that claims a provider rate, not one that keeps it', async () => {
    const g = await createGroup(app);
    const id = newId();
    const good = { rate: '0.5', rate_source: 'provider', rate_date: '2026-01-09' };
    await pushRefused(
      g,
      [usdExpense(g, newId(), 'expense.created', { ...good, rate: '0.4' })],
      0,
      'RATE_MISMATCH',
    );
    await pushOk(g, [usdExpense(g, id, 'expense.created', good)]);
    await pushOk(g, [usdExpense(g, id, 'expense.updated', good, 1)]);
    await pushRefused(
      g,
      [usdExpense(g, id, 'expense.updated', { ...good, rate: '0.4' }, 2)],
      0,
      'RATE_MISMATCH',
    );
    // A provisional or a manual rate is never checked.
    await pushOk(g, [
      usdExpense(g, id, 'expense.updated', { rate: '0.4', rate_source: 'manual' }, 2),
    ]);
  });

  it('does not check worker posts (server caller)', async () => {
    const g = await createGroup(app);
    const out = await appendEvents(
      t.db,
      g.id,
      [usdExpense(g, newId(), 'expense.created', { rate: '0.4', rate_source: 'provider' })],
      { caller: SERVER_CALLER, loader: createFoldingStateLoader() },
    );
    expect(out.accepted).toBe(true);
  });
});
