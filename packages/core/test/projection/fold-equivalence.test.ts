import { type ClientEvent, DEFAULT_CATEGORIES, type StoredEvent } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  applyEvents,
  applyPending,
  emptyState,
  project,
  ProjectionBuilder,
  type ProjectionState,
} from '../../src/index';
import { fcParams } from '../support/fc-config';
import { groupHistory } from '../support/group-history';
import { toClientEvent } from './builders';
import { runProgram, steps } from './program';

/** Outcome of a fold: the state, or the code of the error it threw. */
type Outcome = { ok: true; state: unknown } | { ok: false; code: string };

function outcome(run: () => unknown): Outcome {
  try {
    return { ok: true, state: run() };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code !== 'string') throw error;
    return { ok: false, code };
  }
}

/** Freezes a value and everything it holds, so any write to it throws (modules are strict). */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** Splits `events` at the given sizes; each chunk also repeats the event before it. */
function chunked(events: readonly StoredEvent[], sizes: readonly number[]): StoredEvent[][] {
  const out: StoredEvent[][] = [];
  let start = 0;
  let i = 0;
  while (start < events.length) {
    const size = sizes.length === 0 ? events.length : (sizes[i++ % sizes.length] ?? 1);
    out.push(events.slice(Math.max(0, start - 1), start + size));
    start += size;
  }
  return out;
}

/** The view with pending events layered one at a time, each on the view before it. */
function oneByOne(confirmed: ProjectionState, pending: readonly ClientEvent[]) {
  let state = confirmed;
  const applied: string[] = [];
  const failed: [string, string][] = [];
  for (const event of pending) {
    const view = applyPending(state, [event]);
    state = view.state;
    applied.push(...view.applied);
    for (const f of view.failed) failed.push([f.event.id, f.error.code]);
  }
  return { state, applied, failed };
}

/** Checks that every fold entry point gives the same state for one valid log. */
function checkLog(events: readonly StoredEvent[], sizes: readonly number[], cut: number): void {
  const expected = deepFreeze(project(events));

  const incremental = chunked(events, sizes).reduce(
    (s: ProjectionState, chunk) => applyEvents(s, chunk),
    emptyState(),
  );
  expect(incremental).toEqual(expected);

  const at = cut % (events.length + 1);
  const confirmed = deepFreeze(project(events.slice(0, at)));
  let stepwise = confirmed;
  for (const e of events.slice(at)) stepwise = applyEvent(stepwise, e);
  expect(stepwise).toEqual(expected);

  const builder = new ProjectionBuilder(confirmed);
  for (const e of events.slice(at)) builder.apply(e);
  expect(builder.finish()).toEqual(expected);

  // Pending events: the tail of the log as client events, in log order and reversed.
  const tail = events.slice(at).map(toClientEvent);
  for (const pending of [tail, [...tail].reverse()]) {
    const mine = applyPending(confirmed, pending);
    const theirs = oneByOne(confirmed, pending);
    expect(mine.state).toEqual(theirs.state);
    expect(mine.applied).toEqual(theirs.applied);
    expect(mine.failed.map((f) => [f.event.id, f.error.code])).toEqual(theirs.failed);
  }
}

/**
 * Damages a valid log: drops one event, or changes the version, entity, seq or payload of one, or
 * gives a new custom category the ID of a default category (I25).
 */
function damaged(
  events: readonly StoredEvent[],
  kind: number,
  where: number,
  value: number,
): StoredEvent[] {
  const out = [...events];
  const i = where % out.length;
  const e = out[i] as StoredEvent;
  switch (kind) {
    case 0:
      out.splice(i, 1);
      return out.map((x, j) => ({ ...x, seq: j + 1 }));
    case 1:
      return out.map((x, j) => (j === i ? { ...x, entity_version: value % 4 } : x));
    case 2: {
      const other = out[value % out.length] as StoredEvent;
      return out.map((x, j) => (j === i ? { ...x, entity_id: other.entity_id } : x));
    }
    case 3:
      return out.map((x, j) => (j === i ? { ...x, seq: e.seq + 1 + (value % 3) } : x));
    case 5: {
      const created = out.filter((x) => x.type === 'category.created');
      const target = created[value % Math.max(1, created.length)];
      const seed = DEFAULT_CATEGORIES[value % DEFAULT_CATEGORIES.length]?.entityId;
      if (target === undefined || seed === undefined) return out;
      return out.map((x) => (x === target ? ({ ...x, entity_id: seed } as StoredEvent) : x));
    }
    default: {
      // Another payload of the same type: schema-valid, but maybe not valid in this place.
      const same = out.filter((x) => x.type === e.type);
      const other = same[value % same.length] as StoredEvent;
      return out.map((x, j) => (j === i ? ({ ...x, payload: other.payload } as StoredEvent) : x));
    }
  }
}

// Each case folds the log about ten ways; FC_NUM_RUNS=1000 needs more than the default timeout.
describe('every fold entry point gives the same state (F2)', { timeout: 300_000 }, () => {
  it('on generated group histories', () => {
    fc.assert(
      fc.property(
        groupHistory,
        fc.array(fc.integer({ min: 1, max: 7 }), { maxLength: 6 }),
        fc.nat(),
        (h, sizes, cut) => checkLog(h.events, sizes, cut),
      ),
      fcParams(),
    );
  });

  it('on programs with batches, rollbacks and conflicts', () => {
    fc.assert(
      fc.property(
        steps(40),
        fc.array(fc.integer({ min: 1, max: 7 }), { maxLength: 6 }),
        fc.nat(),
        (program, sizes, cut) => checkLog(runProgram(program).events, sizes, cut),
      ),
      fcParams(),
    );
  });

  it('throws the same error on damaged logs, or gives the same state', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          groupHistory.map((h) => h.events),
          steps(30).map((p) => runProgram(p).events),
        ),
        fc.nat({ max: 5 }),
        fc.nat(),
        fc.nat(),
        (events, kind, where, value) => {
          const log = damaged(events, kind, where, value);
          const builder = new ProjectionBuilder(emptyState());
          let stepwise = emptyState();
          let first: Outcome | null = null;
          for (const e of log) {
            const mine = outcome(() => builder.apply(e));
            const theirs = outcome(() => (stepwise = applyEvent(stepwise, e)));
            const result = (o: Outcome) => (o.ok ? 'ok' : o.code);
            expect(result(mine)).toBe(result(theirs));
            if (!mine.ok) first ??= mine;
          }
          // A rejected event leaves the builder as it was, like the immutable fold.
          expect(builder.finish()).toEqual(stepwise);
          expect(outcome(() => project(log))).toEqual(first ?? { ok: true, state: stepwise });
        },
      ),
      fcParams(),
    );
  });

  it('never changes its input state or an earlier result', () => {
    fc.assert(
      fc.property(steps(30), fc.nat(), (program, cut) => {
        const { events } = runProgram(program);
        const at = cut % (events.length + 1);
        const base = deepFreeze(project(events.slice(0, at)));
        const copy = structuredClone(base);
        const next = applyEvents(base, events);
        // Any write to a frozen object throws, so a fold that changes its input fails here.
        applyPending(deepFreeze(next), events.slice(at).map(toClientEvent));
        expect(base).toEqual(copy);
      }),
      fcParams(),
    );
  });
});
