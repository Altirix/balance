import { previewPayment } from '../src/features/settlements/preview';
import { describe, expect, it } from 'vitest';
import {
  cleanAmountText,
  formatAmount,
  formatSigned,
  parseAmountField,
} from '../src/features/settlements/money';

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

  it('is the same cleaner as the expense fields', async () => {
    const expenses = await import('../src/features/expenses/money-input');
    expect(cleanAmountText).toBe(expenses.cleanAmountText);
  });

  it('parses to integer minor units with core', () => {
    expect(parseAmountField('20,5', 'GBP')).toEqual({ ok: true, minor: 2050 });
    expect(parseAmountField('.5', 'GBP')).toEqual({ ok: true, minor: 50 });
    expect(parseAmountField('5.', 'GBP')).toEqual({ ok: true, minor: 500 });
    expect(parseAmountField('1500', 'JPY')).toEqual({ ok: true, minor: 1500 });
  });

  it('rejects bad amounts with a reason', () => {
    expect(parseAmountField('', 'GBP')).toEqual({ ok: false, reason: 'empty' });
    expect(parseAmountField('abc', 'GBP')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseAmountField('0', 'GBP')).toEqual({ ok: false, reason: 'not-positive' });
    expect(parseAmountField('-3', 'GBP')).toEqual({ ok: false, reason: 'not-positive' });
    // A typed minus is never turned into a positive amount, wherever the symbol is.
    expect(parseAmountField('£-5', 'GBP')).toEqual({ ok: false, reason: 'not-positive' });
    expect(parseAmountField('-£5', 'GBP')).toEqual({ ok: false, reason: 'not-positive' });
    expect(parseAmountField('5-', 'GBP')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseAmountField('-', 'GBP')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseAmountField('1.234', 'GBP')).toEqual({ ok: false, reason: 'precision' });
    expect(parseAmountField('1.5', 'JPY')).toEqual({ ok: false, reason: 'precision' });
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
