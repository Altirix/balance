import { describe, expect, it } from 'vitest';
import { CSV_LIMITS, parseSplitwiseCsv, type SplitwiseFile } from '../../src/index';
import { fixture, fixtureBytes } from './helpers';

function parsed(input: string | Uint8Array): SplitwiseFile {
  const result = parseSplitwiseCsv(input);
  if (!result.ok) throw new Error(`${result.error.code} at ${result.error.line}`);
  return result.file;
}

describe('parseSplitwiseCsv', () => {
  it('reads the simple three member export', () => {
    const file = parsed(fixture('simple-3-members.csv'));
    expect(file.members).toEqual([
      { index: 0, column: 6, name: 'Ana' },
      { index: 1, column: 7, name: 'Ben' },
      { index: 2, column: 8, name: 'Cleo' },
    ]);
    expect(file.rows).toHaveLength(3);
    expect(file.rows[0]).toEqual({
      line: 3,
      date: '2026-01-03',
      description: 'Weekly shop',
      category: 'Groceries',
      kind: 'expense',
      cost: 6000,
      currency: 'GBP',
      nets: [4000, -2000, -2000],
    });
    expect(file.totals).toEqual([{ line: 7, currency: 'GBP', balances: [1900, 1000, -2900] }]);
    expect(file.rowErrors).toEqual([]);
  });

  it('reads amounts by the exponent of each row currency', () => {
    const file = parsed(fixture('multi-currency.csv'));
    expect(file.rows.map((r) => [r.currency, r.cost, r.nets])).toEqual([
      ['EUR', 20000, [10000, -10000]],
      ['JPY', 9000, [-4500, 4500]],
      ['GBP', 3000, [3000, -3000]],
      ['JPY', 1500, [750, -750]],
      ['KWD', 500, [250, -250]],
    ]);
    expect(file.totals.map((t) => t.currency)).toEqual(['EUR', 'GBP', 'JPY', 'KWD']);
  });

  it('marks payment rows and keeps negative costs', () => {
    const file = parsed(fixture('payments.csv'));
    expect(file.rows.map((r) => r.kind)).toEqual([
      'expense',
      'payment',
      'payment',
      'expense',
      'expense',
    ]);
    expect(file.rows[4]?.cost).toBe(-3000);
  });

  it('keeps names with commas and quotes, and formula text, as plain text (BOM, CRLF)', () => {
    for (const input of [
      fixture('names-and-formulas.csv'),
      fixtureBytes('names-and-formulas.csv'),
    ]) {
      const file = parsed(input);
      expect(file.members.map((m) => m.name)).toEqual([
        'Ana "The Boss" Lima',
        'Smith, Ben',
        '@cleo',
      ]);
      expect(file.rows.map((r) => r.description)).toEqual([
        '=SUM(A1:A9)',
        'Trip, "big" one\r\nsecond line',
        '+44 dinner',
        '@import',
      ]);
      expect(file.rows.map((r) => r.line)).toEqual([3, 4, 6, 7]);
      expect(file.totals[0]?.line).toBe(9);
    }
  });

  it('lists each bad row with its line and code, and keeps the good rows', () => {
    const file = parsed(fixture('malformed-rows.csv'));
    expect(file.rows.map((r) => r.line)).toEqual([3]);
    expect(file.rowErrors.map((e) => [e.line, e.code, e.column])).toEqual([
      [4, 'DATE_INVALID', 1],
      [5, 'AMOUNT_INVALID', 4],
      [6, 'NETS_NOT_ZERO_SUM', null],
      [7, 'AMOUNT_TOO_PRECISE', 4],
      [8, 'COLUMN_COUNT', null],
      [9, 'CURRENCY_UNKNOWN', 5],
    ]);
    for (const e of file.rowErrors) expect(e.message).not.toMatch(/=1\+1|ZZZ|2026-13/);
  });

  it('stops the file at an unterminated quote', () => {
    const result = parseSplitwiseCsv(fixture('broken-quote.csv'));
    expect(result).toMatchObject({ ok: false, error: { code: 'UNTERMINATED_QUOTE', line: 2 } });
  });

  it.each([
    ['', 'FILE_EMPTY'],
    ['\n\n', 'FILE_EMPTY'],
    ['Date,Description,Category,Cost,Currency\n', 'HEADER_INVALID'],
    ['Datum,Beschreibung,Kategorie,Kosten,Währung,Ana\n', 'HEADER_INVALID'],
    ['Date,Description,Category,Cost,Currency,Ana, \n', 'MEMBER_NAME_EMPTY'],
  ])('refuses a bad header %#', (text, code) => {
    const result = parseSplitwiseCsv(text);
    expect(result.ok ? null : result.error.code).toBe(code);
  });

  it('refuses invalid UTF-8 bytes and files over the byte limit', () => {
    expect(parseSplitwiseCsv(new Uint8Array([0x44, 0xff]))).toMatchObject({
      ok: false,
      error: { code: 'FILE_NOT_UTF8' },
    });
    const small = { ...CSV_LIMITS, maxBytes: 10 };
    expect(parseSplitwiseCsv(new Uint8Array(11), small)).toMatchObject({
      error: { code: 'FILE_TOO_LARGE' },
    });
  });

  it('refuses a second total row for the same currency', () => {
    const text = [
      'Date,Description,Category,Cost,Currency,Ana,Ben',
      '2026-01-01,Total balance, , ,GBP,0.00,0.00',
      '2026-01-01,Total balance, , ,GBP,0.00,0.00',
    ].join('\n');
    expect(parsed(text).rowErrors.map((e) => e.code)).toEqual(['DUPLICATE_TOTAL']);
  });

  it('stops after too many row errors', () => {
    const bad = Array.from({ length: 101 }, () => 'x,y,z,1,GBP,1,-1');
    const text = ['Date,Description,Category,Cost,Currency,Ana,Ben', ...bad].join('\n');
    expect(parseSplitwiseCsv(text)).toMatchObject({
      ok: false,
      error: { code: 'TOO_MANY_ROW_ERRORS', line: 102 },
    });
  });
});
