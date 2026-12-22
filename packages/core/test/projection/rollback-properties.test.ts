import type { StoredEvent } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  allocate,
  applyEvents,
  applyPending,
  computeBalances,
  emptyState,
  planRollback,
  project,
  ProjectionError,
  recordContent,
  rollbackBlockReason,
  type EntityRecord,
  type ProjectionState,
  type RollbackPlan,
  type RollbackTarget,
} from '../../src/index';
import { entityAtVersion } from '../support/entity-history';
import { validateStateInvariants } from '../support/state-invariants';
import { fcParams } from '../support/fc-config';
import { sumOf } from '../support/properties';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  settlementPayload,
  uid,
  type Body,
  type LogBuilder,
} from './builders';

/** One random step. The interpreter maps it to a valid event, or skips it. */
interface Step {
  readonly op: number;
  readonly a: number;
  readonly b: number;
  readonly amount: number;
  readonly flag: boolean;
}

const stepArb: fc.Arbitrary<Step> = fc.record({
  op: fc.nat({ max: 14 }),
  a: fc.nat({ max: 1000 }),
  b: fc.nat({ max: 1000 }),
  amount: fc.integer({ min: -5000, max: 5000 }),
  flag: fc.boolean(),
});

/** Programs weighted towards edits, deletes and rollbacks of every kind. */
const program = (max = 30): fc.Arbitrary<Step[]> =>
  fc.array(stepArb, { minLength: 6, maxLength: max, size: 'medium' });

type EntityKind = 'expense' | 'settlement' | 'member';

function pick<T>(items: readonly T[], n: number): T | undefined {
  return items.length === 0 ? undefined : items[n % items.length];
}

function evenShares(amount: number, ids: readonly string[]): [string, number][] {
  const parts = allocate(
    amount,
    ids,
    ids.map(() => 1),
  );
  return ids.map((id, i) => [id, parts[i] as number]);
}

function kindOf(state: ProjectionState, id: string): EntityKind | undefined {
  if (state.expenses[id] !== undefined) return 'expense';
  if (state.settlements[id] !== undefined) return 'settlement';
  if (state.members[id] !== undefined) return 'member';
  return undefined;
}

function recordOf(state: ProjectionState, id: string): EntityRecord | undefined {
  return state.expenses[id] ?? state.settlements[id] ?? state.members[id];
}

/** The body of a plan, as the outbox would send it. */
function planBody(plan: RollbackPlan): { id: string; body: Body; baseVersion: number } {
  const { entity_id, base_version, ...rest } = plan.event;
  return { id: entity_id, body: rest as Body, baseVersion: base_version };
}

/** Every checked quantity of one run, so a failure prints the program that made it. */
interface Run {
  readonly log: LogBuilder;
  /** State after the first `n` events, by `n`. */
  readonly states: Map<number, ProjectionState>;
}

/** State checks after every event: invariants, zero-sum balances, a log that only grows. */
function checkState(run: Run, lengthBefore: number): void {
  const { log } = run;
  expect(log.events.length).toBeGreaterThanOrEqual(lengthBefore);
  expect(log.state.lastSeq).toBe(log.events.length);
  expect(validateStateInvariants(log.state)).toEqual([]);
  expect(sumOf([...computeBalances(everyExpense(log.state)).values()])).toBe(0n);
}

/** Rolls back, sends the plan and checks content, preview and balances. */
function rollbackNow(run: Run, target: RollbackTarget, revisionRecord: EntityRecord): void {
  const { log } = run;
  const before = computeBalances(everyExpense(log.state));
  const logBefore = log.events.length;
  const plan = planRollback(log.state, target);
  const { id, body: b, baseVersion } = planBody(plan);
  const stateBefore = structuredClone(log.state);
  expect(plan.event.base_version).toBe(recordOf(log.state, id)?.version);
  expect(log.state).toEqual(stateBefore); // planning never changes the state
  // The target version, rebuilt from the whole log, has the content the history holds.
  const fresh = entityAtVersion(log.events, id, revisionRecord.version);
  expect(fresh && recordContent(fresh)).toEqual(recordContent(revisionRecord));
  const stored = log.add(id, b, { baseVersion });
  run.states.set(log.events.length, log.state);
  expect(log.events).toHaveLength(logBefore + 1);
  const record = recordOf(log.state, id) as EntityRecord;
  // Rolling back to version v gives the content of version v.
  expect(recordContent(record)).toEqual(recordContent(revisionRecord));
  expect(record.version).toBe(plan.preview.before.version + 1);
  // The preview equals the state after the event.
  expect(record).toEqual({
    ...plan.preview.after,
    lastSeq: stored.seq,
    lastEventId: stored.id,
  });
  const after = computeBalances(everyExpense(log.state));
  let effect = 0n;
  for (const m of new Set([...before.keys(), ...after.keys()])) {
    const delta = (after.get(m) ?? 0) - (before.get(m) ?? 0);
    expect(delta).toBe(plan.preview.balanceEffect.get(m) ?? 0);
    effect += BigInt(plan.preview.balanceEffect.get(m) ?? 0);
  }
  expect(effect).toBe(0n);
}

