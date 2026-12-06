import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MONEY_MAX_ABS, MoneyError, allocate, compareMemberIds } from '../../src/index';

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof MoneyError) return error.code;
    throw error;
  }
  return undefined;
}

const ABC = ['A', 'B', 'C'];

describe('spec worked examples (section 2.4)', () => {
  it.each<[string, number, string[], number[], number[]]>([
    ['1 USD equal', 10000, ABC, [1, 1, 1], [3334, 3333, 3333]],
    ['2 JPY equal', 1000, ABC, [1, 1, 1], [334, 333, 333]],
    ['3 KWD equal', 10000, ABC, [1, 1, 1], [3334, 3333, 3333]],
    ['4 GBP percent', 125000, ['A', 'B'], [4000, 6000], [50000, 75000]],
    ['5 GBP percent', 125001, ['A', 'B'], [4000, 6000], [50000, 75001]],
    ['6 EUR percent', 9999, ABC, [5000, 2500, 2500], [4999, 2500, 2500]],
    ['7 EUR weight', 10000, ABC, [2000, 1000, 1000], [5000, 2500, 2500]],
    ['9 USD refund', -10000, ABC, [1, 1, 1], [-3334, -3333, -3333]],
    ['2.5 payers', 9001, ['A', 'B'], [1, 1], [4501, 4500]],
    ['3.3 discount', -500, ABC, [2050, 2775, 1800], [-155, -209, -136]],
    ['3.3 tax', 490, ABC, [2050, 2775, 1800], [152, 205, 133]],
    ['3.3 tip', 1200, ABC, [2050, 2775, 1800], [371, 503, 326]],
    ['4.4 base shares', 8571, ABC, [3334, 3333, 3333], [2857, 2857, 2857]],
    ['4.5 provisional', 8600, ABC, [3334, 3333, 3333], [2867, 2867, 2866]],
  ])('example %s', (_name, total, members, weights, expected) => {
    expect(allocate(total, members, weights)).toEqual(expected);
  });
});

describe('allocate rules', () => {
  it('breaks ties by member ID, not by input position', () => {
    expect(allocate(100, ['C', 'B', 'A'], [1, 1, 1])).toEqual([33, 33, 34]);
    expect(allocate(2, ['m3', 'm1', 'm2'], [1, 1, 1])).toEqual([0, 1, 1]);
  });

  it('gives 0 to a zero weight, even with leftover', () => {
    expect(allocate(1, ['A', 'B'], [0, 1])).toEqual([0, 1]);
    expect(allocate(10, ['A', 'B', 'C'], [0, 1, 1])).toEqual([0, 5, 5]);
  });

  it('allocates a zero total', () => {
    expect(allocate(0, ABC, [1, 2, 3])).toEqual([0, 0, 0]);
    expect(allocate(0, ABC, [1, 2, 3]).every((v) => Object.is(v, 0))).toBe(true);
  });

  it('never returns negative zero for negative totals', () => {
    const result = allocate(-1, ABC, [1, 1, 1]);
    expect(result).toEqual([-1, 0, 0]);
    expect(Object.is(result[1], 0)).toBe(true);
  });

  it('handles extreme values exactly', () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(allocate(max, ['A', 'B'], [max, max])).toEqual([(max + 1) / 2, (max - 1) / 2]);
    expect(allocate(-max, ['A'], [7])).toEqual([-max]);
  });

  it.each<[string, () => unknown]>([
    ['empty', () => allocate(1, [], [])],
    ['length mismatch', () => allocate(1, ['A'], [1, 1])],
    ['duplicate member', () => allocate(1, ['A', 'A'], [1, 1])],
    // The weight sum stays above 0, so only the sign check can refuse it.
    ['negative weight', () => allocate(1, ['A', 'B'], [2, -1])],
    ['fractional weight', () => allocate(1, ['A', 'B'], [1, 0.5])],
    ['NaN weight', () => allocate(1, ['A'], [NaN])],
    ['unsafe weight', () => allocate(1, ['A'], [2 ** 53])],
    ['zero weight sum', () => allocate(1, ['A', 'B'], [0, 0])],
    ['fractional total', () => allocate(1.5, ['A'], [1])],
    ['unsafe total', () => allocate(2 ** 53, ['A'], [1])],
  ])('rejects %s with ALLOCATE_INVALID', (_name, fn) => {
    expect(codeOf(fn)).toBe('ALLOCATE_INVALID');
  });
});

