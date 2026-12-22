import { everyExpense, computeBalances, inactiveMembersIn } from '@balance/core';
import { MAX_PUSH_EVENTS, newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../src/db/store';
import { loadActivity } from '../src/features/activity';
import { prepareBatchRollback, submitBatchRollback } from '../src/features/activity/rollback';
import {
  clearJob,
  continueImport,
  defaultSyncRound,
  discardImport,
  loadJob,
  NotReadyError,
  saveJob,
  startImport,
} from '../src/features/import';
import { loadOutbox, loadState } from '../src/group/local';
import { leaveGroupOnDevice } from '../src/group/security';
import { resetAll } from './helpers';
import { bigCsv, fixtureText, planOf, groupOnServer, type OnServer } from './import-support';
import { expenseEvent } from './sync/support';

const COMMIT = 'import.committed';

/** The fake server through a network that fails on demand. */
function network(w: OnServer) {
  const gate = {
    /** Fails every push whose body has this text. */
    failWhen: null as string | null,
    /** Fails every push after this many have succeeded. */
    failAfter: Infinity,
    pushes: 0,
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    // The room check reads the group first. The fake server has no such route: the app falls back.
    if (String(input).endsWith(`/v1/groups/${w.groupId}`))
      return new Response('{}', { status: 404 });
    if ((init?.method ?? 'GET') === 'POST') {
      const body = String(init?.body);
      const blocked =
        (gate.failWhen !== null && body.includes(gate.failWhen)) || gate.pushes >= gate.failAfter;
      if (blocked) throw new TypeError('offline');
      gate.pushes += 1;
    }
    return w.server.fetch(input, init);
  });
  return gate;
}

async function balancesOf(w: OnServer): Promise<ReadonlyMap<string, number>> {
  return computeBalances(everyExpense(w.server.state));
}

function change(
  after: ReadonlyMap<string, number>,
  before: ReadonlyMap<string, number>,
  id: string,
): number {
  return (after.get(id) ?? 0) - (before.get(id) ?? 0);
}

beforeEach(resetAll);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a small import', () => {
  it('sends the batch, then the commit event last, and gives the balances of the file', async () => {
    const w = await groupOnServer();
    network(w);
    const before = await balancesOf(w);
    const plan = await planOf(w, fixtureText('payments'), {
      mapping: { 2: { kind: 'existing', memberId: w.chloe } },
    });
    const progress: number[] = [];
    const result = await startImport(plan, (sent) => progress.push(sent));

    expect(result).toMatchObject({ outcome: 'done', sent: plan.events.length, refused: 0 });
    const tail = w.server.log.slice(-plan.events.length);
    expect(tail.map((e) => e.id)).toEqual(plan.events.map((e) => e.id));
    expect(tail.at(-1)?.type).toBe(COMMIT);
    const after = await balancesOf(w);
    // The total row of payments.csv: Ana +130.00, Ben +50.00, Cleo (Chloe) -180.00.
    expect(change(after, before, w.ana)).toBe(13000);
    expect(change(after, before, w.ben)).toBe(5000);
    expect(change(after, before, w.chloe)).toBe(-18000);
    expect(progress.at(-1)).toBe(plan.events.length);
    expect(Math.max(...progress)).toBe(plan.events.length);

    // The job is gone and the device shows the batch too, after the sync round pulled it.
    expect(await loadJob(w.groupId)).toBeNull();
    const state = await loadState(w.groupId);
    expect(state.batches[plan.batchId]?.rolledBack).toBe(false);
    expect(computeBalances(everyExpense(state)).get(w.chloe)).toBe(before.get(w.chloe)! - 18000);
  });

  it('refuses a plan that is not ready, and writes nothing', async () => {
    const w = await groupOnServer();
    const plan = await planOf(w, fixtureText('multi-currency'));
    await expect(startImport(plan)).rejects.toBeInstanceOf(NotReadyError);
    expect(await getDb().outbox.count()).toBe(0);
    expect(await loadJob(w.groupId)).toBeNull();
  });

  it('shows the import as one row in the activity log, with Undo import', async () => {
    const w = await groupOnServer();
    network(w);
    const plan = await planOf(w, fixtureText('payments'));
    await startImport(plan);
    const model = await loadActivity(w.groupId);
    const rows = model.entries.filter(
      (e) => e.sentence === 'Ana imported 3 expenses from Splitwise',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.eventIds).toHaveLength(plan.events.length);
    expect(rows[0]?.undo).toEqual({ kind: 'batch', batchId: plan.batchId, restore: false });
    expect(rows[0]?.lines).toEqual(['3 expenses, 2 payments, 1 member']);
  });
});

