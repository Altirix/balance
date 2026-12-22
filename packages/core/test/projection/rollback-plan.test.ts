import type { ClientEvent, StoredEvent } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  applyPending,
  computeBalances,
  planRollback,
  project,
  ProjectionBuilder,
  ProjectionError,
  recordContent,
  rollbackBlockReason,
  stampEvent,
  undoTarget,
  type ProjectionState,
  type RollbackPlan,
} from '../../src/index';
import { entityAtVersion } from '../support/entity-history';
import { validateStateInvariants } from '../support/state-invariants';
import { thrownBy } from '../support/errors';
import { fcParams } from '../support/fc-config';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  LogBuilder,
  memberPayload,
  rollbackBody,
  settlementPayload,
  uid,
  type Body,
} from './builders';
import { IDS } from './fixture';
import { runProgram, steps } from './program';

function halves(a: string, b: string, amount: number): [string, number][] {
  return [
    [a, amount / 2],
    [b, amount / 2],
  ];
}

/** Sends a plan as the client would: a client event with the plan body, stamped and applied. */
function send(log: LogBuilder, plan: RollbackPlan): StoredEvent {
  const { entity_id, base_version, ...rest } = plan.event;
  return log.add(entity_id, rest as Body, { baseVersion: base_version });
}

/** Expense E: created at 2000 (Ana paid), edited to 2500 (Ben paid), then deleted. */
function editedExpense() {
  const g = flatGroup();
  const { log, ana, ben } = g;
  const e = uid(KIND.entity, 1);
  const v1 = log.add(e, body('expense.created', expensePayload(2000, ana, halves(ana, ben, 2000))));
  const v2 = log.add(e, body('expense.updated', expensePayload(2500, ben, halves(ana, ben, 2500))));
  return { ...g, e, v1, v2 };
}

describe('planRollback: event body and preview (F08, D05)', () => {
  it('builds entity.rolled_back with the current version as base version', () => {
    const { log, e, v1 } = editedExpense();
    const plan = planRollback(log.state, v1);
    expect(plan.event).toEqual({
      type: 'entity.rolled_back',
      entity_type: 'expense',
      entity_id: e,
      base_version: 2,
      payload: { target_event_id: v1.id },
    });
    expect(plan.preview.targetVersion).toBe(1);
    expect(plan.preview.before).toBe(log.state.expenses[e]);
  });

  it('leaves out of the balance effect what is upcoming before or after it', () => {
    const { log, ana, ben } = flatGroup();
    const e = uid(KIND.entity, 1);
    const on = (expense_date: string) =>
      expensePayload(2000, ana, halves(ana, ben, 2000), { expense_date });
    const v1 = log.add(e, body('expense.created', on('2026-12-24')));
    log.add(e, body('expense.updated', on('2026-12-01')));
    const effectOn = (today: string) => [
      ...planRollback(log.state, v1, { today }).preview.balanceEffect,
    ];

    expect(effectOn('2026-11-30')).toEqual([]);
    expect(effectOn('2026-12-10')).toEqual([
      [ana, -1000],
      [ben, 1000],
    ]);
    expect(effectOn('2026-12-24')).toEqual([]);
  });

  it('previews before and after fields and the balance effect in integer minor units', () => {
    const { log, ana, ben, v1 } = editedExpense();
    const { preview } = planRollback(log.state, v1);
    expect(preview.changes.map((c) => c.field)).toEqual([
      'amount',
      'base_amount',
      'payers',
      'shares',
    ]);
    expect(preview.changes[0]).toEqual({ field: 'amount', before: 2500, after: 2000 });
    // Now: Ana -1250, Ben +1250. After: Ana +1000, Ben -1000.
    expect([...preview.balanceEffect]).toEqual([
      [ana, 2250],
      [ben, -2250],
    ]);
  });

  it('gives a preview equal to the state after the event is sent', () => {
    const { log, e, v1 } = editedExpense();
    const before = computeBalances(everyExpense(log.state));
    const eventId = uid(KIND.event, 777_001);
    const plan = planRollback(log.state, v1, { eventId });
    const stateBefore = log.state;
    const stored = log.add(e, rollbackBody('expense', v1.id), { id: eventId });
    expect(stored.conflict).toBe(false);
    expect(log.state.expenses[e]).toEqual({ ...plan.preview.after, lastSeq: stored.seq });
    const after = computeBalances(everyExpense(log.state));
    for (const [id, delta] of plan.preview.balanceEffect) {
      expect((after.get(id) ?? 0) - (before.get(id) ?? 0)).toBe(delta);
    }
    expect(stateBefore.expenses[e]?.version).toBe(2);
  });

  it('undoes a delete: one step back restores the version before the delete', () => {
    const { log, ana, ben, e, v2 } = editedExpense();
    log.add(e, body('expense.deleted'));
    const target = undoTarget(log.state, e);
    expect(target).toEqual({ id: v2.id, entity_type: 'expense', entity_id: e });
    const plan = planRollback(log.state, target!);
    expect(plan.preview.changes).toEqual([{ field: 'deleted', before: true, after: false }]);
    expect([...plan.preview.balanceEffect]).toEqual([
      [ana, -1250],
      [ben, 1250],
    ]);
    send(log, plan);
    expect(log.state.expenses[e]).toMatchObject({
      version: 4,
      deleted: false,
      data: { amount: 2500 },
    });
  });

  it('rolls back to the create version, and rolls back that rollback', () => {
    const { log, e, v1, v2 } = editedExpense();
    const rb = send(log, planRollback(log.state, v1));
    expect(log.state.expenses[e]?.data.amount).toBe(2000);
    // The rollback is itself a version: undo goes back to v2's content.
    expect(undoTarget(log.state, e)?.id).toBe(v2.id);
    send(log, planRollback(log.state, { id: v2.id, entity_type: 'expense', entity_id: e }));
    expect(log.state.expenses[e]).toMatchObject({ version: 4, data: { amount: 2500 } });
    // And a rollback event is a valid target.
    send(log, planRollback(log.state, rb));
    expect(log.state.expenses[e]).toMatchObject({ version: 5, data: { amount: 2000 } });
    expect(log.events).toHaveLength(8);
  });

  it('works on members, settlements and the group; no balance effect where none counts', () => {
    const { log, ana, ben } = flatGroup();
    const added = log.events.find((ev) => ev.entity_id === ben)!;
    log.add(ben, body('member.updated', { name: 'Benjamin', payment_handles: [] }));
    const member = planRollback(log.state, added);
    expect(member.preview.changes).toEqual([{ field: 'name', before: 'Benjamin', after: 'Ben' }]);
    expect(member.preview.balanceEffect.size).toBe(0);

    const s = uid(KIND.entity, 2);
    const created = log.add(s, body('settlement.created', settlementPayload(ben, ana, 300)));
    log.add(s, body('settlement.deleted'));
    const settlement = planRollback(log.state, created);
    expect([...settlement.preview.balanceEffect]).toEqual([
      [ana, -300],
      [ben, 300],
    ]);
  });
});

