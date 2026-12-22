import { describe, expect, it } from 'vitest';
import {
  amountAtRate,
  cleanAmountText,
  cleanRate,
  parseAmountText,
  parseScaled,
  rateOf,
} from '../../src/index';

describe('money input', () => {
  it('cleans pasted text: symbols and spaces go, comma becomes the decimal point', () => {
    expect(cleanAmountText('£\u202f12,50')).toBe('12.50');
    expect(cleanAmountText('GBP\u202f1,234.50')).toBe('1234.50');
    expect(cleanAmountText('abc')).toBe('');
    expect(cleanAmountText('1.2.3')).toBe('12.3');
    expect(cleanAmountText('-5')).toBe('-5');
  });

  it('never drops a typed minus: a minus before the number is its sign, wherever the symbol is', () => {
    expect(cleanAmountText('£-5')).toBe('-5');
    expect(cleanAmountText('-£\u202f5')).toBe('-5');
    expect(cleanAmountText('- £\u202f1.234,50')).toBe('-1234.50');
    expect(cleanAmountText('-')).toBe('-');
    // A minus inside or after the number is not a sign: it stays, and the text is not valid.
    expect(cleanAmountText('5-')).toBe('5-');
    expect(cleanAmountText('£\u202f5-3')).toBe('5-3');
    // Typed one key at a time, the field keeps "5." and ".5" as typed.
    expect(cleanAmountText('5.')).toBe('5.');
    expect(cleanAmountText('.5')).toBe('.5');
  });

  it('says "negative" for an expense amount with a minus, so Refund is the only way to money back', () => {
    expect(parseAmountText(cleanAmountText('£-5'), 'GBP')).toMatchObject({
      ok: false,
      error: 'negative',
    });
    expect(parseAmountText(cleanAmountText('5-'), 'GBP')).toMatchObject({
      ok: false,
      error: 'invalid',
    });
    // A receipt line takes a minus price: it is a discount line.
    expect(parseAmountText(cleanAmountText('£-1.50'), 'GBP', { allowNegative: true })).toEqual({
      ok: true,
      amount: -150,
    });
    expect(parseAmountText(cleanAmountText('5-'), 'GBP', { allowNegative: true })).toMatchObject({
      ok: false,
      error: 'invalid',
    });
  });

  it('parses percent and weight with fixed decimals', () => {
    expect(parseScaled('33.33', 2, 10_000)).toBe(3333);
    expect(parseScaled('100', 2, 10_000)).toBe(10_000);
    expect(parseScaled('100.01', 2, 10_000)).toBeNull();
    expect(parseScaled('1.234', 2, 10_000)).toBeNull();
    expect(parseScaled('1,5', 3, 1_000_000_000)).toBe(1500);
  });
});

describe('a tax rate', () => {
  it('is typed in percent, up to 100', () => {
    expect(cleanRate('23,5')).toBe('23.5');
    expect(cleanRate('200')).toBeNull();
    expect(cleanRate('x')).toBeNull();
  });

  it('gives its amount, and an amount gives its rate', () => {
    expect(amountAtRate(690, '23')).toBe(159);
    expect(amountAtRate(690, 'x')).toBeNull();
    expect(amountAtRate(690, '101')).toBeNull();
    expect(rateOf(690, 159)).toBe('23.04');
    expect(rateOf(1000, 55)).toBe('5.5');
  });

  it('is on the part without the tax when the prices hold it, both ways', () => {
    expect(amountAtRate(1200, '20', true)).toBe(200);
    expect(rateOf(1200, 200, true)).toBe('20');
  });

  it('is none on no base, or above 100%', () => {
    expect(rateOf(0, 55)).toBeNull();
    expect(rateOf(100, 101)).toBeNull();
  });
});
