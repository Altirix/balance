import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { project } from '@balance/core';
import {
  BATCH_COMMIT_UNIT_BYTES,
  ClientEvent,
  MAX_IMPORT_BATCH_EVENTS,
  newId,
  type StoredEvent,
} from '@balance/schema';
import type { Hono } from 'hono';
import { hashGroupToken } from '../../src/auth/token';
import { appendEvents, commitWorkUnits, SERVER_CALLER } from '../../src/db/event-store';
import { fxRates } from '../../src/db/schema/fx-rates';
import { eventStorageBytes } from '../../src/security/quota';
import { RateQuoteDirectory } from '../../src/sync/rate-check';
import { RefusedCommits } from '../../src/sync/refused-commits';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';
import { CREATOR, DEVICE, openTestDb, type TestDb } from './helpers';
import { createGroup, limitsWith, makeApp, push, type Group } from '../security/helpers';

let t: TestDb;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
  app = makeApp(t, limitsWith({}, { maxOpenBatchesPerGroup: 1 }));
});

interface EventOptions {
  baseVersion?: number;
  batchId?: string | null;
  device?: string;
  author?: string;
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
    author_member_id: o.author ?? CREATOR,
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

async function expectPushOk(g: Group, events: ClientEvent[]): Promise<void> {
  const res = await push(app, g, events);
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
}

/** Pushes and expects a 422 with `code` on the event at `index`. */
async function expectPushRefused(g: Group, events: ClientEvent[], index: number, code: string) {
  const res = await push(app, g, events);
  expect(res.status).toBe(422);
  const body = (await res.json()) as PushBody;
  expect(body.error?.code).toBe('events_rejected');
  expect(body.results[index]).toMatchObject({ status: 'invalid', code });
}

/** The projection of the whole log, read through the pull route page by page. */
async function serverState(g: Group) {
  return serverStateOf(app, g);
}

/** `serverState` through another app. */
async function serverStateOf(app: Hono, g: Group) {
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
    await expectPushOk(g, batch.slice(0, 200));
    // Another member writes between the pushes.
    const between = newId();
    await expectPushOk(g, [memberEvent(g, between, { device: 'device-test-2' })]);
    await expectPushOk(g, batch.slice(200));
    const before = await serverState(g);
    expect(Object.keys(before.settlements)).toHaveLength(0);
    expect(before.members[imported]).toBeUndefined();
    expect(before.stagedBatches[batchId]).toHaveLength(300);

    await expectPushOk(g, [commitEvent(g, batchId, 300)]);
    const after = await serverState(g);
    expect(Object.keys(after.settlements)).toHaveLength(299);
    expect(after.members[imported]).toBeDefined();

    // The rollback of the whole batch still works.
    await expectPushOk(g, [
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
    await expectPushOk(g, [memberEvent(g, imported, { batchId })]);
    await expectPushRefused(g, [commitEvent(g, batchId, 2)], 0, 'BATCH_INVALID');
    await expectPushOk(g, [
      settlementEvent(g, imported, CREATOR, { batchId }),
      commitEvent(g, batchId, 2),
    ]);
  });

  it('refuses an event after the commit, from another device, and a reused batch ID', async () => {
    const g = await createGroup(app);
    const batchId = newId();
    const imported = newId();
    await expectPushOk(g, [memberEvent(g, imported, { batchId })]);
    await expectPushRefused(
      g,
      [settlementEvent(g, imported, CREATOR, { batchId, device: 'device-test-2' })],
      0,
      'BATCH_INVALID',
    );
    await expectPushOk(g, [commitEvent(g, batchId, 1)]);
    await expectPushRefused(
      g,
      [settlementEvent(g, imported, CREATOR, { batchId })],
      0,
      'BATCH_INVALID',
    );
    await expectPushRefused(g, [commitEvent(g, batchId, 1, { batchId: null })], 0, 'ENTITY_EXISTS');
  });

  it('refuses a second open batch with BATCH_OPEN_LIMIT until the first is closed', async () => {
    const g = await createGroup(app);
    const first = newId();
    const second = newId();
    await expectPushOk(g, [memberEvent(g, newId(), { batchId: first })]);
    await expectPushRefused(
      g,
      [memberEvent(g, newId(), { batchId: second })],
      0,
      'BATCH_OPEN_LIMIT',
    );
    // An abandoned import: the rollback closes the open batch and frees its place.
    await expectPushOk(g, [ev(g, first, 'batch.rolled_back', { target_batch_id: first })]);
    await expectPushOk(g, [memberEvent(g, newId(), { batchId: second })]);
    await expectPushRefused(g, [memberEvent(g, newId(), { batchId: first })], 0, 'BATCH_INVALID');
    const state = await serverState(g);
    expect(state.batches[first]).toMatchObject({ data: null, rolledBack: true });
  });
});

