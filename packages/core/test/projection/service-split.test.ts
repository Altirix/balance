import fc from 'fast-check';
import type { StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  isOpenReceipt,
  project,
  receiptFees,
  type ProjectionState,
} from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  uid,
  type LogBuilder,
} from './builders';
import { runProgram, steps } from './program';
import * as ref from './reference/index';
import { codeOfFor } from '../support/errors';

/*
 * The service split of a receipt in the fold (I26, 04 Algorithms 3.16). Old receipts fold as
 * before, both folds give the same shares for each rule, the fee payer may have no item, taps keep
 * the rule, and both folds refuse a fee payer who is not a member of the group.
 */

const E = uid(KIND.entity, 710);
const PIZZA = uid(KIND.item, 21);
const SALAD = uid(KIND.item, 22);
const CLEO = uid(KIND.member, 3);
const STRANGER = uid(KIND.member, 99);

const codeOf = codeOfFor();

/** Ana had 30.00, Ben had 10.00, and the fee is 4.00. */
function receipt(
  ana: string,
  ben: string,
  shares: readonly (readonly [string, number])[],
  rule: Record<string, unknown> | null,
  benAssigned = true,
) {
  return expensePayload(4400, ana, benAssigned ? shares : [[ana, 4400]], {
    split: {
      method: 'item',
      inputs: {
        items: [
          { item_id: PIZZA, price: 3000, assignees: [{ member_id: ana, weight: 1 }] },
          {
            item_id: SALAD,
            price: 1000,
            assignees: benAssigned ? [{ member_id: ben, weight: 1 }] : [],
          },
        ],
        discount: 0,
        tax: 0,
        tax_included: false,
        service: 400,
        ...(rule === null ? {} : { service_split: rule }),
        tip: 0,
      },
    },
  });
}

function withCleo(): { log: LogBuilder; ana: string; ben: string } {
  const group = flatGroup();
  group.log.add(CLEO, body('member.added', memberPayload('Cleo')), { author: group.ana });
  return group;
}

function sharesOf(state: ProjectionState) {
  return state.expenses[E]?.data.shares.map((s) => [s.member_id, s.amount]);
}

function sameAsReference(events: readonly StoredEvent[]): void {
  expect(project(events)).toEqual(ref.project(events));
}

describe('service split in the fold (I26)', () => {
  it('an absent rule and the proportional rule fold to the same shares', () => {
    const plain = flatGroup();
    const shares = [
      [plain.ana, 3300],
      [plain.ben, 1100],
    ] as const;
    plain.log.add(E, body('expense.created', receipt(plain.ana, plain.ben, shares, null)));
    const named = flatGroup();
    named.log.add(
      E,
      body('expense.created', receipt(named.ana, named.ben, shares, { mode: 'proportional' })),
    );
    expect(sharesOf(named.log.state)).toEqual(sharesOf(plain.log.state));
    expect([...computeBalances(named.log.state)]).toEqual([...computeBalances(plain.log.state)]);
    sameAsReference(named.log.events);
  });

  it('equal: 2.00 each on top of the items', () => {
    const { log, ana, ben } = flatGroup();
    const shares = [
      [ana, 3200],
      [ben, 1200],
    ] as const;
    log.add(E, body('expense.created', receipt(ana, ben, shares, { mode: 'equal' })));
    expect(sharesOf(log.state)).toEqual(shares);
    sameAsReference(log.events);
  });

  it('one person: a member with no item gets a share line with the whole fee', () => {
    const { log, ana, ben } = withCleo();
    const shares = [
      [ana, 3000],
      [ben, 1000],
      [CLEO, 400],
    ] as const;
    const rule = { mode: 'member', member_id: CLEO };
    log.add(E, body('expense.created', receipt(ana, ben, shares, rule)));
    expect(sharesOf(log.state)).toEqual(shares);
    expect(computeBalances(log.state).get(CLEO)).toBe(-400);
    sameAsReference(log.events);
  });

  it('refuses stored shares that ignore the rule', () => {
    const { log, ana, ben } = flatGroup();
    const proportional = [
      [ana, 3300],
      [ben, 1100],
    ] as const;
    const event = clientEvent(
      log.state,
      E,
      body('expense.created', receipt(ana, ben, proportional, { mode: 'equal' })),
    );
    const stored = log.stamp(event);
    expect(codeOf(() => project([...log.events, stored]))).toBe('INVARIANT_VIOLATION');
    expect(codeOf(() => ref.project([...log.events, stored]))).toBe('INVARIANT_VIOLATION');
  });

  it('both folds refuse a fee payer who is not a member of the group', () => {
    const { log, ana, ben } = flatGroup();
    const shares = [
      [ana, 3000],
      [ben, 1000],
      [STRANGER, 400],
    ] as const;
    const rule = { mode: 'member', member_id: STRANGER };
    const event = clientEvent(
      log.state,
      E,
      body('expense.created', receipt(ana, ben, shares, rule)),
    );
    const stored = log.stamp(event);
    const mine = codeOf(() => project([...log.events, stored]));
    expect(mine).toBe('UNKNOWN_REFERENCE');
    expect(codeOf(() => ref.project([...log.events, stored]))).toBe(mine);
  });

  it('keeps the rule through taps, and the equal fee follows who has items', () => {
    const { log, ana, ben } = withCleo();
    // Open receipt: the salad has no member yet, so the shares are the payer line.
    log.add(E, body('expense.created', receipt(ana, ben, [], { mode: 'equal' }, false)));
    const split = log.state.expenses[E]?.data.split;
    expect(split !== undefined && isOpenReceipt(split)).toBe(true);
    log.add(
      E,
      body('expense.items_assigned', {
        assignments: [
          { item_id: SALAD, member_id: ben, weight: 1 },
          { item_id: SALAD, member_id: CLEO, weight: 1 },
        ],
      }),
    );
    // Ana 30.00, Ben 5.00, Cleo 5.00. The fee 4.00 over three: 1.34 to Ana (lowest ID), 1.33 each.
    expect(sharesOf(log.state)).toEqual([
      [ana, 3134],
      [ben, 633],
      [CLEO, 633],
    ]);
    const after = log.state.expenses[E]?.data.split;
    expect(after?.method === 'item' && after.inputs.service_split).toEqual({ mode: 'equal' });
    sameAsReference(log.events);
  });

  it('random programs make counted receipts with each rule and named fees, and both folds agree', () => {
    const seen = { equal: 0, member: 0, named: 0 };
    for (const program of fc.sample(steps(40), { numRuns: 80, seed: 26 })) {
      const log = runProgram(program);
      for (const e of Object.values(log.state.expenses)) {
        const split = e.data.split;
        if (split.method !== 'item' || isOpenReceipt(split)) continue;
        if (split.inputs.fees !== undefined) seen.named += 1;
        for (const { split: rule } of receiptFees(split.inputs)) {
          if (rule.mode === 'equal' || rule.mode === 'member') seen[rule.mode] += 1;
        }
      }
      sameAsReference(log.events);
    }
    expect(seen.equal).toBeGreaterThan(2);
    expect(seen.member).toBeGreaterThan(2);
    expect(seen.named).toBeGreaterThan(2);
  });
});
