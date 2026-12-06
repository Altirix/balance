import { MAX_IMPORT_BATCH_EVENTS, type ClientEvent, type StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  applyPending,
  emptyState,
  project,
  ProjectionBuilder,
  stampEvent,
} from '../../src/index';
import {
  body,
  expensePayload,
  flatGroup,
  KIND,
  settlementPayload,
  uid,
  toClientEvent,
  type Body,
} from './builders';

/** Generous ceiling for the larger fold, so a slow CI machine still passes (F2: was 134 s). */
const MAX_FOLD_MS = 5_000;
/**
 * Largest time ratio for 4 times the events. Linear is about 4; quadratic is about 16. The margin
 * above 4 absorbs load from other test workers, which hits the two sizes unevenly.
 */
const MAX_RATIO = 10;
const SMALL = 5_000;
const LARGE = 20_000;
/** Import batch sizes: the largest batch core takes (`BATCH_SIZE_LIMIT`), and a quarter of it. */
const BATCH_LARGE = MAX_IMPORT_BATCH_EVENTS;
const BATCH_SMALL = BATCH_LARGE / 4;
/** Runs per size; the fastest counts, which filters out GC pauses and other load. */
const RUNS = 7;

/**
 * Fastest time of each of two runs, measured alternately so that load from other test workers
 * hits both sizes alike. Each run is warmed up once first.
 */
function bestMs(small: () => unknown, large: () => unknown): [number, number] {
  const best = [Infinity, Infinity] as [number, number];
  small();
  large();
  for (let i = 0; i < RUNS; i++) {
    [small, large].forEach((run, k) => {
      const start = performance.now();
      run();
      best[k] = Math.min(best[k] as number, performance.now() - start);
    });
  }
  return best;
}

let counter = 0;

/** Client event without a schema parse (the parse would dominate the build time). */
function clientEvent(entityId: string, b: Body, baseVersion: number, batchId: string | null) {
  counter += 1;
  return {
    id: uid(KIND.event, 1_000_000 + counter),
    group_id: uid(KIND.group, 1),
    entity_id: entityId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: uid(KIND.member, 1),
    device_id: 'deviceAAAA',
    batch_id: batchId,
    client_ts: '2026-01-01T00:00:00.000Z',
    schema_version: 1,
    ...b,
  } as unknown as ClientEvent;
}

/**
 * A log of `n` events after the group setup, stamped as the server does (one builder): mostly
 * new settlements and expenses, a few entities edited thousands of times (long histories), and
 * conflicting edits. With `batch`, all events are one import batch and a commit.
 */
function buildLog(n: number, batch = false): StoredEvent[] {
  const { log, ana, ben } = flatGroup();
  const events: StoredEvent[] = [...log.events];
  const builder = new ProjectionBuilder(log.state);
  const batchId = batch ? uid(KIND.batch, 900_000 + n) : null;
  const add = (entityId: string, b: Body, baseVersion: number, inBatch = batchId) => {
    const stored = stampEvent(builder.state, clientEvent(entityId, b, baseVersion, inBatch), {
      seq: events.length + 1,
      serverTs: '2026-01-02T00:00:00.000Z',
    });
    builder.apply(stored);
    events.push(stored);
  };
  const hot: string[] = [];
  for (let i = 0; events.length < n + log.events.length - (batch ? 1 : 0); i++) {
    const id = uid(KIND.entity, 1_000_000 + n * 10 + i);
    const target = hot[i % 3];
    if (!batch && target !== undefined && i % 5 === 0) {
      const version = builder.state.settlements[target]?.version ?? 0;
      const stale = i % 15 === 0;
      add(
        target,
        body('settlement.updated', settlementPayload(ana, ben, 1 + (i % 7))),
        stale ? version - 1 : version,
      );
    } else if (i % 4 === 0) {
      add(
        id,
        body(
          'expense.created',
          expensePayload(4, ana, [
            [ana, 2],
            [ben, 2],
          ]),
        ),
        0,
      );
    } else {
      add(id, body('settlement.created', settlementPayload(ana, ben, 1 + (i % 9))), 0);
      if (hot.length < 3) hot.push(id);
    }
  }
  if (batchId !== null) {
    add(
      batchId,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'f'.repeat(64),
        event_count: n - 1,
      }),
      0,
    );
  }
  return events;
}

function expectLinear(small: number, large: number): void {
  expect(large).toBeLessThan(MAX_FOLD_MS);
  // Below 1 ms the ratio is noise; the ceiling above still holds.
  expect(large / Math.max(small, 1)).toBeLessThan(MAX_RATIO);
}

describe('fold cost is linear in the log (security review F2)', { timeout: 60_000 }, () => {
  const small = buildLog(SMALL);
  const large = buildLog(LARGE);

  it(`folds ${LARGE} events in under ${MAX_FOLD_MS} ms and 4 times the events in < ${MAX_RATIO} times the time`, () => {
    const [t5, t20] = bestMs(
      () => project(small),
      () => project(large),
    );
    expect(project(large).lastSeq).toBe(large.length);
    expectLinear(t5, t20);
  });

  it('applies a long tail incrementally at the same per-event cost', () => {
    const half = (events: StoredEvent[]) => {
      const cut = Math.floor(events.length / 2);
      const base = project(events.slice(0, cut));
      return () => applyEvents(base, events.slice(cut));
    };
    const [t5, t20] = bestMs(half(small), half(large));
    expectLinear(t5, t20);
  });

  it('stamps and folds one large import batch linearly', () => {
    const [t5, t20] = bestMs(
      () => buildLog(BATCH_SMALL, true),
      () => buildLog(BATCH_LARGE, true),
    );
    expectLinear(t5, t20);
    const log = buildLog(BATCH_LARGE, true);
    expect(Object.keys(project(log).settlements).length).toBeGreaterThan(BATCH_LARGE / 2);
  });

  it('layers many pending events linearly', () => {
    const pending = (events: StoredEvent[]) => {
      const cut = 10;
      const base = project(events.slice(0, cut));
      const tail = events.slice(cut).map(toClientEvent);
      return () => applyPending(base, tail);
    };
    const [t5, t20] = bestMs(pending(small), pending(large));
    expectLinear(t5, t20);
    expect(applyPending(emptyState(), []).applied).toEqual([]);
  });
});