/** A loader that counts its loads, around the folding loader. */
function countingLoader(): GroupStateLoader & { loads: number } {
  const inner = createFoldingStateLoader();
  const loader = {
    loads: 0,
    load: (...args: Parameters<GroupStateLoader['load']>) => {
      loader.loads += 1;
      return inner.load(...args);
    },
    remember: (...args: Parameters<GroupStateLoader['remember']>) => inner.remember(...args),
  };
  return loader;
}

/** A member with 50 periods and four payment handles: one event of more than 4096 counted bytes. */
function wideMemberEvent(g: Group, id: string, o: EventOptions = {}) {
  const periods = Array.from({ length: 50 }, (_, i) => {
    const day = (n: number) => new Date(Date.UTC(2020, 0, 1) + n * 86_400_000).toISOString();
    return {
      join_date: day(i * 3).slice(0, 10),
      leave_date: i === 49 ? null : day(i * 3 + 1).slice(0, 10),
    };
  });
  const handle = (provider: string) => ({ provider, value: 'x'.repeat(200) });
  return ev(
    g,
    id,
    'member.added',
    {
      name: 'W'.repeat(100),
      periods,
      payment_handles: [handle('revolut'), handle('paypal'), handle('monzo'), handle('bank')],
    },
    o,
  );
}

