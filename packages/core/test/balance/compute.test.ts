import { describe, expect, it } from 'vitest';
import {
  everyExpense,
  BalanceError,
  checkOverpayment,
  computeBalances,
  simplifyDebts,
  type ExpenseRecord,
  type ProjectionState,
} from '../../src/index';
import { toBalances } from '../../src/balance';
import {
  body,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  settlementPayload,
  uid,
  type LogBuilder,
} from '../projection/builders';
import { expectZeroSum } from '../support/properties';

const CARL = uid(KIND.member, 3);

/** Group with Ana (A), Ben (B), Carl (C). IDs sort A < B < C. */
function threeMembers(): { log: LogBuilder; a: string; b: string; c: string } {
  const { log, ana, ben } = flatGroup();
  log.add(CARL, body('member.added', memberPayload('Carl')));
  return { log, a: ana, b: ben, c: CARL };
}

let entityCounter = 0;
function newEntity(): string {
  entityCounter += 1;
  return uid(KIND.entity, 50_000 + entityCounter);
}

function equalShares(amount: number, ids: readonly string[]): [string, number][] {
  const q = Math.trunc(amount / ids.length);
  return ids.map((id, i) => [id, i === 0 ? amount - q * (ids.length - 1) : q]);
}

function addExpense(log: LogBuilder, amount: number, payer: string, ids: readonly string[]) {
  const id = newEntity();
  log.add(id, body('expense.created', expensePayload(amount, payer, equalShares(amount, ids))));
  return id;
}

function addSettlement(log: LogBuilder, from: string, to: string, amount: number) {
  const id = newEntity();
  log.add(id, body('settlement.created', settlementPayload(from, to, amount)));
  return id;
}

function values(state: ProjectionState, ids: readonly string[]): number[] {
  const balances = computeBalances(everyExpense(state));
  return ids.map((id) => balances.get(id) as number);
}

describe('section 5.3 worked example', () => {
  it('matches every step, including the partial and the over-payment', () => {
    const { log, a, b, c } = threeMembers();
    const ids = [a, b, c];
    expect(values(log.state, ids)).toEqual([0, 0, 0]);

    addExpense(log, 9000, a, ids); // E1
    expect(values(log.state, ids)).toEqual([6000, -3000, -3000]);

    addExpense(log, 6000, b, [a, b]); // E2
    expect(values(log.state, ids)).toEqual([3000, 0, -3000]);

    expect(
      checkOverpayment(computeBalances(everyExpense(log.state)), { from: c, to: a, amount: 2000 }),
    ).toEqual({
      fromOverpays: false,
      toOverpaid: false,
    });
    addSettlement(log, c, a, 2000); // S1, partial
    expect(values(log.state, ids)).toEqual([1000, 0, -1000]);

    expect(
      checkOverpayment(computeBalances(everyExpense(log.state)), { from: c, to: a, amount: 1500 }),
    ).toEqual({
      fromOverpays: true,
      toOverpaid: true,
    });
    addSettlement(log, c, a, 1500); // S2, over-payment by 5.00
    expect(values(log.state, ids)).toEqual([-500, 0, 500]);

    expect(simplifyDebts(computeBalances(everyExpense(log.state)))).toEqual([
      { from: a, to: c, amount: 500 },
    ]);
  });
});

describe('section 2.5 multiple payers', () => {
  it('A paid 60.00 and B 30.00 of 90.00 split equally: +3000, 0, -3000', () => {
    const { log, a, b, c } = threeMembers();
    const payload = expensePayload(9000, a, equalShares(9000, [a, b, c]), {
      payers: [
        { member_id: a, amount: 6000, base_amount: 6000 },
        { member_id: b, amount: 3000, base_amount: 3000 },
      ],
    });
    log.add(newEntity(), body('expense.created', payload));
    expect(values(log.state, [a, b, c])).toEqual([3000, 0, -3000]);
  });
});

