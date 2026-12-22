import fc from 'fast-check';
import type { StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  project,
  ProjectionBuilder,
  ProjectionError,
  stampEvent,
} from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  uid,
  type Body,
} from '../projection/builders';
import { codeOf } from '../support/errors';
import { fcParams } from '../support/fc-config';
import { validateStateInvariants } from '../support/state-invariants';

/*
 * Fable review S2: the refund link check (I29) read every earlier refund of the original for each
 * refund event, so a fold of n refunds of one expense was O(n²). The fold now keeps running sums
 * for each original. These tests check the cost, and that each event gets the same verdict and
 * the same state as one that starts from the refunds themselves.
 */

const ORIGINAL = uid(KIND.entity, 7_001);
const AMOUNT = 100_000;
/** 20,000 refunds took about 27 s before the fix, and well under 1 s after it. */
const REFUNDS = 20_000;
const MAX_FOLD_MS = 5_000;

let counter = 0;
const nextId = () => uid(KIND.entity, 100_000 + (counter += 1));

/** A group of Ana and Ben with one expense of `AMOUNT`, shared equally. */
function setup() {
  const { log, ana, ben } = flatGroup();
  const half = AMOUNT / 2;
  const payload = expensePayload(AMOUNT, ana, [
    [ana, half],
    [ben, half],
  ]);
  log.add(ORIGINAL, body('expense.created', payload));
  const builder = new ProjectionBuilder(log.state);
  const events: StoredEvent[] = [...log.events];
  /** Stamps one event as the server does, without applying it. */
  const stamp = (entityId: string, b: Body): StoredEvent =>
    stampEvent(builder.state, clientEvent(builder.state, entityId, b), {
      seq: events.length + 1,
      serverTs: '2026-01-02T00:00:00.000Z',
    });
  /** Applies one stamped event: its error code, or undefined when it applied. */
  const apply = (stored: StoredEvent): string | undefined => {
    const code = codeOf(() => builder.apply(stored), ProjectionError);
    if (code === undefined) events.push(stored);
    return code;
  };
  return { ana, ben, builder, events, stamp, apply };
}

/** A refund of `amount` that gives it back to `member` alone. */
function refundBody(member: string, amount: number, currency = 'EUR'): Body {
  return body(
    'expense.created',
    expensePayload(-amount, member, [[member, -amount]], { refund_of: ORIGINAL, currency }),
  );
}

describe('refund link check cost (Fable review S2)', { timeout: 120_000 }, () => {
  it(`folds ${REFUNDS} refunds of one expense in under ${MAX_FOLD_MS} ms`, () => {
    const { ana, ben, stamp, apply, events } = setup();
    for (let i = 0; i < REFUNDS; i++) {
      expect(apply(stamp(nextId(), refundBody(i % 2 === 0 ? ana : ben, 1)))).toBeUndefined();
    }
    const start = performance.now();
    const state = project(events);
    expect(performance.now() - start).toBeLessThan(MAX_FOLD_MS);
    expect(state.refunds[ORIGINAL]).toHaveLength(REFUNDS);
  });
});

type Step =
  | { kind: 'create'; member: 0 | 1; amount: number; usd: boolean }
  | { kind: 'update'; pick: number; member: 0 | 1; amount: number }
  | { kind: 'delete' | 'restore'; pick: number }
  | { kind: 'original'; amount: number; split: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    kind: fc.constant('create' as const),
    member: fc.constantFrom(0 as const, 1 as const),
    amount: fc.integer({ min: 1, max: 40_000 }),
    usd: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('update' as const),
    pick: fc.nat(),
    member: fc.constantFrom(0 as const, 1 as const),
    amount: fc.integer({ min: 1, max: 40_000 }),
  }),
  fc.record({ kind: fc.constantFrom('delete' as const, 'restore' as const), pick: fc.nat() }),
  fc.record({
    kind: fc.constant('original' as const),
    // The event schema refuses a zero amount before the fold runs, so 0 is no fold case.
    amount: fc.integer({ min: -10, max: 120_000 }).filter((amount) => amount !== 0),
    split: fc.integer({ min: 0, max: 100 }),
  }),
);

describe('refund sums after a refused batch', () => {
  it('leave out the refunds of the batch', () => {
    const { ana, builder, stamp, apply } = setup();
    const batchId = uid(KIND.batch, 7_001);
    const stage = (b: Body) =>
      builder.apply(
        stampEvent(builder.state, clientEvent(builder.state, nextId(), b, { batchId }), {
          seq: builder.state.lastSeq + 1,
          serverTs: '2026-01-02T00:00:00.000Z',
        }),
      );
    // Ana's share is half: the first refund gives it back, so the second refuses the batch.
    stage(refundBody(ana, AMOUNT / 2));
    stage(refundBody(ana, 1));
    const commit = stampEvent(
      builder.state,
      clientEvent(
        builder.state,
        batchId,
        body('import.committed', {
          source: 'backup',
          file_sha256: 'c'.repeat(64),
          event_count: 2,
        }),
        { batchId },
      ),
      { seq: builder.state.lastSeq + 1, serverTs: '2026-01-02T00:00:00.000Z' },
    );

    expect(codeOf(() => builder.apply(commit), ProjectionError)).toBeDefined();

    const alone = stamp(nextId(), refundBody(ana, AMOUNT / 2));
    expect(apply({ ...alone, seq: builder.state.lastSeq + 1 })).toBeUndefined();
  });
});

describe('refund sums give the same verdicts as the full check (Fable review S2)', () => {
  it('accepts and refuses each refund event like a fold that has no sums kept yet', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        const { ana, ben, builder, events, stamp, apply } = setup();
        const members = [ana, ben];
        const refunds: string[] = [];
        for (const s of steps) {
          let entityId = ORIGINAL;
          let b: Body;
          if (s.kind === 'create') {
            entityId = nextId();
            b = refundBody(members[s.member] ?? ana, s.amount, s.usd ? 'USD' : 'EUR');
          } else if (s.kind === 'original') {
            const first = Math.floor((s.amount * s.split) / 100);
            b = body(
              'expense.updated',
              expensePayload(s.amount, ana, [
                [ana, first],
                [ben, s.amount - first],
              ]),
            );
          } else {
            const picked = refunds[s.pick % Math.max(refunds.length, 1)];
            if (picked === undefined) continue;
            entityId = picked;
            b =
              s.kind === 'update'
                ? body('expense.updated', refundBody(members[s.member] ?? ana, s.amount).payload)
                : body(s.kind === 'delete' ? 'expense.deleted' : 'expense.restored');
          }
          const stored = stamp(entityId, b);
          const expected = codeOf(() => applyEvent(project(events), stored), ProjectionError);
          expect(apply(stored)).toBe(expected);
          if (expected === undefined && s.kind === 'create') refunds.push(entityId);
        }
        const state = builder.finish();
        expect(state).toEqual(project(events));
        expect(validateStateInvariants(state)).toEqual([]);
      }),
      fcParams({ numRuns: 60 }),
    );
  });
});