describe('import commit work (M4 security review, T1)', () => {
  const NOW = 1_800_000_000_000;

  it('answers 429 with Retry-After and loads no state when the commit budget is short', async () => {
    const loader = countingLoader();
    const limited = makeApp(
      t,
      limitsWith(
        { batchCommitEventsPerGroup: { max: MAX_IMPORT_BATCH_EVENTS, windowSeconds: 3600 } },
        { maxOpenBatchesPerGroup: 1 },
      ),
      { now: () => NOW, stateLoader: loader },
    );
    const g = await createGroup(limited);
    const batchId = newId();
    expect((await push(limited, g, [memberEvent(g, newId(), { batchId })])).status).toBe(200);
    // A commit with the largest count takes the whole group budget, even though core refuses it.
    const big = await push(limited, g, [commitEvent(g, batchId, MAX_IMPORT_BATCH_EVENTS)]);
    expect(big.status).toBe(422);
    const loadsBefore = loader.loads;
    const res = await push(limited, g, [commitEvent(g, batchId, 1)]);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(loader.loads).toBe(loadsBefore);
    // Nothing applied: the batch is still open. Other pushes of the group still work.
    expect((await push(limited, g, [memberEvent(g, newId())])).status).toBe(200);
    const state = await serverStateOf(limited, g);
    expect(state.stagedBatches[batchId]).toHaveLength(1);
    expect(state.batches[batchId]).toBeUndefined();
  });

  it('charges the staged bytes of a wide batch before the commit applies', async () => {
    const limited = makeApp(
      t,
      limitsWith(
        { batchCommitEventsPerGroup: { max: MAX_IMPORT_BATCH_EVENTS, windowSeconds: 3600 } },
        { maxOpenBatchesPerGroup: 1 },
      ),
      { now: () => NOW },
    );
    const g = await createGroup(limited);
    const batchId = newId();
    const wide = Array.from({ length: 10 }, () => wideMemberEvent(g, newId(), { batchId }));
    const bytes = wide.reduce((sum, e) => sum + eventStorageBytes(e.payload), 0);
    const units = commitWorkUnits(10, bytes);
    expect(bytes / 10).toBeGreaterThan(BATCH_COMMIT_UNIT_BYTES);
    expect(units).toBeGreaterThan(10);
    expect((await push(limited, g, wide)).status).toBe(200);
    // Leave exactly the count of the commit in the budget, not its bytes.
    expect(
      (await push(limited, g, [commitEvent(g, newId(), MAX_IMPORT_BATCH_EVENTS - 10)])).status,
    ).toBe(422);
    const res = await push(limited, g, [commitEvent(g, batchId, 10)]);
    expect(res.status).toBe(429);
    const state = await serverStateOf(limited, g);
    expect(state.stagedBatches[batchId]).toHaveLength(10);
    expect(state.batches[batchId]).toBeUndefined();
  });

  it('gives the units of a repeated stored commit back', async () => {
    const limited = makeApp(
      t,
      limitsWith(
        { batchCommitEventsPerGroup: { max: MAX_IMPORT_BATCH_EVENTS, windowSeconds: 3600 } },
        { maxOpenBatchesPerGroup: 1 },
      ),
      { now: () => NOW },
    );
    const g = await createGroup(limited);
    const batchId = newId();
    const commit = commitEvent(g, batchId, 1);
    expect((await push(limited, g, [memberEvent(g, newId(), { batchId })])).status).toBe(200);
    expect((await push(limited, g, [commit])).status).toBe(200);
    // Lost answers: the same commit again and again. Each repeat gets its unit back.
    for (let i = 0; i < 3; i += 1) expect((await push(limited, g, [commit])).status).toBe(200);
    expect(
      (await push(limited, g, [commitEvent(g, newId(), MAX_IMPORT_BATCH_EVENTS - 1)])).status,
    ).toBe(422);
  });

  it('answers 413 batch_too_large for commits that no budget can ever pay in one push', async () => {
    const g = await createGroup(app);
    // One unit over the capacity of the smaller budget.
    const commits = [MAX_IMPORT_BATCH_EVENTS, MAX_IMPORT_BATCH_EVENTS, 1].map((count) =>
      commitEvent(g, newId(), count),
    );
    const limited = makeApp(
      t,
      limitsWith({
        batchCommitEventsPerGroup: { max: 2 * MAX_IMPORT_BATCH_EVENTS, windowSeconds: 3600 },
      }),
    );
    const res = await push(limited, g, commits);
    expect(res.status).toBe(413);
    expect(((await res.json()) as PushBody).error?.code).toBe('batch_too_large');
    // Exactly the capacity still fits: core then refuses the commits of batches it never saw.
    expect((await push(limited, g, commits.slice(0, 2))).status).toBe(422);
  });

  it('answers a repeat of a refused commit at the same head from memory, without the work', async () => {
    const g = await createGroup(app);
    const batchId = newId();
    // Staging takes a settlement that names a member nobody added; the commit fails on it.
    await expectPushOk(g, [settlementEvent(g, newId(), CREATOR, { batchId })]);
    const memo = new RefusedCommits();
    const loader = createFoldingStateLoader();
    const credentials = { tokenHash: hashGroupToken(g.token), grantHash: null };
    const caller = { kind: 'client' as const, credentials };
    const first = await appendEvents(t.db, g.id, [commitEvent(g, batchId, 1)], {
      loader,
      caller,
      refusedCommits: memo,
    });
    expect(first.accepted).toBe(false);
    expect(first.results[0]).toMatchObject({ status: 'invalid', code: 'UNKNOWN_REFERENCE' });
    expect(memo.size()).toBe(1);
    // Mark the memory, so a second answer shows where it came from. No apply runs for it, also
    // with another event before the commit, and a cheap check failure is not remembered.
    memo.remember(g.id, batchId, first.headSeq, {
      code: 'UNKNOWN_REFERENCE',
      reason: 'from memory',
    });
    const again = await appendEvents(
      t.db,
      g.id,
      [memberEvent(g, newId()), commitEvent(g, batchId, 1)],
      { loader, caller, refusedCommits: memo },
    );
    expect(again.results[1]).toMatchObject({ code: 'UNKNOWN_REFERENCE', reason: 'from memory' });
    // A new head (a stored event) makes the memory stale: the commit runs in full again.
    await expectPushOk(g, [memberEvent(g, newId())]);
    const later = await appendEvents(t.db, g.id, [commitEvent(g, batchId, 1)], {
      loader,
      caller,
      refusedCommits: memo,
    });
    expect(later.results[0]?.code).toBe('UNKNOWN_REFERENCE');
    expect(later.results[0]?.reason).not.toBe('from memory');
    // A count that does not match is a cheap check: it is never remembered.
    const fresh = new RefusedCommits();
    await appendEvents(t.db, g.id, [commitEvent(g, batchId, 5)], {
      loader,
      caller,
      refusedCommits: fresh,
    });
    expect(fresh.size()).toBe(0);
  });

  it('keeps at most the set number of refused commits', () => {
    const memo = new RefusedCommits(2);
    for (const b of ['a', 'b', 'c']) memo.remember('g', b, 1, { code: 'BATCH_INVALID', reason: b });
    expect(memo.size()).toBe(2);
    expect(memo.get('g', 'a', 1)).toBeNull();
    expect(memo.get('g', 'c', 1)?.reason).toBe('c');
    expect(memo.get('g', 'c', 2)).toBeNull();
    expect(memo.size()).toBe(1);
  });

  it('refuses a batch event that would take its batch over maxBatchBytes', async () => {
    const small = makeApp(t, limitsWith({}, { maxOpenBatchesPerGroup: 1, maxBatchBytes: 2_000 }));
    const g = await createGroup(small);
    const batchId = newId();
    const imported = newId();
    expect((await push(small, g, [memberEvent(g, imported, { batchId })])).status).toBe(200);
    const res = await push(small, g, [
      settlementEvent(g, imported, CREATOR, { batchId }),
      settlementEvent(g, imported, CREATOR, { batchId }),
      settlementEvent(g, imported, CREATOR, { batchId }),
    ]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as PushBody;
    expect(body.results.map((r) => r.code)).toContain('BATCH_SIZE_LIMIT');
    expect(body.results[0]?.status).toBe('aborted');
  });
});

describe('open import batches (M4 security review, T3)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not count an open batch older than openBatchMaxAgeDays toward the cap', async () => {
    const g = await createGroup(app);
    const old = newId();
    await expectPushOk(g, [memberEvent(g, newId(), { batchId: old })]);
    await expectPushRefused(
      g,
      [memberEvent(g, newId(), { batchId: newId() })],
      0,
      'BATCH_OPEN_LIMIT',
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 8 * 86_400_000);
    const next = newId();
    await expectPushOk(g, [memberEvent(g, newId(), { batchId: next })]);
    // The new batch is fresh, so it counts: a third one is refused.
    await expectPushRefused(
      g,
      [memberEvent(g, newId(), { batchId: newId() })],
      0,
      'BATCH_OPEN_LIMIT',
    );
    // The old batch can still commit.
    await expectPushOk(g, [commitEvent(g, old, 1)]);
  });

  it('lets any member on another device close an open batch', async () => {
    const g = await createGroup(app);
    const ben = newId();
    await expectPushOk(g, [memberEvent(g, ben, { author: ben, device: 'device-test-2' })]);
    const batchId = newId();
    await expectPushOk(g, [memberEvent(g, newId(), { batchId })]);
    await expectPushOk(g, [
      ev(
        g,
        batchId,
        'batch.rolled_back',
        { target_batch_id: batchId },
        {
          author: ben,
          device: 'device-test-2',
        },
      ),
    ]);
    const state = await serverState(g);
    expect(state.batches[batchId]).toMatchObject({ data: null, rolledBack: true });
    await expectPushOk(g, [memberEvent(g, newId(), { batchId: newId() })]);
  });
});

