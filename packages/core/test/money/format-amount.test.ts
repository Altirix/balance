import { describe, expect, it } from 'vitest';
import { currencyPrefix, formatAmount } from '../../src/index';

describe('formatAmount', () => {
  it.each([
    [4800, 'JPY', '¥\u202f4,800'],
    [500, 'JPY', '¥\u202f500'],
    [123456, 'GBP', '£\u202f1,234.56'],
    [123456789, 'GBP', '£\u202f1,234,567.89'],
    [12345, 'KWD', 'KD\u202f12.345'],
    [0, 'GBP', '£\u202f0.00'],
  ])('shows %i of %s as %s', (amount, currency, text) => {
    expect(formatAmount(amount, currency)).toBe(text);
  });

  it('puts the minus before the symbol', () => {
    expect(formatAmount(-1250, 'EUR')).toBe('-€\u202f12.50');
  });

  it('shows the code in place of the symbol when asked', () => {
    expect(formatAmount(4000, 'AUD', { withCode: true })).toBe('AUD\u202f40.00');
  });

  it('shows a code that the currency list does not have as itself', () => {
    expect(formatAmount(1050, 'BOV')).toBe('BOV\u202f10.50');
  });

  it('shows a code with no known decimals as a plain integer', () => {
    expect(formatAmount(1050, 'ZZZ')).toBe('ZZZ\u202f1050');
  });
});

describe('currencyPrefix', () => {
  it('puts a narrow space after a symbol and a code', () => {
    expect(currencyPrefix('GBP')).toBe('£\u202f');
    expect(currencyPrefix('CHF')).toBe('CHF\u202f');
  });
});
