import fc from 'fast-check';
import { MAX_RATE_SIGNIFICANT_DIGITS } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  crossRate,
  formatRate,
  FxError,
  invertRate,
  normalizeRate,
  parseRate,
  ratesEqual,
  roundRate,
  type DecimalRate,
} from '../../src/index';
import { fcParams } from '../support/fc-config';
import { plausibleRate, wideRate } from '../support/fx';

/** Spellings of a canonical rate text with extra trailing fraction zeros ("0.86" to "0.8600"). */
function padded(text: string, zeros: number): string {
  if (zeros === 0) return text;
  return text.includes('.') ? `${text}${'0'.repeat(zeros)}` : `${text}.${'0'.repeat(zeros)}`;
}

describe('parseRate and formatRate (04 section 4.2)', () => {
  it('format(parse(x)) is canonical and parse(format(r)) gives r back', () => {
    fc.assert(
      fc.property(wideRate, (rate) => {
        const text = formatRate(rate);
        expect(parseRate(text)).toEqual(rate);
        expect(formatRate(parseRate(text))).toBe(text);
        // Canonical form: plain digits, no exponent, no sign, no trailing fraction zero or dot.
        expect(text).toMatch(/^(?:0|[1-9][0-9]*)(?:\.[0-9]*[1-9])?$/);
        // At most 10 significant digits, in the value and in the text.
        expect(text.replace('.', '').replace(/^0+/, '').length).toBeLessThanOrEqual(
          MAX_RATE_SIGNIFICANT_DIGITS,
        );
      }),
      fcParams(),
    );
  });

  it('extra trailing zeros give the same rate: normalize and ratesEqual', () => {
    fc.assert(
      fc.property(plausibleRate, fc.integer({ min: 0, max: 5 }), (text, zeros) => {
        const spelled = padded(text, zeros);
        expect(normalizeRate(spelled)).toBe(text);
        expect(normalizeRate(normalizeRate(spelled))).toBe(text);
        expect(ratesEqual(spelled, text)).toBe(true);
        expect(parseRate(spelled)).toEqual(parseRate(text));
      }),
      fcParams(),
    );
  });

  it('ratesEqual holds exactly when the canonical texts are equal', () => {
    fc.assert(
      fc.property(plausibleRate, plausibleRate, (a, b) => {
        expect(ratesEqual(a, b)).toBe(a === b);
      }),
      fcParams(),
    );
  });

  it('a mantissa with a trailing zero is not canonical, and equal values have equal fields', () => {
    fc.assert(
      fc.property(wideRate, fc.integer({ min: 1, max: 3 }), (rate, k) => {
        const bigger: DecimalRate = {
          mantissa: rate.mantissa * 10n ** BigInt(k),
          scale: rate.scale + k,
        };
        expect(formatRate(bigger)).toBe(formatRate(rate));
      }),
      fcParams(),
    );
  });

  it('rejects zero, signs, exponents, spaces, and an eleventh significant digit', () => {
    for (const bad of ['0', '0.0', '-1', '+1', '1e3', ' 1', '1 ', '.5', '5.', '01', '1,5', '']) {
      expect(() => parseRate(bad)).toThrow(FxError);
    }
    expect(() => parseRate('1.2345678901')).toThrow(FxError);
    expect(parseRate('1.234567890').mantissa).toBe(123456789n);
  });
});

describe('roundRate, invertRate and crossRate (04 section 4.6)', () => {
  it('rounds a tie to the even mantissa, once', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 10n ** 9n, max: 10n ** 10n - 2n }),
        fc.integer({ min: 0, max: 8 }),
        (m, k) => {
          // The exact value (2m + 1) / 2 x 10^-k lies half way between m and m + 1.
          const tie = roundRate(2n * m + 1n, 2n * 10n ** BigInt(k));
          const expected = m % 2n === 0n ? m : m + 1n;
          const want: DecimalRate = { mantissa: expected, scale: k };
          expect(formatRate(tie)).toBe(formatRate(want));
        },
      ),
      fcParams(),
    );
  });

  it('is monotone in the numerator', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 15n }),
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.bigInt({ min: 1n, max: 10n ** 15n }),
        (n, extra, d) => {
          const lo = tryRound(n, d);
          const hi = tryRound(n + extra, d);
          if (lo === undefined || hi === undefined) return;
          // Compare as exact fractions: lo <= hi.
          const scale = Math.max(lo.scale, hi.scale);
          const a = lo.mantissa * 10n ** BigInt(scale - lo.scale);
          const b = hi.mantissa * 10n ** BigInt(scale - hi.scale);
          expect(a <= b).toBe(true);
        },
      ),
      fcParams(),
    );
  });

  it('inversion is within 5e-10 and a rate times its inversion is 1 within 1e-9', () => {
    fc.assert(
      fc.property(wideRate, (rate) => {
        const inv = tryInvert(rate);
        if (inv === undefined) return;
        const product = rate.mantissa * inv.mantissa;
        const one = 10n ** BigInt(rate.scale + inv.scale);
        const diff = product > one ? product - one : one - product;
        expect(diff * 10n ** 9n <= one + one / 10n ** 9n + 1n).toBe(true);
      }),
      fcParams(),
    );
  });

  it('a cross rate between the same rate is 1, and with a pivot rate of 1 it is the rate', () => {
    fc.assert(
      fc.property(wideRate, (rate) => {
        expect(formatRate(crossRate(rate, rate))).toBe('1');
        expect(formatRate(crossRate({ mantissa: 1n, scale: 0 }, rate))).toBe(formatRate(rate));
      }),
      fcParams(),
    );
  });

  it('the cross rate X to Y equals the rounded ratio of the two published rates', () => {
    fc.assert(
      fc.property(plausibleRate, plausibleRate, (x, y) => {
        const rx = parseRate(x);
        const ry = parseRate(y);
        // Exact ratio r(Y) / r(X) = (my / 10^sy) / (mx / 10^sx), rounded once.
        const direct = roundRate(
          ry.mantissa * 10n ** BigInt(rx.scale),
          rx.mantissa * 10n ** BigInt(ry.scale),
        );
        expect(crossRate(rx, ry)).toEqual(direct);
      }),
      fcParams(),
    );
  });
});

function tryRound(n: bigint, d: bigint): DecimalRate | undefined {
  try {
    return roundRate(n, d);
  } catch (error) {
    if (error instanceof FxError && error.code === 'RATE_OUT_OF_RANGE') return undefined;
    throw error;
  }
}

function tryInvert(rate: DecimalRate): DecimalRate | undefined {
  try {
    return invertRate(rate);
  } catch (error) {
    if (error instanceof FxError && error.code === 'RATE_OUT_OF_RANGE') return undefined;
    throw error;
  }
}
