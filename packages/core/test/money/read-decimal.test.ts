import { describe, expect, it } from 'vitest';
import { readDecimal } from '../../src/index';

/*
 * readDecimal is the one reader of amounts: typed fields, import files and receipt readers differ
 * only in its options, so these cases pin the rules every caller shares.
 */

describe('readDecimal', () => {
  it.each([
    ['12.50', 1250],
    ['-3.33', -333],
    ['-0.00', 0],
    ['0007.1', 710],
    [`${'0'.repeat(40)}12.50`, 1250],
  ])('reads %j in any mode', (text, value) => {
    expect(readDecimal(text, 2)).toEqual({ ok: true, value });
    expect(readDecimal(text, 2, { loose: true, extraZeros: true })).toEqual({ ok: true, value });
  });

  it.each([
    ['12.', 1200],
    ['.5', 50],
    ['-.5', -50],
  ])('reads typed %j only when loose', (text, value) => {
    expect(readDecimal(text, 2)).toEqual({ ok: false, problem: 'invalid' });
    expect(readDecimal(text, 2, { loose: true })).toEqual({ ok: true, value });
  });

  it('reads zeros past the exponent only with extraZeros, and never other digits', () => {
    expect(readDecimal('1500.00', 0)).toEqual({ ok: false, problem: 'precision' });
    expect(readDecimal('1500.00', 0, { extraZeros: true })).toEqual({ ok: true, value: 1500 });
    expect(readDecimal('1500.50', 0, { extraZeros: true })).toEqual({
      ok: false,
      problem: 'precision',
    });
  });

  it.each([
    '',
    '.',
    '-',
    '--1',
    '+1',
    '1,000',
    '1e3',
    ' 1',
    '1 ',
    '12,50',
    '0x10',
    'NaN',
    '١٢',
    '1.2.3',
  ])('refuses %j in every mode', (text) => {
    expect(readDecimal(text, 2, { loose: true, extraZeros: true })).toEqual({
      ok: false,
      problem: 'invalid',
    });
  });

  it('refuses the first amount past the money limit, and long text without reading it all', () => {
    expect(readDecimal('99999999999.99', 2)).toEqual({ ok: true, value: 9_999_999_999_999 });
    expect(readDecimal('100000000000.00', 2)).toEqual({ ok: false, problem: 'range' });
    expect(readDecimal('9'.repeat(100_000), 2)).toEqual({ ok: false, problem: 'range' });
  });
});
