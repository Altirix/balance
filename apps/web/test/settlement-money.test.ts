import { describe, expect, it } from 'vitest';
import { formatAmount, formatSigned } from '../src/components/money';
import { cleanAmountText } from '../src/components/money';
import { previewPayment, readAmount } from '../src/features/settlements/model';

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
    ['-£ 5', '-5'],
    ['5-', '5-'],
  ])('cleans %s to %s with the shared cleaner', (raw, clean) => {
    expect(cleanAmountText(raw)).toBe(clean);
  });

  it('reads the cleaned text with core', () => {
    expect(readAmount('20,5', 'GBP')).toEqual({ minor: 2050, problem: null });
    expect(readAmount('abc', 'GBP')).toEqual({ minor: null, problem: 'empty' });
    // A typed minus is never turned into a positive amount, wherever the symbol is.
    expect(readAmount('£-5', 'GBP')).toEqual({ minor: null, problem: 'negative' });
    expect(readAmount('-£\u202f5', 'GBP')).toEqual({ minor: null, problem: 'negative' });
    expect(readAmount('5-', 'GBP')).toEqual({ minor: null, problem: 'invalid' });
  });

  it('formats amounts with a symbol and sign', () => {
    expect(formatAmount(3000, 'GBP')).toBe('£\u202f30.00');
    expect(formatSigned(-3000, 'GBP')).toBe('\u2212£\u202f30.00');
    expect(formatSigned(4500, 'GBP')).toBe('+£\u202f45.00');
    expect(formatSigned(0, 'GBP')).toBe('£\u202f0.00');
    expect(formatAmount(1500, 'JPY')).toBe('¥\u202f1,500');
  });
});

describe('previewPayment', () => {
  const balances = new Map([
    ['ana', -500],
    ['ben', 500],
  ]);

  it('gives the balances after the payment', () => {
    const preview = previewPayment(balances, 'ana', 'ben', 500);
    expect(preview?.fromAfter).toBe(0);
    expect(preview?.toAfter).toBe(0);
    expect(preview?.remaining).toEqual([]);
  });

  it('gives no preview, rather than throwing, for a member with no balance yet', () => {
    expect(previewPayment(balances, 'cleo', 'ben', 500)).toBeNull();
    expect(previewPayment(balances, 'ana', 'cleo', 500)).toBeNull();
  });
});
