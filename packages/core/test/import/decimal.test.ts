import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MAX_MINOR_AMOUNT } from '@balance/schema';
import { formatDecimalMinor, parseDecimalMinor } from '../../src/index';
import { fcParams } from '../support/fc-config';

describe('parseDecimalMinor', () => {
  it.each([
    ['12.50', 2, 1250],
    ['-3.33', 2, -333],
    ['0', 2, 0],
    ['-0.00', 2, 0],
    [' 7.1 ', 2, 710],
    ['9000', 0, 9000],
    ['1500.00', 0, 1500],
    ['0.250', 3, 250],
    ['0.5', 3, 500],
    ['99999999999.99', 2, 9_999_999_999_999],
  ])('reads %j with exponent %i', (text, exponent, value) => {
    expect(parseDecimalMinor(text, exponent)).toEqual({ ok: true, value });
  });

  it.each([
    ['', 'AMOUNT_INVALID'],
    ['+1.00', 'AMOUNT_INVALID'],
    ['=1+1', 'AMOUNT_INVALID'],
    ['@1', 'AMOUNT_INVALID'],
    ['1,000.00', 'AMOUNT_INVALID'],
    ['1e3', 'AMOUNT_INVALID'],
    ['.5', 'AMOUNT_INVALID'],
    ['5.', 'AMOUNT_INVALID'],
    ['--1', 'AMOUNT_INVALID'],
    ['NaN', 'AMOUNT_INVALID'],
    ['1'.repeat(70), 'AMOUNT_INVALID'],
    ['1.234', 'AMOUNT_TOO_PRECISE'],
    ['1.00000000001', 'AMOUNT_TOO_PRECISE'],
    ['100000000000.00', 'AMOUNT_TOO_LARGE'],
    ['12345678901234567', 'AMOUNT_TOO_LARGE'],
  ])('refuses %j', (text, problem) => {
    expect(parseDecimalMinor(text, 2)).toEqual({ ok: false, problem });
  });

  it('refuses non-zero digits past the exponent of a zero-decimal currency', () => {
    expect(parseDecimalMinor('1500.50', 0)).toEqual({ ok: false, problem: 'AMOUNT_TOO_PRECISE' });
  });

  it('reads back what formatDecimalMinor writes, for exponents 0, 2 and 3', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -MAX_MINOR_AMOUNT, max: MAX_MINOR_AMOUNT }),
        fc.constantFrom(0, 2, 3),
        (value, exponent) => {
          const result = parseDecimalMinor(formatDecimalMinor(value, exponent), exponent);
          expect(result).toEqual({ ok: true, value: value === 0 ? 0 : value });
        },
      ),
      fcParams(),
    );
  });
});
