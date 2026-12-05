import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CSV_LIMITS, decodeUtf8, parseCsv, utf8ByteLength, type CsvLimits } from '../../src/index';
import { fcParams } from '../support/fc-config';

function cells(text: string, limits?: CsvLimits): string[][] {
  const result = parseCsv(text, limits);
  if (!result.ok) throw new Error(result.error.code);
  return result.records.map((r) => [...r.cells]);
}

function errorOf(text: string, limits?: CsvLimits) {
  const result = parseCsv(text, limits);
  if (result.ok) throw new Error('expected an error');
  return result.error;
}

/** RFC 4180 writer used to check round trips. */
function quote(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

describe('parseCsv', () => {
  it('reads plain records with LF and CRLF line ends', () => {
    expect(cells('a,b\nc,d\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(cells('a,b\r\nc,d\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(cells('a,b\r\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('reads quoted cells with commas, doubled quotes, and line breaks', () => {
    expect(cells('"a,b","say ""hi""","line\r\nbreak","x\ny"\n')).toEqual([
      ['a,b', 'say "hi"', 'line\r\nbreak', 'x\ny'],
    ]);
    expect(cells('""\n')).toEqual([['']]);
    expect(cells('""""\n')).toEqual([['"']]);
  });

  it('keeps empty cells, also at the end of a record and of the file', () => {
    expect(cells('a,,b,\n,\n')).toEqual([
      ['a', '', 'b', ''],
      ['', ''],
    ]);
    expect(cells('a,')).toEqual([['a', '']]);
  });

  it('removes one leading byte order mark only', () => {
    expect(cells('﻿a,b\n')).toEqual([['a', 'b']]);
    expect(cells('﻿﻿a\n')).toEqual([['﻿a']]);
  });

  it('keeps formula text as plain text', () => {
    expect(cells('=1+1,+44,-3,@SUM(A1),"=HYPERLINK(""x"")"\n')).toEqual([
      ['=1+1', '+44', '-3', '@SUM(A1)', '=HYPERLINK("x")'],
    ]);
  });

  it('does not trim spaces', () => {
    expect(cells(' a , b \n')).toEqual([[' a ', ' b ']]);
  });

  it('gives the start line of each record, also after quoted line breaks', () => {
    const result = parseCsv('h\n"a\nb\nc"\n\nlast\n');
    expect(result.ok && result.records.map((r) => r.line)).toEqual([1, 2, 5, 6]);
  });

  it('returns an empty list for an empty file', () => {
    expect(cells('')).toEqual([]);
    expect(cells('﻿')).toEqual([]);
  });

  it('refuses an unterminated quote with its line and column', () => {
    expect(errorOf('a,b\nc,"open\n\n')).toMatchObject({
      code: 'UNTERMINATED_QUOTE',
      line: 2,
      column: 2,
    });
  });

  it('refuses text after a closing quote', () => {
    expect(errorOf('"a"b,c\n')).toMatchObject({ code: 'TEXT_AFTER_QUOTE', line: 1, column: 1 });
    expect(errorOf('"a" ,c\n').code).toBe('TEXT_AFTER_QUOTE');
  });

  it('refuses a quote inside an unquoted cell', () => {
    expect(errorOf('ab,c"d\n')).toMatchObject({ code: 'STRAY_QUOTE', line: 1, column: 2 });
  });

  it('refuses a bare carriage return outside quotes', () => {
    expect(errorOf('a\rb\n').code).toBe('BARE_CR');
  });

  it('keeps a bare carriage return inside quotes', () => {
    expect(cells('"a\rb"\n')).toEqual([['a\rb']]);
  });

  it('enforces each hard limit', () => {
    const small: CsvLimits = { maxBytes: 20, maxRecords: 2, maxColumns: 3, maxCellLength: 4 };
    expect(errorOf('a'.repeat(21), small).code).toBe('FILE_TOO_LARGE');
    expect(errorOf('a\nb\nc\n', small)).toMatchObject({ code: 'TOO_MANY_ROWS', line: 3 });
    expect(errorOf('a,b,c,d\n', small).code).toBe('TOO_MANY_COLUMNS');
    expect(errorOf('abcde\n', small)).toMatchObject({ code: 'CELL_TOO_LONG', column: 1 });
    expect(errorOf('"abcde"\n', small).code).toBe('CELL_TOO_LONG');
    expect(errorOf('"ab""cd"\n', small).code).toBe('CELL_TOO_LONG');
    expect(cells('abcd,"a""b"\n', small)).toEqual([['abcd', 'a"b']]);
  });

  it('counts bytes as UTF-8', () => {
    expect(utf8ByteLength('aé€😀')).toBe(1 + 2 + 3 + 4);
    expect(utf8ByteLength('\ud800')).toBe(3);
    expect(errorOf('€€', { ...CSV_LIMITS, maxBytes: 5 }).code).toBe('FILE_TOO_LARGE');
  });

  it('round-trips any table written by an RFC 4180 writer', () => {
    const cell = fc.string({ unit: fc.constantFrom('a', ',', '"', '\n', '\r', ' ', '=', 'é') });
    const table = fc
      .integer({ min: 1, max: 5 })
      .chain((width) =>
        fc.array(fc.array(cell, { minLength: width, maxLength: width }), {
          minLength: 1,
          maxLength: 6,
        }),
      )
      .filter((rows) => rows.every((r) => r.length > 1 || r[0] !== ''));
    fc.assert(
      fc.property(table, fc.boolean(), (rows, crlf) => {
        const text = rows.map((r) => r.map(quote).join(',')).join(crlf ? '\r\n' : '\n');
        expect(cells(text)).toEqual(rows);
      }),
      fcParams(),
    );
  });

  it('never throws on random input', () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom('a', ',', '"', '\n', '\r', '﻿') }), (s) => {
        const result = parseCsv(s, { ...CSV_LIMITS, maxCellLength: 8, maxColumns: 4 });
        expect(typeof result.ok).toBe('boolean');
      }),
      fcParams(),
    );
  });
});

describe('decodeUtf8', () => {
  it('decodes valid UTF-8 and keeps the byte order mark for the CSV layer', () => {
    expect(decodeUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe('﻿a');
  });

  it('refuses invalid UTF-8 and files over the limit', () => {
    expect(decodeUtf8(new Uint8Array([0xc3, 0x28]))).toBeNull();
    expect(decodeUtf8(new Uint8Array(10), 9)).toBeNull();
  });
});