describe('compareMemberIds', () => {
  it('orders ASCII byte-wise', () => {
    expect(compareMemberIds('A', 'B')).toBeLessThan(0);
    expect(compareMemberIds('B', 'a')).toBeLessThan(0);
    expect(compareMemberIds('a', 'ab')).toBeLessThan(0);
    expect(compareMemberIds('x', 'x')).toBe(0);
  });

  it('orders by UTF-8 bytes, not UTF-16 code units', () => {
    // U+FF21 is EF BC A1 in UTF-8. U+1F600 is F0 9F 98 80. UTF-16 order is the reverse.
    expect(compareMemberIds('Ａ', '\u{1F600}')).toBeLessThan(0);
    expect('Ａ' < '\u{1F600}').toBe(false);
  });

  it('property: matches a byte-wise compare of the UTF-8 encoding', () => {
    const encoder = new TextEncoder();
    const byteCompare = (a: string, b: string): number => {
      const x = encoder.encode(a);
      const y = encoder.encode(b);
      for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
        const diff = (x[i] as number) - (y[i] as number);
        if (diff !== 0) return diff;
      }
      return x.length - y.length;
    };
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme' }), fc.string({ unit: 'grapheme' }), (a, b) => {
        expect(Math.sign(compareMemberIds(a, b))).toBe(Math.sign(byteCompare(a, b)));
      }),
    );
  });
});

describe('compareMemberIds fast path (M5 security review, U1)', () => {
  /** The compare before the fast path: arrays of code points. */
  const codePointCompare = (a: string, b: string): number => {
    const x = Array.from(a, (ch) => ch.codePointAt(0) as number);
    const y = Array.from(b, (ch) => ch.codePointAt(0) as number);
    for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
      const diff = (x[i] as number) - (y[i] as number);
      if (diff !== 0) return diff;
    }
    return x.length - y.length;
  };

  it('keeps the exact order of the code point compare, lone surrogates included', () => {
    const unit = fc.oneof(
      fc.constantFrom('a', 'z', '\uffff', '\ud800', '\udbff', '\udc00', '\udfff', '\ue000'),
      fc.string({ unit: 'binary', maxLength: 1 }),
    );
    const text = fc.array(unit, { maxLength: 8 }).map((parts) => parts.join(''));
    fc.assert(
      fc.property(text, text, (a, b) => {
        expect(Math.sign(compareMemberIds(a, b))).toBe(Math.sign(codePointCompare(a, b)));
        expect(Math.sign(compareMemberIds(a + b, a))).toBe(Math.sign(codePointCompare(a + b, a)));
      }),
    );
  });

  it('takes the slow path when a shared high surrogate starts a pair', () => {
    // U+10FFFF against a lone U+DBFF then U+E000: UTF-16 units say less, code points say more.
    expect(compareMemberIds('\udbff\udfff', '\udbff\ue000')).toBeGreaterThan(0);
    expect(compareMemberIds('\udbff\ue000', '\udbff\udfff')).toBeLessThan(0);
  });
});