describe('what cannot be rolled back', () => {
  it('refuses a batch: batch.rolled_back is its undo', () => {
    const { log } = flatGroup();
    const target = { id: uid(KIND.event, 1), entity_type: 'batch' as const, entity_id: IDS.batch };
    expect(rollbackBlockReason(log.state, target)).toBe('NOT_ROLLBACKABLE');
    expect(() => planRollback(log.state, target)).toThrow(ProjectionError);
  });

  it('refuses an unknown entity, a target of another entity, and the current content', () => {
    const { log, ben, e, v1, v2 } = editedExpense();
    expect(rollbackBlockReason(log.state, { ...v1, entity_id: uid(KIND.entity, 55) })).toBe(
      'UNKNOWN_ENTITY',
    );
    const benAdded = log.events.find((ev) => ev.entity_id === ben)!;
    expect(
      rollbackBlockReason(log.state, { ...benAdded, entity_type: 'expense', entity_id: e }),
    ).toBe('TARGET_NOT_FOUND');
    expect(rollbackBlockReason(log.state, v2)).toBe('NO_CHANGE');
    expect(rollbackBlockReason(log.state, v1)).toBeNull();
    const error = thrownBy(() => planRollback(log.state, v2), ProjectionError);
    expect(error.code).toBe('ROLLBACK_TARGET_INVALID');
    expect(error.message).toContain('NO_CHANGE');
  });

  it('refuses a version that a batch rollback made (not a direct version)', () => {
    const { log, ana } = flatGroup();
    const m = uid(KIND.member, 31);
    const x = uid(KIND.entity, 31);
    const opts = { batchId: IDS.batch };
    log.add(m, body('member.added', memberPayload('M')), opts);
    log.add(x, body('expense.created', expensePayload(100, m, halves(m, ana, 100))), opts);
    log.add(
      IDS.batch,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'e'.repeat(64),
        event_count: 2,
      }),
      opts,
    );
    const rolled = log.add(IDS.batch, body('batch.rolled_back', { target_batch_id: IDS.batch }));
    expect(
      rollbackBlockReason(log.state, { id: rolled.id, entity_type: 'expense', entity_id: x }),
    ).toBe('TARGET_NOT_FOUND');
    // The created version is still a target: it restores the imported expense alone.
    const created = log.events.find((ev) => ev.entity_id === x)!;
    expect(rollbackBlockReason(log.state, created)).toBeNull();
  });

  it('refuses a category version with a parent once the category has sub-categories (I27)', () => {
    // Arrange: Pets was once under Home, then moved to the top and given a sub-category.
    const { log } = flatGroup();
    const [home, pets, cats] = [31, 32, 33].map((n) => uid(KIND.entity, n)) as [
      string,
      string,
      string,
    ];
    log.add(home, body('category.created', { name: 'Home', icon: 'tag' }));
    const underHome = log.add(
      pets,
      body('category.created', { name: 'Pets', icon: 'paw', parent_id: home }),
    );
    log.add(pets, body('category.updated', { name: 'Pets', icon: 'paw' }));
    log.add(cats, body('category.created', { name: 'Cats', icon: 'paw', parent_id: pets }));

    // Act
    const reason = rollbackBlockReason(log.state, underHome);

    // Assert: blocked up front, so planRollback never reaches the fold's invariant check.
    expect(reason).toBe('CATEGORY_RULES');
    expect(thrownBy(() => planRollback(log.state, underHome), ProjectionError).code).toBe(
      'ROLLBACK_TARGET_INVALID',
    );
  });

  it('allows a category version with a parent while the category has no sub-categories', () => {
    // Arrange: Pets was under Home, then moved to the top.
    const { log } = flatGroup();
    const [home, pets] = [31, 32].map((n) => uid(KIND.entity, n)) as [string, string];
    log.add(home, body('category.created', { name: 'Home', icon: 'tag' }));
    const underHome = log.add(
      pets,
      body('category.created', { name: 'Pets', icon: 'paw', parent_id: home }),
    );
    log.add(pets, body('category.updated', { name: 'Pets', icon: 'paw' }));

    // Act
    send(log, planRollback(log.state, underHome));

    // Assert
    expect(log.state.categories[pets]?.data.parent_id).toBe(home);
  });

  it('is refused by the projection inside an import batch', () => {
    const { log, e, v1 } = editedExpense();
    const opts = { batchId: IDS.batch };
    expect(() => log.add(e, rollbackBody('expense', v1.id), opts)).toThrow(/BATCH_INVALID/);
  });

  it('never erases the log: every event stays and every version stays readable', () => {
    const { log, e, v1 } = editedExpense();
    log.add(e, body('expense.deleted'));
    send(log, planRollback(log.state, v1));
    expect(log.events.map((ev) => ev.type).slice(-4)).toEqual([
      'expense.created',
      'expense.updated',
      'expense.deleted',
      'entity.rolled_back',
    ]);
    expect(entityAtVersion(log.events, e, 3)).toMatchObject({ deleted: true });
  });
});