describe('history from before the members joined', () => {
  /** Ana and Ben joined the group on 2025-09-01; this history starts in 2024. */
  const OLD_HISTORY = [
    'Date,Description,Category,Cost,Currency,Ana,Ben',
    '2024-02-01,Shop,General,20.00,GBP,10.00,-10.00',
    '2024-07-26,Pizza,General,30.00,GBP,-15.00,15.00',
    '',
    '2024-08-01,Total balance, , ,GBP,-5.00,5.00',
  ].join('\n');

  const firstJoin = (state: Awaited<ReturnType<typeof loadState>>, id: string) =>
    state.members[id]?.data.periods.map((p) => p.join_date).sort()[0];

  it('moves the join dates back to the first imported row, so no row shows them as not active', async () => {
    const w = await groupOnServer();
    network(w);
    const plan = await planOf(w, OLD_HISTORY);

    const result = await startImport(plan);

    expect(result.outcome).toBe('done');
    const state = await loadState(w.groupId);
    expect(firstJoin(state, w.ana)).toBe('2024-02-01');
    expect(firstJoin(state, w.ben)).toBe('2024-02-01');
    const imported = Object.values(state.expenses).filter((e) => e.batchId === plan.batchId);
    expect(imported.flatMap((e) => inactiveMembersIn(state, e.data))).toEqual([]);
  });

  it('reports a join date it could not save, and the import stands', async () => {
    const w = await groupOnServer();
    network(w);
    const plan = await planOf(w, OLD_HISTORY);
    const reported = vi.spyOn(globalThis, 'reportError').mockImplementation(() => undefined);
    // IndexedDB fails to store the join date changes (the browser storage is the edge).
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'outbox' && JSON.stringify(args[0]).includes('member.period_changed')) {
        throw new DOMException('The write failed.', 'UnknownError');
      }
      return put.apply(this, args);
    });

    const result = await startImport(plan);

    expect(result.outcome).toBe('done');
    expect(reported.mock.calls.map(([error]) => (error as Error).name)).toEqual([
      'UnknownError',
      'UnknownError',
    ]);
    expect(firstJoin(await loadState(w.groupId), w.ana)).toBe('2025-09-01');
  });

  it('sends the new join dates to the group on the next sync, outside the import batch', async () => {
    const w = await groupOnServer();
    network(w);
    await startImport(await planOf(w, OLD_HISTORY));

    await defaultSyncRound(w.groupId, getDb());

    expect(firstJoin(w.server.state, w.ana)).toBe('2024-02-01');
    expect(firstJoin(w.server.state, w.ben)).toBe('2024-02-01');
    expect(firstJoin(w.server.state, w.chloe)).toBe('2025-09-01');
  });
});

describe('a large import', () => {
  it('goes in pushes of at most 200 events, in order, with the commit event last', async () => {
    const w = await groupOnServer();
    network(w);
    const before = await balancesOf(w);
    const plan = await planOf(w, bigCsv(450));
    expect(plan.ready).toBe(true);
    expect(plan.events.length).toBe(451);

    const progress: number[] = [];
    const result = await startImport(plan, (sent) => progress.push(sent));
    expect(result.outcome).toBe('done');

    const pushes = w.server.requests.filter((r) => r.kind === 'push');
    expect(pushes.length).toBeGreaterThanOrEqual(3);
    for (const r of pushes) expect(r.ids.length).toBeLessThanOrEqual(MAX_PUSH_EVENTS);
    // The pushes together hold the plan in plan order, and the commit event is the last id sent.
    const sent = pushes.flatMap((r) => r.ids).filter((id) => plan.events.some((e) => e.id === id));
    expect(sent).toEqual(plan.events.map((e) => e.id));
    expect(w.server.log.at(-1)?.type).toBe(COMMIT);
    expect(new Set(w.server.log.map((e) => e.id)).size).toBe(w.server.log.length);

    const after = await balancesOf(w);
    const ana = plan.currencies[0]?.members[0]?.totalRow ?? Number.NaN;
    expect(change(after, before, w.ana)).toBe(ana);
    expect(change(after, before, w.ben)).toBe(-ana);
    // Progress never goes back.
    for (let i = 1; i < progress.length; i += 1) {
      expect(progress[i] ?? 0).toBeGreaterThanOrEqual(progress[i - 1] ?? 0);
    }
  });
});