describe('computeBalances', () => {
  it('an empty group, and members with no records, have balance 0', () => {
    const { log, a, b, c } = threeMembers();
    const balances = computeBalances(everyExpense(log.state));
    expect([...balances]).toEqual([
      [a, 0],
      [b, 0],
      [c, 0],
    ]);
  });

  it('returns members in ID order whatever the insertion order', () => {
    const { log, a, b, c } = threeMembers();
    const reversed: ProjectionState = {
      ...log.state,
      members: Object.fromEntries(Object.entries(log.state.members).reverse()),
    };
    expect([...computeBalances(everyExpense(reversed)).keys()]).toEqual([a, b, c]);
  });

  it('a refund is a negative expense; a mirror refund cancels the original (P13)', () => {
    const { log, a, b, c } = threeMembers();
    const ids = [a, b, c];
    addExpense(log, 1000, a, ids);
    const before = values(log.state, ids);
    addExpense(log, 9001, b, ids);
    addExpense(log, -9001, b, ids);
    expect(values(log.state, ids)).toEqual(before);

    // A refund alone: B received 30.00 back for A and C, so B owes it to them.
    addExpense(log, -3000, b, [a, c]);
    expect(values(log.state, ids)).toEqual([
      before[0]! + 1500,
      before[1]! - 3000,
      before[2]! + 1500,
    ]);
  });

  it('deleted expenses and settlements do not count; restored ones count again', () => {
    const { log, ana: a, ben: b } = flatGroup();
    const e = addExpense(log, 1000, a, [a, b]);
    const s = addSettlement(log, b, a, 200);
    expect(values(log.state, [a, b])).toEqual([300, -300]);
    log.add(e, body('expense.deleted'));
    expect(values(log.state, [a, b])).toEqual([-200, 200]);
    log.add(s, body('settlement.deleted'));
    expect(values(log.state, [a, b])).toEqual([0, 0]);
    log.add(e, body('expense.restored'));
    log.add(s, body('settlement.restored'));
    expect(values(log.state, [a, b])).toEqual([300, -300]);
  });

  it('archived members and members outside their active period keep their balance', () => {
    const { log, ana: a, ben: b } = flatGroup();
    const dan = uid(KIND.member, 4);
    log.add(
      dan,
      body('member.added', {
        name: 'Dan',
        periods: [{ join_date: '2025-01-01', leave_date: '2025-06-30' }],
        payment_handles: [],
      }),
    );
    addExpense(log, 900, a, [a, b, dan]);
    log.add(b, body('member.archived', { reason: 'manual' }));
    expect(values(log.state, [a, b, dan])).toEqual([600, -300, -300]);
    expect(simplifyDebts(computeBalances(everyExpense(log.state)))).toEqual([
      { from: b, to: a, amount: 300 },
      { from: dan, to: a, amount: 300 },
    ]);
  });

  it('uses base amounts for foreign expenses and settlements', () => {
    const { log, ana: a, ben: b } = flatGroup();
    const payload = expensePayload(1000, a, equalShares(1000, [a, b]), {
      currency: 'USD',
      rate: '0.9',
      rate_source: 'manual',
      base_amount: 900,
      payers: [{ member_id: a, amount: 1000, base_amount: 900 }],
      shares: [
        { member_id: a, amount: 500, base_amount: 450 },
        { member_id: b, amount: 500, base_amount: 450 },
      ],
    });
    log.add(newEntity(), body('expense.created', payload));
    expect(values(log.state, [a, b])).toEqual([450, -450]);

    const settlement = { ...settlementPayload(b, a, 500), currency: 'USD', rate: '0.9' };
    log.add(newEntity(), body('settlement.created', { ...settlement, base_amount: 450 }));
    expect(values(log.state, [a, b])).toEqual([0, 0]);
  });

  it('a confirmed rate changes the balance through the new base amounts', () => {
    const { log, ana: a, ben: b } = flatGroup();
    const e = newEntity();
    const payload = expensePayload(100, a, [
      [a, 50],
      [b, 50],
    ]);
    log.add(
      e,
      body('expense.created', {
        ...payload,
        currency: 'USD',
        rate: '2',
        rate_source: 'provisional',
        base_amount: 200,
        payers: [{ member_id: a, amount: 100, base_amount: 200 }],
        shares: [
          { member_id: a, amount: 50, base_amount: 100 },
          { member_id: b, amount: 50, base_amount: 100 },
        ],
      }),
    );
    expect(values(log.state, [a, b])).toEqual([100, -100]);
    log.add(
      e,
      body('expense.rate_confirmed', {
        rate: '3',
        base_amount: 300,
        payers: [{ member_id: a, base_amount: 300 }],
        shares: [
          { member_id: a, base_amount: 150 },
          { member_id: b, base_amount: 150 },
        ],
      }),
    );
    expect(values(log.state, [a, b])).toEqual([150, -150]);
  });

  it('sums exactly with large amounts', () => {
    const { log, ana: a, ben: b } = flatGroup();
    const big = 9_999_999_999_999;
    for (let i = 0; i < 3; i += 1) addExpense(log, big, a, [b]);
    const balances = computeBalances(everyExpense(log.state));
    expect([balances.get(a), balances.get(b)]).toEqual([3 * big, -3 * big]);
    expectZeroSum([...balances.values()]);
  });

  it('throws BALANCE_INVARIANT when the state breaks the zero sum', () => {
    const { log, ana: a, ben: b } = flatGroup();
    const e = addExpense(log, 1000, a, [a, b]);
    const record = log.state.expenses[e] as ExpenseRecord;
    const broken: ExpenseRecord = {
      ...record,
      data: { ...record.data, payers: record.data.payers.map((p) => ({ ...p, base_amount: 999 })) },
    };
    const state = { ...log.state, expenses: { ...log.state.expenses, [e]: broken } };
    expect(() => computeBalances(everyExpense(state))).toThrow(BalanceError);
    expect(() => computeBalances(everyExpense(state))).toThrow(
      'BALANCE_INVARIANT: balances sum to -1, not 0',
    );
  });
});

describe('toBalances range check', () => {
  it('refuses 2^53, a value that Number holds exactly but is not a safe integer', () => {
    const big = 2n ** 53n;
    expect(() =>
      toBalances(
        new Map([
          ['A', big],
          ['B', -big],
        ]),
      ),
    ).toThrow(/BALANCE_OUT_OF_RANGE/);
    const safe = 2n ** 53n - 1n;
    expect(
      toBalances(
        new Map([
          ['A', safe],
          ['B', -safe],
        ]),
      ),
    ).toEqual(
      new Map([
        ['A', Number(safe)],
        ['B', -Number(safe)],
      ]),
    );
  });
});