/** A random target (also wrong ones) must agree: null reason means the plan works. */
function probe(state: ProjectionState, events: readonly StoredEvent[], a: number, b: number): void {
  const ev = pick(events, a) as StoredEvent;
  const ids = [
    ...Object.keys(state.expenses),
    ...Object.keys(state.settlements),
    ...Object.keys(state.members),
  ];
  const entityId = b % 4 === 0 ? (pick(ids, b) as string) : ev.entity_id;
  const entityType = kindOf(state, entityId) ?? 'expense';
  const target: RollbackTarget = { id: ev.id, entity_type: entityType, entity_id: entityId };
  const reason = rollbackBlockReason(state, target);
  const snapshot = structuredClone(state);
  if (reason === null) {
    const plan = planRollback(state, target);
    expect(plan.event.entity_id).toBe(entityId);
    expect(plan.event.payload.target_event_id).toBe(ev.id);
  } else {
    let thrown: unknown;
    try {
      planRollback(state, target);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ProjectionError);
    expect((thrown as ProjectionError).code).toBe('ROLLBACK_TARGET_INVALID');
    expect((thrown as ProjectionError).message).toContain(reason);
  }
  expect(state).toEqual(snapshot);
}

/** All plans that are possible on one entity, as targets with their version record. */
function validTargets(state: ProjectionState, id: string) {
  const type = kindOf(state, id);
  if (type === undefined) return [];
  return (state.history[id] ?? [])
    .filter((r) => r.direct)
    .map((r) => ({
      target: { id: r.record.lastEventId, entity_type: type, entity_id: id } as RollbackTarget,
      record: r.record,
    }))
    .filter((t) => rollbackBlockReason(state, t.target) === null);
}