describe('rollback with pending events and conflicts (D06, D07)', () => {
  it('plans on the optimistic state, also to a pending target, and confirms to the same state', () => {
    const { log, ana, ben, e } = editedExpense();
    const confirmed = log.state;
    const p1 = clientEvent(
      confirmed,
      e,
      body('expense.updated', expensePayload(10, ana, [[ana, 10]])),
    );
    const view1 = applyPending(confirmed, [p1]).state;
    // Pending targets are not in the confirmed state.
    expect(rollbackBlockReason(confirmed, { ...p1 })).toBe('TARGET_NOT_FOUND');
    const p2 = clientEvent(
      view1,
      e,
      body('expense.updated', expensePayload(40, ben, halves(ana, ben, 40))),
    );
    const view2 = applyPending(confirmed, [p1, p2]).state;
    const plan = planRollback(view2, p1);
    expect(plan.event.base_version).toBe(4);
    const { entity_id, base_version, ...rest } = plan.event;
    const p3 = clientEvent(view2, entity_id, rest as Body, { baseVersion: base_version });
    const view3 = applyPending(confirmed, [p1, p2, p3]);
    expect(view3.failed).toEqual([]);
    expect(view3.state.expenses[e]?.data.amount).toBe(10);
    // The server confirms all three in order: same content as the optimistic view.
    for (const p of [p1, p2, p3])
      log.add(p.entity_id, p as unknown as Body, { id: p.id, baseVersion: p.base_version });
    expect(recordContent(log.state.expenses[e]!)).toEqual(recordContent(view3.state.expenses[e]!));
  });

  it('wins as last writer when it arrives after a concurrent edit, with the conflict flag', () => {
    const { log, ana, ben, e, v1 } = editedExpense();
    const plan = planRollback(log.state, v1);
    // Another device edits first.
    log.add(e, body('expense.updated', expensePayload(800, ben, halves(ana, ben, 800))), {
      baseVersion: 2,
    });
    const rb = send(log, plan);
    expect([rb.entity_version, rb.conflict]).toEqual([4, true]);
    expect(log.state.expenses[e]).toMatchObject({ conflict: true, data: { amount: 2000 } });
    expect(log.state.conflicts.at(-1)).toMatchObject({ eventId: rb.id, version: 4 });
  });

  it('loses to a concurrent edit that the server stores later', () => {
    const { log, ana, ben, e, v1 } = editedExpense();
    send(log, planRollback(log.state, v1));
    const late = log.add(
      e,
      body('expense.updated', expensePayload(800, ben, halves(ana, ben, 800))),
      {
        baseVersion: 2,
      },
    );
    expect(late.conflict).toBe(true);
    expect(log.state.expenses[e]?.data.amount).toBe(800);
    // "Restore other version" is a one-step undo back to the rollback's content.
    expect(planRollback(log.state, undoTarget(log.state, e)!).preview.after).toMatchObject({
      data: { amount: 2000 },
    });
  });

  it('stamps a pending rollback like the server does', () => {
    const { log, v1 } = editedExpense();
    const plan = planRollback(log.state, v1);
    const { entity_id, base_version, ...rest } = plan.event;
    const p = clientEvent(log.state, entity_id, rest as Body, { baseVersion: base_version });
    const stored = stampEvent(log.state, p, {
      seq: log.nextSeq,
      serverTs: '2026-01-02T00:00:00.000Z',
    });
    expect([stored.entity_version, stored.conflict]).toEqual([3, false]);
  });
});

