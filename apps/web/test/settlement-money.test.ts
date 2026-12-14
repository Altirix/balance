import { previewPayment } from '../src/features/settlements/preview';
import { describe, expect, it } from 'vitest';
import { formatAmount, formatSigned } from '../src/features/currency/format';
import { cleanAmountText } from '../src/features/expenses/money-input';
import { readAmount } from '../src/features/settlements/model';

describe('amount input', () => {
  it.each([
    ['20', '20'],
    ['20,5', '20.5'],
    ['£ 1,234.50', '1234.50'],
    ['1.234,50', '1234.50'],
    ['.5', '.5'],
    ['5.', '5.'],
    ['  7.25 GBP', '7.25'],
    ['£-5', '-5'],
    ['-£5', '-5'],
    ['5-', '5-'],
  ])('cleans %s to %s with the shared cleaner', (raw, clean) => {
    expect(cleanAmountText(raw)).toBe(clean);
  });

  it('parses to integer minor units with core', () => {
    expect(readAmount('20,5', 'GBP')).toEqual({ minor: 2050, problem: null });
    expect(readAmount('.5', 'GBP')).toEqual({ minor: 50, problem: null });
    expect(readAmount('5.', 'GBP')).toEqual({ minor: 500, problem: null });
    expect(readAmount('1500', 'JPY')).toEqual({ minor: 1500, problem: null });
  });

  it('rejects bad amounts with a reason', () => {
    expect(readAmount('', 'GBP')).toEqual({ minor: null, problem: 'empty' });
    expect(readAmount('abc', 'GBP')).toEqual({ minor: null, problem: 'invalid' });
    expect(readAmount('0', 'GBP')).toEqual({ minor: null, problem: 'not-positive' });
    expect(readAmount('-3', 'GBP')).toEqual({ minor: null, problem: 'not-positive' });
    // A typed minus is never turned into a positive amount, wherever the symbol is.
    expect(readAmount('£-5', 'GBP')).toEqual({ minor: null, problem: 'not-positive' });
    expect(readAmount('-£5', 'GBP')).toEqual({ minor: null, problem: 'not-positive' });
    expect(readAmount('5-', 'GBP')).toEqual({ minor: null, problem: 'invalid' });
    expect(readAmount('-', 'GBP')).toEqual({ minor: null, problem: 'not-positive' });
    expect(readAmount('1.234', 'GBP')).toEqual({ minor: null, problem: 'precision' });
    expect(readAmount('1.5', 'JPY')).toEqual({ minor: null, problem: 'precision' });
  });

  it('formats amounts with a symbol and sign', () => {
    expect(formatAmount(3000, 'GBP')).toBe('£30.00');
    expect(formatSigned(-3000, 'GBP')).toBe('\u2212£30.00');
    expect(formatSigned(4500, 'GBP')).toBe('+£45.00');
    expect(formatSigned(0, 'GBP')).toBe('£0.00');
    expect(formatAmount(1500, 'JPY')).toBe('¥1,500');
  });
});

describe('previewPayment', () => {
  const balances = new Map([
    ['ana', -500],
    ['ben', 500],
  ]);

  it('gives the balances after the payment', () => {
    const preview = previewPayment(balances, { from: 'ana', to: 'ben', amount: 500 });
    expect(preview?.fromAfter).toBe(0);
    expect(preview?.toAfter).toBe(0);
    expect(preview?.remaining).toEqual([]);
  });

  it('gives no preview, rather than throwing, for a member with no balance yet', () => {
    expect(previewPayment(balances, { from: 'cleo', to: 'ben', amount: 500 })).toBeNull();
    expect(previewPayment(balances, { from: 'ana', to: 'cleo', amount: 500 })).toBeNull();
  });
});