describe('provider rate check (M3 security review, S3)', () => {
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
    fields: {
      rate: string;
      rate_source: string;
      rate_date?: string;
      expense_date?: string;
      currency?: string;
    },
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
    await expectPushOk(g, [
      usdExpense(g, id, 'expense.created', { rate: '1', rate_source: 'provisional' }),
    ]);
    await expectPushOk(g, [confirmation(g, id, '0.50', 1, '2026-01-09')]);
    const state = await serverState(g);
    expect(state.expenses[id]?.data).toMatchObject({ rate: '0.50', rate_source: 'provider' });
  });

  it('refuses a made-up confirmed rate with RATE_MISMATCH and stores nothing of the push', async () => {
    const g = await createGroup(app);
    const id = newId();
    await expectPushOk(g, [
      usdExpense(g, id, 'expense.created', { rate: '1', rate_source: 'provisional' }),
    ]);
    await expectPushRefused(g, [confirmation(g, id, '0.01', 1, '2026-01-09')], 0, 'RATE_MISMATCH');
    // The right rate with another published day is refused too.
    await expectPushRefused(g, [confirmation(g, id, '0.5', 1, SATURDAY)], 0, 'RATE_MISMATCH');
    expect((await serverState(g)).expenses[id]?.data.rate_source).toBe('provisional');
  });

  it('refuses a confirmation for a date the server has no final rate for', async () => {
    const g = await createGroup(app);
    const id = newId();
    await expectPushOk(g, [
      usdExpense(g, id, 'expense.created', {
        rate: '1',
        rate_source: 'provisional',
        expense_date: '2026-01-13',
      }),
    ]);
    await expectPushRefused(g, [confirmation(g, id, '0.25', 1)], 0, 'RATE_UNAVAILABLE');
  });

  it('does not check a stale confirmation, which changes nothing', async () => {
    const g = await createGroup(app);
    const id = newId();
    await expectPushOk(g, [
      usdExpense(g, id, 'expense.created', { rate: '1', rate_source: 'provisional' }),
    ]);
    await expectPushOk(g, [confirmation(g, id, '0.01', 0, '2026-01-09')]);
    expect((await serverState(g)).expenses[id]?.data.rate_source).toBe('provisional');
  });

  it('checks a new expense or an edit that claims a provider rate, not one that keeps it', async () => {
    const g = await createGroup(app);
    const id = newId();
    const good = { rate: '0.5', rate_source: 'provider', rate_date: '2026-01-09' };
    await expectPushRefused(
      g,
      [usdExpense(g, newId(), 'expense.created', { ...good, rate: '0.4' })],
      0,
      'RATE_MISMATCH',
    );
    await expectPushOk(g, [usdExpense(g, id, 'expense.created', good)]);
    await expectPushOk(g, [usdExpense(g, id, 'expense.updated', good, 1)]);
    await expectPushRefused(
      g,
      [usdExpense(g, id, 'expense.updated', { ...good, rate: '0.4' }, 2)],
      0,
      'RATE_MISMATCH',
    );
    // A provisional or a manual rate is never checked.
    await expectPushOk(g, [
      usdExpense(g, id, 'expense.updated', { rate: '0.4', rate_source: 'manual' }, 2),
    ]);
  });

  it('reads no rate claim once the push has failed (M4 review, T5)', async () => {
    const g = await createGroup(app);
    const res = await push(app, g, [
      commitEvent(g, newId(), 1),
      usdExpense(g, newId(), 'expense.created', { rate: '0.4', rate_source: 'provider' }),
    ]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as PushBody;
    expect(body.results[0]).toMatchObject({ status: 'invalid', code: 'BATCH_INVALID' });
    // Not checked against the table: it would be RATE_MISMATCH. The device sends it again.
    expect(body.results[1]).toMatchObject({ status: 'aborted', code: 'ABORTED' });
  });

  it('answers 413 batch_too_large for a push with more rate lookups than the cap (T5)', async () => {
    const capped = makeApp(t, limitsWith({}, {}, { maxRateLookupsPerPush: 1 }));
    const g = await createGroup(capped);
    const claim = (date: string) =>
      usdExpense(g, newId(), 'expense.created', {
        rate: '0.5',
        rate_source: 'provider',
        rate_date: '2026-01-09',
        expense_date: date,
      });
    // Two claims of one date and pair are one lookup.
    expect((await push(capped, g, [claim(SATURDAY), claim(SATURDAY)])).status).toBe(200);
    const res = await push(capped, g, [claim(SATURDAY), claim('2026-01-11')]);
    expect(res.status).toBe(413);
    expect(((await res.json()) as PushBody).error?.code).toBe('batch_too_large');
  });

  it('refuses at once a currency the rate table never had, with no window read (T5)', async () => {
    const capped = makeApp(t, limitsWith({}, {}, { maxRateLookupsPerPush: 1 }));
    const g = await createGroup(capped);
    const gbp = (date: string) =>
      usdExpense(g, newId(), 'expense.created', {
        rate: '0.5',
        rate_source: 'provider',
        currency: 'GBP',
        expense_date: date,
      });
    // Two dates would be two lookups over the cap; a currency never seen needs none.
    const res = await push(capped, g, [gbp(SATURDAY), gbp('2026-01-11')]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as PushBody;
    expect(body.results[0]).toMatchObject({ status: 'invalid', code: 'RATE_UNAVAILABLE' });
  });

  it('keeps the list of known currencies for a while, then reads it again (T5)', async () => {
    let now = 0;
    const quotes = new RateQuoteDirectory(() => now);
    expect(await quotes.has(t.db, 'EUR')).toBe(true);
    expect(await quotes.has(t.db, 'USD')).toBe(true);
    expect(await quotes.has(t.db, 'GBP')).toBe(false);
    await t.db.insert(fxRates).values({
      date: '2026-01-12',
      base: 'EUR',
      quote: 'GBP',
      rate: '0.8',
      source: 'frankfurter',
      fetchedAt: new Date('2026-01-13T00:00:00Z'),
    });
    expect(await quotes.has(t.db, 'GBP')).toBe(false);
    now += 601_000;
    expect(await quotes.has(t.db, 'GBP')).toBe(true);
  });

  it('looks for the day that makes a rate final only 14 days ahead (T5)', async () => {
    const row = (date: string, rate: string) => ({
      date,
      base: 'EUR',
      quote: 'USD',
      rate,
      source: 'frankfurter',
      fetchedAt: new Date('2026-03-13T00:00:00Z'),
    });
    // Friday 6 February, then nothing until 2 March: Saturday 7 February has no final rate yet.
    await t.db.insert(fxRates).values([row('2026-02-06', '2'), row('2026-03-02', '4')]);
    const g = await createGroup(app);
    await expectPushRefused(
      g,
      [
        usdExpense(g, newId(), 'expense.created', {
          rate: '0.5',
          rate_source: 'provider',
          rate_date: '2026-02-06',
          expense_date: '2026-02-07',
        }),
      ],
      0,
      'RATE_UNAVAILABLE',
    );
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
