import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  allocate,
  applyTransfers,
  computeBalances,
  simplifyDebts,
} from '../../src/index';
import {
  body,
  expensePayload,
  KIND,
  settlementPayload,
  uid,
  type LogBuilder,
} from '../projection/builders';
import { runProgram, steps } from '../projection/program';
import { fcParams } from '../support/fc-config';
import { expectZeroSum } from '../support/properties';

let counter = 0;
function fresh(): string {
  counter += 1;
  return uid(KIND.entity, 90_000 + counter);
}

const tail = fc.record({
  a: fc.nat({ max: 1000 }),
  b: fc.nat({ max: 1000 }),
  amount: fc.integer({ min: 1, max: 9_999_999_999_999 }),
  mask: fc.nat(),
});

function memberPair(log: LogBuilder, a: number, b: number): [string, string] {
  const members = Object.keys(log.state.members);
  const from = members[a % members.length] as string;
  const others = members.filter((m) => m !== from);
  return [from, others[b % others.length] as string];
}

describe('balance properties (section 9)', () => {
  it('P12: balances sum to 0 after any event sequence, and the transfers settle them', () => {
    fc.assert(
      fc.property(steps(), (program) => {
        runProgram(program, (state) => {
          const balances = computeBalances(everyExpense(state));
          expectZeroSum([...balances.values()]);
          expect([...balances.keys()].sort()).toEqual(Object.keys(state.members).sort());
          const after = applyTransfers(balances, simplifyDebts(balances));
          for (const v of after.values()) expect(v).toBe(0);
        });
      }),
      fcParams({ numRuns: Math.max(20, Math.floor(fcParams().numRuns! / 4)) }),
    );
  });

  it('P14: a settlement of x changes from by +x, to by -x, others by 0', () => {
    fc.assert(
      fc.property(steps(12), tail, (program, t) => {
        const log = runProgram(program);
        const before = computeBalances(everyExpense(log.state));
        const [from, to] = memberPair(log, t.a, t.b);
        log.add(fresh(), body('settlement.created', settlementPayload(from, to, t.amount)));
        const after = computeBalances(everyExpense(log.state));
        for (const [id, value] of before) {
          const delta = BigInt(after.get(id) as number) - BigInt(value);
          expect(delta).toBe(id === from ? BigInt(t.amount) : id === to ? -BigInt(t.amount) : 0n);
        }
        expect(after).toEqual(applyTransfers(before, [{ from, to, amount: t.amount }]));
      }),
      fcParams(),
    );
  });

  it('P13: an expense plus its mirror refund leaves all balances unchanged', () => {
    fc.assert(
      fc.property(steps(12), tail, (program, t) => {
        const log = runProgram(program);
        const before = computeBalances(everyExpense(log.state));
        const members = Object.keys(log.state.members);
        const [payer] = memberPair(log, t.a, t.b);
        const picked = members.filter((_, i) => (t.mask >> i) & 1);
        const ids = picked.length > 0 ? picked : [payer];
        const parts = allocate(
          t.amount,
          ids,
          ids.map(() => 1),
        );
        const shares = ids.map((id, i): [string, number] => [id, parts[i] as number]);
        log.add(fresh(), body('expense.created', expensePayload(t.amount, payer, shares)));
        const mirror = shares.map(([id, v]): [string, number] => [id, -v || 0]);
        log.add(fresh(), body('expense.created', expensePayload(-t.amount, payer, mirror)));
        expect(computeBalances(everyExpense(log.state))).toEqual(before);
      }),
      fcParams(),
    );
  });
});
