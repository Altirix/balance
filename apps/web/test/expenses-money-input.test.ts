import { parseAmountText } from '@balance/core';
import { describe, expect, it } from 'vitest';
import { parseScaled } from '../src/features/expenses/split';
import { cleanAmountText, formatAmount, formatScaled } from '../src/components/money';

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

  it('parses with core: integer minor units, no floats', () => {
    expect(parseAmountText('48', 'GBP')).toEqual({ ok: true, amount: 4800 });
    expect(parseAmountText('0.1', 'GBP')).toEqual({ ok: true, amount: 10 });
    expect(parseAmountText('.5', 'GBP')).toEqual({ ok: true, amount: 50 });
    expect(parseAmountText('7.', 'GBP')).toEqual({ ok: true, amount: 700 });
    expect(parseAmountText('1234', 'JPY')).toEqual({ ok: true, amount: 1234 });
    expect(parseAmountText('99999999999.99', 'GBP')).toEqual({
      ok: true,
      amount: 9_999_999_999_999,
    });
  });

  it('rejects bad input with a reason', () => {
    expect(parseAmountText('', 'GBP')).toMatchObject({ ok: false, error: 'empty' });
    expect(parseAmountText('0', 'GBP')).toMatchObject({ ok: false, error: 'zero' });
    expect(parseAmountText('-5', 'GBP')).toMatchObject({ ok: false, error: 'negative' });
    expect(parseAmountText('1.234', 'GBP')).toMatchObject({
      ok: false,
      error: 'precision',
      digits: 2,
    });
    expect(parseAmountText('1.5', 'JPY')).toMatchObject({
      ok: false,
      error: 'precision',
      digits: 0,
    });
    expect(parseAmountText('1e3', 'GBP')).toMatchObject({ ok: false, error: 'invalid' });
    expect(parseAmountText('100000000000', 'GBP')).toMatchObject({ ok: false, error: 'range' });
  });

  it('reads a doubled minus as invalid, not as the positive amount', () => {
    expect(parseAmountText('--5', 'GBP', { allowNegative: true })).toMatchObject({
      ok: false,
      error: 'invalid',
    });
  });

  it('allows 0 and empty where a share can be 0', () => {
    const options = { allowZero: true, emptyIsZero: true };
    expect(parseAmountText('0', 'GBP', options)).toEqual({ ok: true, amount: 0 });
    expect(parseAmountText('', 'GBP', options)).toEqual({ ok: true, amount: 0 });
  });

  it('parses percent and weight with fixed decimals', () => {
    expect(parseScaled('33.33', 2, 10_000)).toBe(3333);
    expect(parseScaled('100', 2, 10_000)).toBe(10_000);
    expect(parseScaled('100.01', 2, 10_000)).toBeNull();
    expect(parseScaled('1.234', 2, 10_000)).toBeNull();
    expect(parseScaled('1,5', 3, 1_000_000_000)).toBe(1500);
    expect(formatScaled(3333, 2)).toBe('33.33');
    expect(formatScaled(1500, 3)).toBe('1.5');
    expect(formatScaled(10_000, 2)).toBe('100');
  });

  it('formats amounts for display with the currency symbol', () => {
    expect(formatAmount(123456, 'GBP')).toBe('£\u202f1,234.56');
    expect(formatAmount(-1000, 'GBP')).toBe('-£\u202f10.00');
    expect(formatAmount(500, 'JPY')).toMatch(/500$/);
  });
});
