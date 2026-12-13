import type { Split } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { validateSplitInvariants } from '../../src/index';

function percent(values: readonly number[]): Split {
  return {
    method: 'percent',
    inputs: {
      participants: values.map((basis_points, i) => ({ member_id: `m${i}`, basis_points })),
    },
  } as unknown as Split;
}

function weight(values: readonly number[]): Split {
  return {
    method: 'weight',
    inputs: {
      participants: values.map((thousandths, i) => ({ member_id: `m${i}`, thousandths })),
    },
  } as unknown as Split;
}

describe('validateSplitInvariants I15 ranges', () => {
  it('accepts percents 0 to 10000 that sum to 10000', () => {
    expect(validateSplitInvariants(percent([0, 10000]))).toEqual([]);
    expect(validateSplitInvariants(percent([4000, 6000]))).toEqual([]);
  });

  it('rejects a percent below 0 or above 10000, even when the sum is 10000', () => {
    const out = validateSplitInvariants(percent([12000, -2000]));
    expect(out.map((v) => v.invariant)).toEqual(['I15', 'I15']);
    expect(validateSplitInvariants(percent([5000.5, 4999.5])).length).toBe(2);
  });

  it('accepts weights of 0 or more with sum above 0', () => {
    expect(validateSplitInvariants(weight([0, 1500]))).toEqual([]);
  });

  it('rejects a negative weight, even when the sum is above 0', () => {
    const out = validateSplitInvariants(weight([3000, -1000]));
    expect(out).toEqual([
      { invariant: 'I15', message: 'weight of m1 is not an integer 0 or more' },
    ]);
  });
});

function exact(amounts: readonly number[]): Split {
  return {
    method: 'exact',
    inputs: { participants: amounts.map((amount, i) => ({ member_id: `m${i}`, amount })) },
  } as unknown as Split;
}

describe('validateSplitInvariants I04 exact sum', () => {
  it('accepts exact inputs that sum to the amount', () => {
    expect(validateSplitInvariants(exact([300, 700]), 1000)).toEqual([]);
  });

  it('rejects exact inputs that do not sum to the amount, and names both', () => {
    expect(validateSplitInvariants(exact([300, 600]), 1000)).toEqual([
      { invariant: 'I04', message: 'exact inputs sum to 900, not 1000' },
    ]);
  });

  it('does not check the sum without an amount', () => {
    expect(validateSplitInvariants(exact([300, 600]))).toEqual([]);
  });
});
