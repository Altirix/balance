import { describe, expect, it } from 'vitest';
import {
  parseAmountWord,
  quantityWord,
  trailingAmount,
  weightWord,
} from '../../src/receipt/text/amount';

const MARKS = ['.', ','] as const;

function word(text: string, exponent = 2): number | null {
  return parseAmountWord(text, exponent, MARKS)?.minor ?? null;
}

function row(text: string, exponent = 2) {
  return trailingAmount(text.split(' '), exponent, MARKS);
}

describe('parseAmountWord: decimal marks and separators (R1)', () => {
  it.each([
    ['12.50', 1250],
    ['12,50', 1250],
    ['0.99', 99],
    ['1,234.50', 123450],
    ['1.234,50', 123450],
    ['12,345,678.00', 1234567800],
    ['0.00', 0],
  ])('%s is %i', (text, minor) => {
    expect(word(text)).toBe(minor);
  });

  it.each([
    '12.5',
    '12.500',
    '12',
    '1,234',
    '1.234',
    '12..50',
    '.50',
    '12.',
    '1,23.45',
    '12,3456.00',
  ])('%s is no amount with 2 decimals', (text) => {
    expect(word(text)).toBeNull();
  });

  it('reads zero-decimal currencies: digits, thousands, and a .00 ending', () => {
    expect(word('980', 0)).toBe(980);
    expect(word('1,280', 0)).toBe(1280);
    expect(word('1.280', 0)).toBe(1280);
    expect(word('1,280.00', 0)).toBe(1280);
    expect(word('12.50', 0)).toBeNull();
    expect(word('12,34', 0)).toBeNull();
  });

  it('reads three-decimal currencies: the last mark with 3 digits is decimal', () => {
    expect(word('1.250', 3)).toBe(1250);
    expect(word('1,250', 3)).toBe(1250);
    expect(word('12,345.678', 3)).toBe(12345678);
    expect(word('1.25', 3)).toBeNull();
  });

  it('accepts only the marks of the locale as decimal', () => {
    expect(parseAmountWord('12,50', 2, ['.'])).toBeNull();
    expect(parseAmountWord('12.50', 2, ['.'])?.minor).toBe(1250);
  });

  it('refuses dates, times, percents, codes, and long words', () => {
    for (const text of ['05.12.26', '12/05', '7:42', '20%', '8.25%', 'ABC', '0.452kg', '2.99/kg']) {
      expect(word(text)).toBeNull();
    }
    expect(word(`${'1'.repeat(40)}.00`)).toBeNull();
    expect(word('99999999999999.99')).toBeNull(); // above the money limit
  });
});

describe('parseAmountWord: symbols, codes, signs, flags (R1)', () => {
  it.each([
    ['$12.50', 1250],
    ['£12.50', 1250],
    ['12,50€', 1250],
    ['€12.50', 1250],
    ['US$12.50', 1250],
    ['USD12.50', 1250],
    ['12.50EUR', 1250],
    ['¥980', 98000],
    ['-1.00', -100],
    ['1.00-', -100],
    ['(1.00)', -100],
    ['-$1.00', -100],
    ['$-1.00', -100],
    ['-£0.50', -50],
    ['12.50A', 1250],
    ['12.50T', 1250],
    ['12.50*', 1250],
    ['12.50Z', 1250],
    ['+3.00', 300],
  ])('%s is %i', (text, minor) => {
    const exponent = text.includes('¥') ? 0 : 2;
    const expected = exponent === 0 ? minor / 100 : minor;
    expect(word(text, exponent)).toBe(expected);
  });

  it('keeps the code of a code or an unambiguous symbol', () => {
    expect(parseAmountWord('EUR12.50', 2, MARKS)?.code).toBe('EUR');
    expect(parseAmountWord('£1.00', 2, MARKS)?.code).toBe('GBP');
    expect(parseAmountWord('$1.00', 2, MARKS)?.code).toBeNull();
  });
});

