import type { StoredEvent } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  at,
  applyEvent,
  applyEvents,
  emptyState,
  project,
  recordContent,
  refundLinkViolations,
  type ExpenseRecord,
  type ProjectionState,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import { fcParams } from '../support/fc-config';
import { rollbackBody } from './builders';
import { runProgram, steps } from './program';

/** Splits `events` at the given cut sizes; each chunk also repeats the event before it. */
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

describe('projection properties', () => {
  it('project(events) equals incremental application in any chunking, with re-delivery', () => {
    fc.assert(
      fc.property(
        steps(),
        fc.array(fc.integer({ min: 1, max: 6 }), { maxLength: 8 }),
        (program, sizes) => {
          const { events, state } = runProgram(program);
          expect(project(events)).toEqual(state);
          const incremental = chunked(events, sizes).reduce(
            (s: ProjectionState, chunk) => applyEvents(s, chunk),
            emptyState(),
          );
          expect(incremental).toEqual(project(events));
        },
      ),
      fcParams(),
    );
  });

  it('applying a duplicate seq is a no-op', () => {
    fc.assert(
      fc.property(steps(), fc.nat(), (program, n) => {
        const { events, state } = runProgram(program);
        const dup = events[n % events.length] as StoredEvent;
        expect(applyEvent(state, dup)).toBe(state);
        expect(applyEvents(state, events)).toBe(state);
      }),
      fcParams(),
    );
  });

  it('rollback to a version equals the projection of the log up to that version', () => {
    fc.assert(
      fc.property(steps(), fc.nat(), fc.nat(), (program, pickEntity, pickVersion) => {
        const log = runProgram(program);
        const ids = [
          ...Object.keys(log.state.expenses),
          ...Object.keys(log.state.settlements),
          ...Object.keys(log.state.members),
        ];
        const id = ids[pickEntity % ids.length] as string;
        const type = log.state.expenses[id]
          ? 'expense'
          : log.state.settlements[id]
            ? 'settlement'
            : 'member';
        const targets = (log.state.history[id] ?? []).filter((r) => r.direct);
        const target = targets[pickVersion % targets.length];
        if (target === undefined) return;
        const eventId = target.record.lastEventId;
        // A version that breaks the refund rules now (I29) cannot be restored. This includes a
        // refund whose original an import rollback deleted, even with no change of content.
        const now0 = log.state.expenses[id];
        if (
          now0 !== undefined &&
          refundLinkViolations(log.state, target.record as ExpenseRecord, now0).length > 0
        ) {
          return;
        }
        const before = log.state.history[id]?.at(-1)?.record.version ?? 0;
        log.add(id, rollbackBody(type, eventId));
        // Truncate the log right after the target is visible. A batch event shows at its commit.
        let truncated = emptyState();
        for (const e of log.events) {
          truncated = applyEvent(truncated, e);
          if (truncated.history[id]?.some((r) => r.record.lastEventId === eventId)) break;
        }
        const atTarget = truncated.history[id]?.at(-1)?.record;
        const now = log.state.history[id]?.at(-1)?.record;
        expect(atTarget && recordContent(atTarget)).toEqual(now && recordContent(now));
        expect(now?.version).toBe(before + 1);
      }),
      fcParams(),
    );
  });

  it('every state the fold produces satisfies the invariants table', () => {
    fc.assert(
      fc.property(steps(40), (program) => {
        let members = 0;
        const seqs: number[] = [];
        runProgram(program, (state) => {
          expect(validateStateInvariants(state)).toEqual([]);
          const count = Object.keys(state.members).length;
          expect(count).toBeGreaterThanOrEqual(members); // I09: never deleted
          members = count;
          seqs.push(state.lastSeq);
        });
        // I02: gap-free.
        for (let i = 1; i < seqs.length; i += 1) expect(seqs[i]).toBe(at(seqs, i - 1) + 1);
      }),
      fcParams(),
    );
  });
});
