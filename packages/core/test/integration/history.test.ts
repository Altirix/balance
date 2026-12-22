import type { StoredEvent } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  applyEvents,
  computeBalances,
  emptyState,
  project,
  simplifyDebts,
  type ProjectionState,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import { GROUP_ID } from '../projection/builders';
import { fcParams } from '../support/fc-config';
import { groupHistory } from '../support/group-history';
import { balanceJson, prefixStates } from './helpers';

/** Splits `events` at the given cut sizes; each chunk repeats the event before it. */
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

/** Moves the member.added block that follows group.created into another order. */
function shuffleMemberBlock(
  events: readonly StoredEvent[],
  keys: readonly number[],
): StoredEvent[] {
  let end = 1;
  while (events[end]?.type === 'member.added') end += 1;
  const block = events
    .slice(1, end)
    .map((e, i) => ({ e, key: keys[i % keys.length] ?? 0, i }))
    .sort((a, b) => a.key - b.key || a.i - b.i)
    .map((x) => x.e);
  return [...events.slice(0, 1), ...block, ...events.slice(end)].map((e, i) => ({
    ...e,
    seq: i + 1,
  }));
}

function transfersJson(state: ProjectionState): string {
  return JSON.stringify(simplifyDebts(computeBalances(everyExpense(state))));
}

describe('whole-group history: projection', () => {
  it('P12 projection never throws, every prefix passes the invariants and sums to 0', () => {
    fc.assert(
      fc.property(groupHistory, (h) => {
        const final = project(h.events, GROUP_ID);
        expect(validateStateInvariants(final)).toEqual([]);
        for (const state of prefixStates(h.events)) {
          expect(validateStateInvariants(state)).toEqual([]);
          let sum = 0n;
          for (const v of computeBalances(everyExpense(state)).values()) sum += BigInt(v);
          expect(sum).toBe(0n);
        }
      }),
      fcParams(),
    );
  });

  it('incremental projection in any chunking equals the full projection', () => {
    fc.assert(
      fc.property(
        groupHistory,
        fc.array(fc.integer({ min: 1, max: 7 }), { maxLength: 8 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }),
        (h, sizes, reverse) => {
          const full = project(h.events);
          let chunkNo = 0;
          const incremental = chunked(h.events, sizes).reduce((state: ProjectionState, chunk) => {
            const flip = reverse[chunkNo++ % reverse.length] === true;
            return applyEvents(state, flip ? [...chunk].reverse() : chunk);
          }, emptyState());
          expect(incremental).toEqual(full);
          expect(balanceJson(incremental)).toBe(balanceJson(full));
        },
      ),
      fcParams(),
    );
  });

  it('P20 same log gives byte-identical balances and transfers on repeated runs', () => {
    fc.assert(
      fc.property(groupHistory, (h) => {
        const runs = [project(h.events), project(h.events), project([...h.events])];
        const balances = runs.map(balanceJson);
        const transfers = runs.map(transfersJson);
        expect(new Set(balances).size).toBe(1);
        expect(new Set(transfers).size).toBe(1);
      }),
      fcParams(),
    );
  });

  it('P20 member insertion order does not change balances or transfers', () => {
    fc.assert(
      fc.property(groupHistory, fc.array(fc.nat(), { minLength: 1, maxLength: 12 }), (h, keys) => {
        const shuffled = project(shuffleMemberBlock(h.events, keys));
        expect(validateStateInvariants(shuffled)).toEqual([]);
        expect(balanceJson(shuffled)).toBe(balanceJson(h.state));
        expect(transfersJson(shuffled)).toBe(transfersJson(h.state));
        // The balances map itself, built in another insertion order, simplifies the same way.
        const entries = [...computeBalances(everyExpense(h.state))];
        const reordered = entries
          .map((entry, i) => ({ entry, key: keys[i % keys.length] ?? 0, i }))
          .sort((a, b) => a.key - b.key || a.i - b.i)
          .map((x) => x.entry);
        expect(JSON.stringify(simplifyDebts(new Map(reordered)))).toBe(transfersJson(h.state));
      }),
      fcParams(),
    );
  });
});