describe('parseAmountWord: OCR letters in a number (R1)', () => {
  it.each([
    ['12.5O', 1250],
    ['l2.50', 1250],
    ['I5.99', 1599],
    ['1O.00', 1000],
    ['4.l9', 419],
    ['3.B0', 380],
    ['2.O3', 203],
    ['12.5B', 1258],
  ])('%s is %i and marked corrected', (text, minor) => {
    const read = parseAmountWord(text, 2, MARKS);
    expect(read?.minor).toBe(minor);
    expect(read?.corrected).toBe(true);
  });

  it('reads a leading S before a digit as the dollar sign', () => {
    expect(parseAmountWord('S3.99', 2, MARKS)).toEqual({
      minor: 399,
      corrected: false,
      code: null,
    });
  });

  it('keeps a flag letter after a full number instead of reading it as a digit', () => {
    expect(parseAmountWord('12.50B', 2, MARKS)).toEqual({
      minor: 1250,
      corrected: false,
      code: null,
    });
    expect(parseAmountWord('12.50S', 2, MARKS)?.minor).toBe(1250);
  });

  it('refuses words with more OCR letters than digits', () => {
    for (const text of ['lO.OO', 'SOS', 'Bus', 'IO.O5']) expect(word(text)).toBeNull();
  });
});

describe('trailingAmount (R1)', () => {
  it('finds the amount at the end of a row and where it starts', () => {
    expect(row('Burger 12.50')).toEqual({
      amount: { minor: 1250, corrected: false, code: null },
      start: 1,
    });
  });

  it('skips trailing flag, sign, and currency words', () => {
    expect(row('Milk 1.45 Z')?.amount.minor).toBe(145);
    expect(row('Milk 1.45 A *')?.amount.minor).toBe(145);
    expect(row('Coupon 2.00 -')?.amount.minor).toBe(-200);
    expect(row('Total 12.50 EUR')?.amount).toEqual({ minor: 1250, corrected: false, code: 'EUR' });
  });

  it('takes a currency or sign word before the amount', () => {
    expect(row('Total $ 12.50')).toEqual({
      amount: { minor: 1250, corrected: false, code: null },
      start: 1,
    });
    expect(row('Coupon - 2.00')?.amount.minor).toBe(-200);
    expect(row('Total EUR 12.50')?.start).toBe(1);
  });

  it('joins a number split by a stray space', () => {
    expect(row('Shake 5 .25')).toEqual({
      amount: { minor: 525, corrected: false, code: null },
      start: 1,
    });
    expect(row('Shake 12, 50')?.amount.minor).toBe(1250);
    expect(row('Shake 12. 50')?.amount.minor).toBe(1250);
  });

  it('gives null for a row with no amount', () => {
    expect(row('Thank you')).toBeNull();
    expect(row('Table 12')).toBeNull();
    expect(row('A B C')).toBeNull();
    expect(row('')).toBeNull();
  });
});

describe('quantity and weight words (R3, R4)', () => {
  it('reads whole quantities from 1 to 99', () => {
    expect(quantityWord('2')).toBe(2);
    expect(quantityWord('99')).toBe(99);
    expect(quantityWord('0')).toBeNull();
    expect(quantityWord('100')).toBeNull();
    expect(quantityWord('2x')).toBeNull();
  });

  it('reads weights in thousandths', () => {
    const units = ['kg', 'lb', 'lbs', 'g'];
    expect(weightWord('0.452', units)).toEqual({ milli: 452, unitGiven: false });
    expect(weightWord('0.452kg', units)).toEqual({ milli: 452, unitGiven: true });
    expect(weightWord('1,2lb', units)).toEqual({ milli: 1200, unitGiven: true });
    expect(weightWord('452g', units)).toEqual({ milli: 452, unitGiven: true });
    expect(weightWord('2', units)).toBeNull();
    expect(weightWord('0.4521', units)).toBeNull();
  });
});