describe('rollback equals a fresh fold (F08-A4)', () => {
  it('balances after rolling back a bad change equal the balances before it', () => {
    const { log, ana, ben, e } = editedExpense();
    const goodAt = log.events.length;
    const good = computeBalances(everyExpense(log.state));
    const bad = log.add(e, body('expense.updated', expensePayload(99_999, ben, [[ana, 99_999]])));
    log.add(uid(KIND.entity, 9), body('settlement.created', settlementPayload(ana, ben, 5)));
    const target = undoTarget(log.state, e)!;
    expect(target.id).not.toBe(bad.id);
    send(log, planRollback(log.state, target));
    const now = computeBalances(everyExpense(log.state));
    const prefix = project(log.events.slice(0, goodAt));
    expect(recordContent(log.state.expenses[e]!)).toEqual(recordContent(prefix.expenses[e]!));
    expect(now.get(ana)).toBe((good.get(ana) ?? 0) + 5);
    expect(now.get(ben)).toBe((good.get(ben) ?? 0) - 5);
  });

  it('on random programs: content equals the target version, preview equals the fold', () => {
    fc.assert(
      fc.property(steps(25), fc.nat(), fc.nat(), (program, pickEntity, pickTarget) => {
        const log = runProgram(program);
        const ids = Object.keys(log.state.history).filter(
          (id) => log.state.batches[id] === undefined,
        );
        const id = ids[pickEntity % ids.length] as string;
        const direct = (log.state.history[id] ?? []).filter((r) => r.direct);
        const revision = direct[pickTarget % direct.length]!;
        const ev = log.events.find((x) => x.id === revision.record.lastEventId)!;
        const target = { id: ev.id, entity_type: ev.entity_type, entity_id: id };
        const reason = rollbackBlockReason(log.state, target);
        // A blocked target has one of the known reasons.
        expect([null, 'NO_CHANGE', 'NOT_ROLLBACKABLE', 'REFUND_RULES', 'CATEGORY_RULES']).toContain(
          reason,
        );
        if (reason !== null) return;
        const before = computeBalances(everyExpense(log.state));
        const plan = planRollback(log.state, target);
        const stored = send(log, plan);
        const record = log.state.history[id]!.at(-1)!.record;
        expect(recordContent(record)).toEqual(recordContent(revision.record));
        expect(record).toEqual({
          ...plan.preview.after,
          lastSeq: stored.seq,
          lastEventId: stored.id,
        });
        const after = computeBalances(everyExpense(log.state));
        for (const m of after.keys()) {
          expect((after.get(m) ?? 0) - (before.get(m) ?? 0)).toBe(
            plan.preview.balanceEffect.get(m) ?? 0,
          );
        }
        // A fresh fold of the whole log gives the same state as the incremental one.
        expect(project(log.events)).toEqual(log.state);
        expect(validateStateInvariants(log.state)).toEqual([]);
      }),
      fcParams({ numRuns: 100 }),
    );
  });
});