function runProgram(steps: readonly Step[], onStep: (run: Run, before: number) => void): Run {
  const { log } = flatGroup();
  const run: Run = { log, states: new Map([[log.events.length, log.state]]) };
  let counter = 0;
  const fresh = (kind: number) => uid(kind, 20_000 + ++counter);
  const add = (id: string, b: Body, o: { baseVersion?: number } = {}) => {
    const stored = log.add(id, b, o);
    run.states.set(log.events.length, log.state);
    return stored;
  };

  for (const s of steps) {
    const lengthBefore = log.events.length;
    const st = log.state;
    const members = Object.keys(st.members);
    const expenses = Object.keys(st.expenses);
    const settlements = Object.keys(st.settlements);
    const live = expenses.filter((e) => !st.expenses[e]?.deleted);
    const amount = s.amount === 0 ? 1 : s.amount;
    const payer = pick(members, s.a) as string;
    const participants = members.filter(
      (_, i) => (i + s.b) % 2 === 0 || i === s.b % members.length,
    );
    const other = pick(
      members.filter((m) => m !== payer),
      s.b,
    ) as string;
    const editPayload = () => expensePayload(amount, payer, evenShares(amount, participants));
    switch (s.op) {
      case 0:
      case 1:
        add(fresh(KIND.entity), body('expense.created', editPayload()));
        break;
      case 2: {
        const e = pick(live, s.b);
        if (e) add(e, body('expense.updated', editPayload()), s.flag ? { baseVersion: 1 } : {});
        break;
      }
      case 3: {
        const e = pick(expenses, s.b);
        if (e) add(e, body(st.expenses[e]?.deleted ? 'expense.restored' : 'expense.deleted'));
        break;
      }
      case 4: {
        add(
          fresh(KIND.entity),
          body('settlement.created', settlementPayload(payer, other, Math.abs(amount))),
        );
        break;
      }
      case 5: {
        const id = pick(settlements, s.b);
        if (id && !st.settlements[id]?.deleted) {
          add(id, body('settlement.updated', settlementPayload(payer, other, Math.abs(amount))));
        } else if (id) add(id, body('settlement.restored'));
        break;
      }
      case 6: {
        const id = pick(settlements, s.b);
        if (id && !st.settlements[id]?.deleted) add(id, body('settlement.deleted'));
        break;
      }
      case 7: {
        const m = pick(members, s.b);
        if (m && s.flag) add(m, body('member.updated', { name: `N${s.a}`, payment_handles: [] }));
        else if (m && s.a % 5 === 0)
          add(fresh(KIND.member), body('member.added', memberPayload(`M${counter}`)));
        break;
      }
      case 8:
      case 9:
      case 10:
      case 11: {
        // Roll back to any version of any entity, also an old rollback (rollback of a rollback).
        const ids = [...expenses, ...settlements, ...members];
        const id = pick(ids, s.b) as string;
        const type = kindOf(st, id) as EntityKind;
        const all = st.history[id] ?? [];
        // Ops 8 to 10: any older version. Op 11: an old rollback only (rollback of a rollback).
        const revisions = all
          .slice(0, s.op === 11 ? all.length : -1)
          .filter(
            (r) =>
              s.op !== 11 ||
              log.events.find((e) => e.id === r.record.lastEventId)?.type === 'entity.rolled_back',
          );
        const rev = pick(revisions, s.a);
        if (rev === undefined) break;
        const target: RollbackTarget = {
          id: rev.record.lastEventId,
          entity_type: type,
          entity_id: id,
        };
        if (rollbackBlockReason(st, target) === null) rollbackNow(run, target, rev.record);
        else probe(st, log.events, s.a, s.b);
        break;
      }
      case 12:
        probe(st, log.events, s.a, s.b);
        break;
      default: {
        // Two devices, both on version V: the server stores them in either order (D07).
        const ids = [...live, ...settlements.filter((x) => !st.settlements[x]?.deleted)];
        const id = pick(ids, s.b);
        if (id === undefined) break;
        const type = kindOf(st, id) as EntityKind;
        const targets = validTargets(st, id);
        const chosen = pick(targets, s.a);
        if (chosen === undefined) break;
        const version = recordOf(st, id)?.version as number;
        const plan = planRollback(st, chosen.target);
        const rb = planBody(plan);
        let rival: Body;
        let rivalRecordMatches: (r: EntityRecord) => boolean;
        const second = pick(
          targets.filter((t) => t !== chosen),
          s.a + 1,
        );
        if (second !== undefined && s.amount % 3 === 0) {
          rival = planBody(planRollback(st, second.target)).body;
          rivalRecordMatches = (r) =>
            JSON.stringify(recordContent(r)) === JSON.stringify(recordContent(second.record));
        } else if (type === 'expense') {
          rival = body('expense.updated', editPayload());
          rivalRecordMatches = (r) => (r as { data: { amount: number } }).data.amount === amount;
        } else {
          rival = body(`${type}.deleted` as Body['type']);
          rivalRecordMatches = (r) => (r as { deleted?: boolean }).deleted === true;
        }
        if (type === 'member') break;
        const rollbackLast = s.flag;
        const first = rollbackLast
          ? add(id, rival, { baseVersion: version })
          : add(id, rb.body, { baseVersion: version });
        const last = rollbackLast
          ? add(id, rb.body, { baseVersion: version })
          : add(id, rival, { baseVersion: version });
        expect([first.conflict, last.conflict]).toEqual([false, true]);
        expect(last.entity_version).toBe(version + 2);
        const record = recordOf(log.state, id) as EntityRecord;
        expect(record.lastEventId).toBe(last.id);
        // Last writer by seq wins, in both orders.
        if (rollbackLast) expect(recordContent(record)).toEqual(recordContent(chosen.record));
        else expect(rivalRecordMatches(record)).toBe(true);
        // Both versions stay in the history.
        expect(log.state.history[id]?.length).toBe((st.history[id]?.length ?? 0) + 2);
        break;
      }
    }
    checkState(run, lengthBefore);
    onStep(run, lengthBefore);
  }
  return run;
}