describe('allocate properties (section 9)', () => {
  const total = fc.integer({ min: -MONEY_MAX_ABS, max: MONEY_MAX_ABS });
  const weight = fc.oneof(
    fc.integer({ min: 0, max: 10 }),
    fc.integer({ min: 0, max: 10_000 }),
    fc.integer({ min: 0, max: 1_000_000_000 }),
    fc.integer({ min: 0, max: MONEY_MAX_ABS }),
  );
  const input = fc
    .uniqueArray(fc.string({ minLength: 1, maxLength: 8 }), { minLength: 1, maxLength: 25 })
    .chain((members) =>
      fc
        .array(weight, { minLength: members.length, maxLength: members.length })
        .filter((weights) => weights.some((w) => w > 0))
        .map((weights) => ({ members, weights })),
    );

  it('P1 sum: parts sum exactly to the total', () => {
    fc.assert(
      fc.property(total, input, (t, { members, weights }) => {
        const parts = allocate(t, members, weights);
        expect(parts.reduce((acc, p) => acc + BigInt(p), 0n)).toBe(BigInt(t));
        expect(parts.every((p) => Number.isSafeInteger(p))).toBe(true);
      }),
    );
  });

  it('P2 bound: each part is within 1 minor unit of its exact value', () => {
    fc.assert(
      fc.property(total, input, (t, { members, weights }) => {
        const parts = allocate(t, members, weights);
        const w = weights.reduce((acc, x) => acc + BigInt(x), 0n);
        parts.forEach((p, i) => {
          const diff = BigInt(p) * w - BigInt(t) * BigInt(weights[i] as number);
          expect((diff < 0n ? -diff : diff) < w).toBe(true);
        });
      }),
    );
  });

  it('P3 zero weight gives a zero part', () => {
    fc.assert(
      fc.property(total, input, (t, { members, weights }) => {
        const parts = allocate(t, members, weights);
        weights.forEach((w, i) => {
          if (w === 0) expect(parts[i]).toBe(0);
        });
      }),
    );
  });

  it('P4 sign mirror: allocate(-T) == -allocate(T)', () => {
    fc.assert(
      fc.property(total, input, (t, { members, weights }) => {
        const positive = allocate(t, members, weights);
        const negative = allocate(-t, members, weights);
        expect(negative).toEqual(positive.map((p) => (p === 0 ? 0 : -p)));
      }),
    );
  });

  it('P5 order independence: a shuffle gives the same part for each member', () => {
    const shuffled = input.chain(({ members, weights }) =>
      fc
        .shuffledSubarray(
          members.map((_, i) => i),
          { minLength: members.length, maxLength: members.length },
        )
        .map((perm) => ({ members, weights, perm })),
    );
    fc.assert(
      fc.property(total, shuffled, (t, { members, weights, perm }) => {
        const base = allocate(t, members, weights);
        const permuted = allocate(
          t,
          perm.map((i) => members[i] as string),
          perm.map((i) => weights[i] as number),
        );
        perm.forEach((original, k) => {
          expect(permuted[k]).toBe(base[original]);
        });
      }),
    );
  });

  it('P6 monotone: a larger weight never gets a smaller part for T >= 0', () => {
    fc.assert(
      fc.property(fc.nat({ max: MONEY_MAX_ABS }), input, (t, { members, weights }) => {
        const parts = allocate(t, members, weights);
        for (let i = 0; i < weights.length; i += 1) {
          for (let j = 0; j < weights.length; j += 1) {
            if ((weights[i] as number) > (weights[j] as number)) {
              expect(parts[i] as number).toBeGreaterThanOrEqual(parts[j] as number);
            }
          }
        }
      }),
    );
  });

  it('P7 equal fairness: equal weights give parts that differ by at most 1', () => {
    fc.assert(
      fc.property(total, fc.integer({ min: 1, max: 25 }), (t, n) => {
        const members = Array.from({ length: n }, (_, i) => `m${String(i).padStart(2, '0')}`);
        const parts = allocate(t, members, Array<number>(n).fill(1));
        expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('determinism: equal remainders favour the lowest member ID', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1000 }),
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 6 }), { minLength: 2, maxLength: 25 }),
        (t, members) => {
          const parts = allocate(t, members, Array<number>(members.length).fill(1));
          const floor = Math.floor(t / members.length);
          const extra = t - floor * members.length;
          const sorted = [...members].sort(compareMemberIds);
          const winners = new Set(sorted.slice(0, extra));
          members.forEach((m, i) => {
            expect(parts[i]).toBe(winners.has(m) ? floor + 1 : floor);
          });
        },
      ),
    );
  });
});