describe('failure and resume', () => {
  it('stops with the batch hidden when the connection fails in the middle, then continues', async () => {
    const w = await groupOnServer();
    const gate = network(w);
    const before = await balancesOf(w);
    const plan = await planOf(w, bigCsv(450));
    gate.failAfter = 1;
    const first = await startImport(plan);
    expect(first.outcome).toBe('stalled');
    expect(first.sent).toBeGreaterThan(0);
    expect(first.sent).toBeLessThan(plan.events.length);
    // No commit event was sent, so the projection ignores what the server already holds.
    expect(w.server.log.some((e) => e.type === COMMIT)).toBe(false);
    expect(change(await balancesOf(w), before, w.ana)).toBe(0);
    expect(await loadJob(w.groupId)).not.toBeNull();
    const commitRow = (await loadOutbox(w.groupId)).find((r) => r.event.type === COMMIT);
    expect(commitRow).toBeUndefined();

    // Someone else adds an expense while the batch is open.
    const other = expenseEvent(w, {
      type: 'expense.created',
      id: newId(),
      author: w.ben,
      device: 'device-of-ben',
      base: 0,
      payer: w.ben,
      other: w.ana,
      amount: 400,
      title: 'Coffee',
    });
    expect(w.server.pushDirect([other])[0]?.status).toBe('inserted');

    // A reload: the wizard finds the job and goes on with the same event IDs.
    gate.failAfter = Infinity;
    const resumed = await continueImport((await loadJob(w.groupId))!);
    expect(resumed.outcome).toBe('done');
    expect(new Set(w.server.log.map((e) => e.id)).size).toBe(w.server.log.length);
    expect(w.server.log.at(-1)?.type).toBe(COMMIT);
    const batchIds = w.server.log.filter((e) => e.batch_id === plan.batchId).map((e) => e.id);
    expect(batchIds).toEqual(plan.events.map((e) => e.id));
    expect(await loadJob(w.groupId)).toBeNull();

    // One row for the import, although another device's event sits between its events.
    const model = await loadActivity(w.groupId);
    const rows = model.entries.filter((e) => / imported .+ from Splitwise$/.test(e.sentence));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.eventIds).toHaveLength(plan.events.length);
    expect(model.entries.some((e) => e.sentence === 'Ben added Coffee')).toBe(true);
  });

  it('never says done while the commit event is not accepted', async () => {
    const w = await groupOnServer();
    const gate = network(w);
    const plan = await planOf(w, fixtureText('payments'));
    gate.failWhen = COMMIT;
    const first = await startImport(plan);
    expect(first.outcome).toBe('stalled');
    expect(first.sent).toBe(plan.events.length - 1);
    expect(w.server.log.some((e) => e.type === COMMIT)).toBe(false);
    expect(await loadJob(w.groupId)).not.toBeNull();

    gate.failWhen = null;
    const again = await continueImport((await loadJob(w.groupId))!);
    expect(again.outcome).toBe('done');
    expect(w.server.log.filter((e) => e.type === COMMIT)).toHaveLength(1);
  });

  it('a batch row that left the outbox unsent breaks the batch: no commit event', async () => {
    const w = await groupOnServer();
    const gate = network(w);
    const plan = await planOf(w, fixtureText('payments'));
    gate.failAfter = 0;
    const first = await startImport(plan);
    expect(first.outcome).toBe('stalled');
    // For example a row removed by another tab before it was ever sent.
    await getDb().outbox.delete(first.job.eventIds[0] as string);
    gate.failAfter = Infinity;
    const again = await continueImport(first.job);
    expect(again).toMatchObject({ outcome: 'refused', refused: 1 });
    expect(w.server.log.some((e) => e.type === COMMIT)).toBe(false);
  });

  it('survives a lost answer: the same IDs come again and the server skips them', async () => {
    const w = await groupOnServer();
    network(w);
    const plan = await planOf(w, fixtureText('payments'));
    w.server.script = ['lose'];
    const first = await startImport(plan);
    // The server stored the batch, but the answer was lost, so the import says it stopped.
    expect(first.outcome).toBe('stalled');
    expect(w.server.log.some((e) => e.type === COMMIT)).toBe(false);
    const result = await continueImport(first.job);
    expect(result.outcome).toBe('done');
    expect(new Set(w.server.log.map((e) => e.id)).size).toBe(w.server.log.length);
    expect(w.server.log.filter((e) => e.type === COMMIT)).toHaveLength(1);
  });

  it('does not send the commit event when the server refuses an event, and cancels cleanly', async () => {
    const w = await groupOnServer();
    network(w);
    const before = await balancesOf(w);
    const plan = await planOf(w, fixtureText('payments'));
    const bad = plan.events.find((e) => e.type === 'expense.created');
    w.server.unstorableIds.add(String(bad?.id));

    const result = await startImport(plan);
    expect(result).toMatchObject({ outcome: 'refused', refused: 1 });
    expect(w.server.log.some((e) => e.type === COMMIT)).toBe(false);
    expect(change(await balancesOf(w), before, w.ana)).toBe(0);

    // Cancel: the rows leave the outbox, the job is gone, and an open batch is closed.
    await discardImport(result.job, { memberId: w.ana });
    expect(await loadJob(w.groupId)).toBeNull();
    expect((await loadOutbox(w.groupId)).map((r) => r.event.type)).toEqual(['batch.rolled_back']);
    await defaultSyncRound(w.groupId, getDb());
    expect(w.server.state.batches[plan.batchId]?.rolledBack).toBe(true);
    expect(change(await balancesOf(w), before, w.ana)).toBe(0);
  });

  it('forgets the job of a group that leaves the device', async () => {
    const w = await groupOnServer();
    const plan = await planOf(w, fixtureText('payments'));
    await saveJob({
      groupId: w.groupId,
      batchId: plan.batchId,
      eventIds: [],
      commit: plan.events.at(-1)!,
      expenses: 0,
      settlements: 0,
      members: 0,
    });
    expect(await loadJob(w.groupId)).not.toBeNull();
    await leaveGroupOnDevice(w.groupId);
    expect(await loadJob(w.groupId)).toBeNull();
  });

  it('ignores a job row that is not a job', async () => {
    const w = await groupOnServer();
    await getDb().meta.put({ key: `import_job:${w.groupId}`, value: { groupId: w.groupId } });
    expect(await loadJob(w.groupId)).toBeNull();
    await clearJob(w.groupId);
  });
});

