import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyTransfers, BalanceError, checkOverpayment, type Transfer } from '../../src/index';
import { zeroSumBalances } from '../support/arbitraries';
import { balanceMap, balancesOf } from '../support/balances';
import { fcParams } from '../support/fc-config';
import { expectZeroSum } from '../support/properties';

function expectCode(fn: () => unknown, code: string): void {
  expect(fn).toThrow(BalanceError);
  expect(fn).toThrow(`${code}:`);
}

describe('applyTransfers', () => {
  it('from goes up, to goes down; partial and over-payments are allowed', () => {
    const b = balancesOf({ C: -1000, A: 1000, B: 0 });
    expect([...applyTransfers(b, [{ from: 'C', to: 'A', amount: 400 }])]).toEqual([
      ['A', 600],
      ['B', 0],
      ['C', -600],
    ]);
    expect(applyTransfers(b, [{ from: 'C', to: 'A', amount: 1500 }])).toEqual(
      balancesOf({ A: -500, B: 0, C: 500 }),
    );
  });

  it('does not change the input and accepts an empty list', () => {
    const b = balancesOf({ A: 5, B: -5 });
    const out = applyTransfers(b, []);
    expect(out).toEqual(b);
    expect(out).not.toBe(b);
    applyTransfers(b, [{ from: 'B', to: 'A', amount: 5 }]);
    expect(b).toEqual(balancesOf({ A: 5, B: -5 }));
  });

  it('rejects invalid transfers', () => {
    const b = balancesOf({ A: 5, B: -5 });
    const bad: Transfer[] = [
      { from: 'B', to: 'A', amount: 0 },
      { from: 'B', to: 'A', amount: -1 },
      { from: 'B', to: 'A', amount: 1.5 },
      { from: 'B', to: 'A', amount: 2 ** 53 },
      { from: 'A', to: 'A', amount: 1 },
      { from: 'X', to: 'A', amount: 1 },
      { from: 'B', to: 'X', amount: 1 },
    ];
    for (const t of bad) expectCode(() => applyTransfers(b, [t]), 'TRANSFER_INVALID');
  });

  it('rejects invalid balances and results outside the safe range', () => {
    expectCode(() => applyTransfers(balancesOf({ A: 1 }), []), 'BALANCE_SUM_NOT_ZERO');
    expectCode(() => applyTransfers(balancesOf({ A: 0.5, B: -0.5 }), []), 'BALANCE_NOT_INTEGER');
    const max = Number.MAX_SAFE_INTEGER;
    const edge = balancesOf({ A: max, B: -max });
    expectCode(
      () => applyTransfers(edge, [{ from: 'A', to: 'B', amount: 1 }]),
      'BALANCE_OUT_OF_RANGE',
    );
  });

  it('keeps the sum at 0 for any valid payments', () => {
    const input = zeroSumBalances
      .filter((e) => e.length >= 2)
      .chain((entries) =>
        fc.tuple(
          fc.constant(entries),
          fc.array(
            fc.record({
              from: fc.nat({ max: entries.length - 1 }),
              step: fc.integer({ min: 1, max: entries.length - 1 }),
              amount: fc.integer({ min: 1, max: 1_000_000 }),
            }),
            { maxLength: 6 },
          ),
        ),
      );
    fc.assert(
      fc.property(input, ([entries, raw]) => {
        const ids = entries.map((e) => e.id);
        const transfers = raw.map((r) => ({
          from: ids[r.from] as string,
          to: ids[(r.from + r.step) % ids.length] as string,
          amount: r.amount,
        }));
        expectZeroSum([...applyTransfers(balanceMap(entries), transfers).values()]);
      }),
      fcParams(),
    );
  });
});

describe('checkOverpayment', () => {
  const b = balancesOf({ A: 1000, B: -600, C: -400 });

  it('no warning at or below both balances', () => {
    expect(checkOverpayment(b, { from: 'B', to: 'A', amount: 600 })).toEqual({
      fromOverpays: false,
      toOverpaid: false,
    });
    // Exactly what the payee is owed is not an over-payment for the payee.
    expect(checkOverpayment(b, { from: 'B', to: 'A', amount: 1000 })).toEqual({
      fromOverpays: true,
      toOverpaid: false,
    });
  });

  it('warns when the payer pays more than it owes, or the payee gets more than it is owed', () => {
    expect(checkOverpayment(b, { from: 'B', to: 'A', amount: 601 })).toEqual({
      fromOverpays: true,
      toOverpaid: false,
    });
    expect(checkOverpayment(b, { from: 'B', to: 'C', amount: 1 })).toEqual({
      fromOverpays: false,
      toOverpaid: true,
    });
  });

  it('rejects a non-positive amount', () => {
    expectCode(() => checkOverpayment(b, { from: 'B', to: 'A', amount: 0 }), 'TRANSFER_INVALID');
  });
});