describe('rollback properties (F08, D05, D07)', { timeout: 300_000 }, () => {
  it('every state keeps balances at zero, the invariants hold, and the log only grows', () => {
    fc.assert(
      fc.property(program(), (steps) => {
        runProgram(steps, () => {});
      }),
      fcParams(),
    );
  });

  it('a fresh fold equals the incremental fold, at every prefix and in any chunking', () => {
    fc.assert(
      fc.property(
        program(),
        fc.nat(),
        fc.array(fc.integer({ min: 1, max: 6 }), { maxLength: 6 }),
        (steps, cutPick, sizes) => {
          const { log, states } = runProgram(steps, () => {});
          expect(project(log.events)).toEqual(log.state);
          const counts = [...states.keys()];
          const cut = counts[cutPick % counts.length] as number;
          expect(project(log.events.slice(0, cut))).toEqual(states.get(cut));
          let chunked = emptyState();
          for (let start = 0, i = 0; start < log.events.length; i += 1) {
            const size =
              sizes.length === 0 ? log.events.length : (sizes[i % sizes.length] as number);
            chunked = applyEvents(chunked, log.events.slice(Math.max(0, start - 1), start + size));
            start += size;
          }
          expect(chunked).toEqual(log.state);
        },
      ),
      fcParams(),
    );
  });

  it('planRollback succeeds exactly when rollbackBlockReason is null, and never changes state', () => {
    fc.assert(
      fc.property(program(), fc.nat(), fc.nat(), (steps, a, b) => {
        const { log } = runProgram(steps, () => {});
        for (let i = 0; i < 8; i += 1) probe(log.state, log.events, a + i * 7, b + i * 13);
      }),
      fcParams(),
    );
  });

  it('with offline pending events: preview equals the optimistic state, and confirming matches it', () => {
    fc.assert(
      fc.property(
        program(20),
        fc.nat(),
        fc.nat(),
        fc.boolean(),
        fc.boolean(),
        (steps, pickE, pickT, foreign, deleteAfter) => {
          const run = runProgram(steps, () => {});
          const { log } = run;
          const confirmed = log.state;
          const live = Object.keys(confirmed.expenses).filter(
            (e) => !confirmed.expenses[e]?.deleted,
          );
          const e = pick(live, pickE);
          if (e === undefined) return;
          const members = Object.keys(confirmed.members);
          const payer = members[0] as string;
          const edit = (amount: number) =>
            body('expense.updated', expensePayload(amount, payer, evenShares(amount, members)));
          const p1 = clientEvent(confirmed, e, edit(777 + (pickE % 50)));
          const p1b = clientEvent(
            applyPending(confirmed, [p1]).state,
            e,
            edit(1500 + (pickE % 50)),
          );
          const view1 = applyPending(confirmed, [p1, p1b]);
          expect(view1.failed).toEqual([]);
          // Pending events are not visible to the confirmed state; the optimistic state sees them.
          expect(
            rollbackBlockReason(confirmed, { id: p1.id, entity_type: 'expense', entity_id: e }),
          ).toBe('TARGET_NOT_FOUND');
          const targets = [
            { id: p1.id, entity_type: 'expense', entity_id: e } as RollbackTarget,
            ...validTargets(confirmed, e).map((t) => t.target),
          ].filter((t) => rollbackBlockReason(view1.state, t) === null);
          const target = pick(targets, pickT);
          if (target === undefined) return;
          const plan = planRollback(view1.state, target);
          const rb = planBody(plan);
          const p2 = clientEvent(view1.state, e, rb.body, { baseVersion: rb.baseVersion });
          const pending = [p1, p1b, p2];
          const view2 = applyPending(confirmed, pending);
          expect(view2.failed).toEqual([]);
          const record = view2.state.expenses[e] as EntityRecord;
          expect(recordContent(record)).toEqual(recordContent(plan.preview.after));
          expect(record.version).toBe(plan.preview.after.version);
          if (deleteAfter && !view2.state.expenses[e]?.deleted) {
            pending.push(clientEvent(view2.state, e, body('expense.deleted')));
          }
          const view3 = applyPending(confirmed, pending);
          expect(view3.failed).toEqual([]);
          const optimistic = view3.state;
          expect(validateStateInvariants(optimistic)).toEqual([]);
          expect(sumOf([...computeBalances(everyExpense(optimistic)).values()])).toBe(0n);
          if (foreign) {
            // Another device wrote first on the same version: the pending events become conflicts.
            log.add(e, edit(333), { baseVersion: confirmed.expenses[e]?.version as number });
          }
          const grown = log.events.length;
          for (const p of pending) {
            log.add(e, p as unknown as Body, { id: p.id, baseVersion: p.base_version });
            run.states.set(log.events.length, log.state);
          }
          expect(log.events.length).toBe(grown + pending.length);
          checkState(run, grown);
          expect(project(log.events)).toEqual(log.state);
          // No pending event is left unconfirmed: re-layering them changes nothing.
          expect(applyPending(log.state, pending, new Set(pending.map((p) => p.id))).state).toBe(
            log.state,
          );
          if (foreign) return;
          // Same content as the optimistic view, now with a seq.
          expect(recordContent(log.state.expenses[e] as EntityRecord)).toEqual(
            recordContent(optimistic.expenses[e] as EntityRecord),
          );
          expect(computeBalances(everyExpense(log.state))).toEqual(
            computeBalances(everyExpense(optimistic)),
          );
        },
      ),
      fcParams(),
    );
  });
});