describe('undo of an import', () => {
  it('rolls the whole import back with one event, on every device', async () => {
    const w = await groupOnServer();
    network(w);
    const before = await balancesOf(w);
    const plan = await planOf(w, fixtureText('payments'));
    await startImport(plan);
    expect(change(await balancesOf(w), before, w.ana)).toBe(13000);

    // One imported expense is edited by another member after the import.
    const rowId = plan.rows.find((r) => r.kind === 'expense')?.entityId as string;
    const edit = expenseEvent(w, {
      type: 'expense.updated',
      id: rowId,
      author: w.ben,
      device: 'device-of-ben',
      base: 1,
      payer: w.ana,
      other: w.ben,
      amount: 999,
      title: 'Edited later',
    });
    expect(w.server.pushDirect([edit])[0]?.status).toBe('inserted');
    await defaultSyncRound(w.groupId, getDb());

    const state = await loadState(w.groupId);
    const prepared = prepareBatchRollback(state, plan.batchId, 'Europe/London');
    expect(prepared).toMatchObject({ expenses: 3, payments: 2, members: 1 });
    expect(prepared?.edited).toEqual(['Edited later']);
    expect(prepared?.effects.length).toBeGreaterThan(0);

    await submitBatchRollback({ groupId: w.groupId, memberId: w.ana }, prepared!);
    const outbox = await loadOutbox(w.groupId);
    expect(outbox.map((r) => r.event.type)).toEqual(['batch.rolled_back']);
    await defaultSyncRound(w.groupId, getDb());

    const after = await balancesOf(w);
    for (const id of [w.ana, w.ben, w.chloe]) expect(after.get(id) ?? 0).toBe(before.get(id) ?? 0);
    // The members of the batch are archived, never deleted.
    const added = plan.members.filter((m) => m.action === 'create');
    for (const m of added)
      expect(w.server.state.members[m.memberId as string]?.archived).toBe(true);

    const model = await loadActivity(w.groupId);
    const row = model.entries.find((e) => /^Ana imported .+ from Splitwise$/.test(e.sentence));
    expect(row?.undo).toEqual({ kind: 'done' });
    expect(model.entries[0]?.sentence).toBe('Ana rolled back an import');
    expect(
      prepareBatchRollback(await loadState(w.groupId), plan.batchId, 'Europe/London'),
    ).toBeNull();
  });
});