const PERF_SMALL = 5_000;
const PERF_LARGE = 20_000;
/** Generous ceiling so a slow CI machine passes; a linear fold takes a few tens of ms. */
const PERF_MAX_MS = 5_000;
/** Largest time ratio for 4 times the events. Linear is about 4; quadratic is about 16. */
const PERF_MAX_RATIO = 10;
const PERF_RUNS = 5;

/**
 * One expense edited and rolled back alternately, so its history grows with the log. Each
 * rollback targets the version two events back (the end of a long history) or the create
 * version (its start). Built with one `ProjectionBuilder`, as the server stamps a push.
 */
function hotRollbackLog(n: number): { events: StoredEvent[]; state: ProjectionState; e: string } {
  const { log, ana, ben } = flatGroup();
  const e = uid(KIND.entity, 1);
  const v1 = log.add(e, body('expense.created', expensePayload(2, ana, halves(ana, ben, 2))));
  const events: StoredEvent[] = [...log.events];
  const builder = new ProjectionBuilder(log.state);
  let counter = 0;
  while (events.length < n) {
    const k = events.length;
    const b =
      k % 2 === 0
        ? body(
            'expense.updated',
            expensePayload(4 + (k % 7) * 2, ben, halves(ana, ben, 4 + (k % 7) * 2)),
          )
        : rollbackBody('expense', k % 3 === 0 ? v1.id : (events[k - 2] as StoredEvent).id);
    const version = builder.state.expenses[e]?.version ?? 0;
    counter += 1;
    const event = {
      id: uid(KIND.event, 5_000_000 + n * 4 + counter),
      group_id: log.state.groupId,
      entity_id: e,
      base_version: version,
      author_kind: 'member',
      author_member_id: ana,
      device_id: 'deviceAAAA',
      batch_id: null,
      client_ts: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      ...b,
    } as unknown as ClientEvent;
    const stored = stampEvent(builder.state, event, {
      seq: events.length + 1,
      serverTs: '2026-01-02T00:00:00.000Z',
    });
    builder.apply(stored);
    events.push(stored);
  }
  return { events, state: builder.finish(), e };
}

function bestMs(run: () => unknown): number {
  run();
  let best = Infinity;
  for (let i = 0; i < PERF_RUNS; i++) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe('rollback keeps the fold linear (security review F2)', { timeout: 120_000 }, () => {
  const small = hotRollbackLog(PERF_SMALL);
  const large = hotRollbackLog(PERF_LARGE);

  it(`folds ${PERF_SMALL} and ${PERF_LARGE} events with long rollback histories linearly`, () => {
    const t5 = bestMs(() => project(small.events));
    const t20 = bestMs(() => project(large.events));
    expect(t20).toBeLessThan(PERF_MAX_MS);
    expect(t20 / Math.max(t5, 1)).toBeLessThan(PERF_MAX_RATIO);
    expect(project(small.events)).toEqual(small.state);
    expect(small.state.history[small.e]).toHaveLength(PERF_SMALL - 3);
  });

  it('plans a rollback on the large state quickly', () => {
    const { events, state, e } = large;
    const ms = bestMs(() => {
      const target = rollbackableTarget(state, events, e);
      return planRollback(state, { id: target.id, entity_type: 'expense', entity_id: e });
    });
    expect(ms).toBeLessThan(PERF_MAX_MS);
  });
});

/** The newest event of the hot expense that a rollback can target (not the current content). */
function rollbackableTarget(
  state: ProjectionState,
  events: readonly StoredEvent[],
  e: string,
): StoredEvent {
  const found = [...events]
    .reverse()
    .find((ev) => ev.entity_id === e && rollbackBlockReason(state, ev) === null);
  if (found === undefined) throw new Error('no rollback target');
  return found;
}
