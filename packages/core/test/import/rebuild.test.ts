import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { rebuildExpense, rebuildTransfer, type RebuiltLines } from '../../src/index';
import { fcParams } from '../support/fc-config';

function lines(cost: number, nets: number[]): RebuiltLines {
  const r = rebuildExpense(cost, nets);
  if (r.kind !== 'lines') throw new Error(r.reason);
  return r;
}

function sum(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

describe('rebuildExpense', () => {
  it('one payer: paid is the cost, owed is cost minus net', () => {
    expect(lines(6000, [4000, -2000, -2000])).toEqual({
      kind: 'lines',
      amount: 6000,
      paid: [6000, 0, 0],
      owed: [2000, 2000, 2000],
      adjusted: false,
    });
  });

  it('one payer who owes nothing', () => {
    expect(lines(3000, [3000, -3000])).toMatchObject({ paid: [3000, 0], owed: [0, 3000] });
  });

  it('several payers: the extra is owed in proportion to each positive net', () => {
    // Cost 150, nets +40 and +10: extra 100 split 80 and 20.
    expect(lines(15000, [-5000, 4000, 1000])).toMatchObject({
      amount: 15000,
      paid: [0, 12000, 3000],
      owed: [5000, 8000, 2000],
    });
  });

  it('extra with a remainder goes by largest remainder, ties to the first column', () => {
    const r = lines(10, [-2, 1, 1]);
    expect(r.paid).toEqual([0, 5, 5]);
    const odd = lines(11, [-2, 1, 1]);
    expect(odd.paid).toEqual([0, 6, 5]);
  });

  it('a refund (negative cost) mirrors the rule', () => {
    expect(lines(-3000, [-2000, 1000, 1000])).toEqual({
      kind: 'lines',
      amount: -3000,
      paid: [-3000, 0, 0],
      owed: [-1000, -1000, -1000],
      adjusted: false,
    });
  });

  it('a cost below the positive nets raises the amount to them', () => {
    expect(lines(500, [1000, -1000])).toEqual({
      kind: 'lines',
      amount: 1000,
      paid: [1000, 0],
      owed: [0, 1000],
      adjusted: true,
    });
    expect(lines(0, [1000, -1000]).adjusted).toBe(true);
  });

  it('skips rows that change no balance', () => {
    expect(rebuildExpense(1200, [0, 0, 0])).toEqual({ kind: 'none', reason: 'ZERO_NET' });
    expect(rebuildExpense(0, [0, 0])).toEqual({ kind: 'none', reason: 'ZERO_COST' });
  });

  it('reproduces every net exactly, with sums equal and no mixed signs', () => {
    const nets = fc
      .array(fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }), {
        minLength: 1,
        maxLength: 12,
      })
      .map((values) => [...values, 0 - sum(values)]);
    fc.assert(
      fc.property(nets, fc.integer({ min: -3_000_000_000, max: 3_000_000_000 }), (n, cost) => {
        const r = rebuildExpense(cost, n);
        // Nothing to rebuild only when every net is 0.
        expect(r.kind !== 'none' || n.every((v) => v === 0)).toBe(true);
        if (r.kind === 'none') return;
        n.forEach((v, i) => expect((r.paid[i] as number) - (r.owed[i] as number)).toBe(v));
        expect(sum(r.paid)).toBe(r.amount);
        expect(sum(r.owed)).toBe(r.amount);
        for (const v of [...r.paid, ...r.owed]) {
          expect(v === 0 || v > 0 === r.amount > 0).toBe(true);
        }
        const positive = sum(n.map((v) => Math.max(0, cost < 0 ? -v : v)));
        expect(r.adjusted).toBe(Math.abs(cost) < positive);
        // Without an adjustment the amount is the cost.
        expect(r.adjusted || Object.is(r.amount, cost === 0 ? 0 : cost)).toBe(true);
      }),
      fcParams(),
    );
  });
});

describe('rebuildTransfer', () => {
  it('finds the payer and the receiver of a clean payment', () => {
    expect(rebuildTransfer([-300, 300, 0])).toEqual({
      kind: 'transfer',
      from: 1,
      to: 0,
      amount: 300,
    });
  });

  it('refuses rows that are not a transfer between two members', () => {
    expect(rebuildTransfer([0, 0])).toBeNull();
    expect(rebuildTransfer([100, -50, -50])).toBeNull();
    expect(rebuildTransfer([50, 50, -100])).toBeNull();
    expect(rebuildTransfer([100, -90])).toBeNull();
  });
});
