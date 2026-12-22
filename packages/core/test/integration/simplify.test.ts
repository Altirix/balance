import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  computeBalances,
  exactTransfers,
  greedyTransfers,
  project,
  simplifyDebts,
  type SimplifyOptions,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import { GROUP_ID } from '../projection/builders';
import { bruteForceMaxZeroSumGroups } from '../support/balances';
import { fcParams } from '../support/fc-config';
import { groupHistory, HistoryBuilder } from '../support/group-history';
import { addSettlement, balanceEntries } from './helpers';

const options: fc.Arbitrary<SimplifyOptions> = fc.oneof(
  fc.constant({}),
  fc.integer({ min: 0, max: 20 }).map((maxExactMembers) => ({ maxExactMembers })),
);

describe('whole-group history: simplification', () => {
  it('P15 settling every suggested transfer with real settlement events zeroes all balances', () => {
    fc.assert(
      fc.property(groupHistory, options, (h, opts) => {
        const transfers = simplifyDebts(computeBalances(everyExpense(h.state)), opts);
        const builder = HistoryBuilder.resume(h.events);
        for (const t of transfers) addSettlement(builder, t.from, t.to, t.amount);
        const settled = project(builder.events, GROUP_ID);
        expect(validateStateInvariants(settled)).toEqual([]);
        for (const [, value] of computeBalances(everyExpense(settled))) expect(value).toBe(0);
        expect(simplifyDebts(computeBalances(everyExpense(settled)))).toEqual([]);
      }),
      fcParams(),
    );
  });

  it('P16, P17, P18 transfer count is at most n - 1, exact is at most greedy, and exact is minimal', () => {
    fc.assert(
      fc.property(groupHistory, options, (h, opts) => {
        const balances = computeBalances(everyExpense(h.state));
        const values = [...balances.values()].filter((v) => v !== 0);
        const n = values.length;
        const bound = Math.max(0, n - 1);
        const exact = exactTransfers(balances);
        const greedy = greedyTransfers(balances);
        const chosen = simplifyDebts(balances, opts);
        expect(exact.length).toBeLessThanOrEqual(bound);
        expect(greedy.length).toBeLessThanOrEqual(bound);
        expect(chosen.length).toBeLessThanOrEqual(bound);
        expect(exact.length).toBeLessThanOrEqual(greedy.length);
        // Small groups: the exact plan is optimal, checked by brute force.
        expect(n > 7 || exact.length === n - bruteForceMaxZeroSumGroups(values)).toBe(true);
        // Every transfer is between members who really owe and are owed.
        for (const t of chosen) {
          expect(t.amount).toBeGreaterThan(0);
          expect(balances.get(t.from)).toBeLessThan(0);
          expect(balances.get(t.to)).toBeGreaterThan(0);
        }
      }),
      fcParams(),
    );
  });

  it('after a partial settlement the remaining transfers still settle the group', () => {
    fc.assert(
      fc.property(groupHistory, fc.nat(), fc.integer({ min: 1, max: 99 }), (h, pick, frac) => {
        const before = balanceEntries(h.state);
        const debtors = before.filter(([, v]) => v < 0);
        const creditors = before.filter(([, v]) => v > 0);
        fc.pre(debtors.length > 0 && creditors.length > 0);
        const [from, owed] = debtors[pick % debtors.length] as [string, number];
        const [to, due] = creditors[pick % creditors.length] as [string, number];
        const x = Math.max(1, Math.floor((Math.min(-owed, due) * frac) / 100));
        const builder = HistoryBuilder.resume(h.events);
        addSettlement(builder, from, to, x);
        const rest = simplifyDebts(computeBalances(everyExpense(builder.state)));
        for (const t of rest) addSettlement(builder, t.from, t.to, t.amount);
        for (const [, value] of computeBalances(everyExpense(builder.state))) expect(value).toBe(0);
      }),
      fcParams(),
    );
  });
});
