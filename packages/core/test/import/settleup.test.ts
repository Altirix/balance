import { describe, expect, it } from 'vitest';
import {
  detectImportSource,
  parseSettleUpCsv,
  readFileRate,
  requiredSettleUpRates,
  resolveFileRates,
  settleUpCategoryId,
  settleUpDate,
  settleUpRowLines,
  settleUpRowNets,
  type SettleUpRow,
} from '../../src/index';
import { fixture } from './helpers';
import { parseSettleUp, settleUpFixture, settleUpFixtureBytes } from './settleup-helpers';

const HEADER = 'Who paid,Amount,Currency,For whom,Split amounts,Purpose,Category,Date & time,Type';

describe('parseSettleUpCsv', () => {
  it('reads the simple file: members in order of first use, rows, dates, receipts', () => {
    const file = parseSettleUp(settleUpFixture('simple.csv'));
    expect(file.rowErrors).toEqual([]);
    expect(file.ignoredColumns).toEqual([]);
    expect(file.members.map((m) => m.name)).toEqual(['Ana', 'Ben', 'Cleo']);
    expect(file.members.map((m) => m.column)).toEqual([1, 4, 4]);
    expect(file.rows).toHaveLength(3);
    expect(file.rows[0]).toMatchObject({
      line: 2,
      date: '2026-03-01',
      type: 'expense',
      purpose: 'Dinner',
      category: '🍔',
      currency: 'GBP',
      payers: [0],
      paid: [6000],
      participants: [0, 1, 2],
      splitAmounts: [2000, 2000, 2000],
      exchangeRate: '1',
      convertedAmount: '60.00',
      hasReceipt: false,
    });
    expect(file.rows[2]).toMatchObject({
      date: '2026-03-03',
      splitAmounts: null,
      exchangeRate: null,
      convertedAmount: null,
    });
  });

  it('reads several payers and participants separated by semicolons', () => {
    const file = parseSettleUp(settleUpFixture('several-payers.csv'));
    expect(file.rowErrors).toEqual([]);
    expect(file.members.map((m) => m.name)).toEqual(['Ana', 'Ben', 'Cleo', 'Dan']);
    expect(file.rows[0]).toMatchObject({ payers: [0, 1], paid: [6000, 3000] });
    expect(file.rows[1]).toMatchObject({ payers: [1, 2], participants: [0, 1, 2, 3] });
    expect(file.columns).toEqual({
      whoPaid: 1,
      amount: 2,
      currency: 3,
      forWhom: 4,
      splitAmounts: 5,
      purpose: 6,
      category: 7,
      dateTime: 8,
      type: 9,
    });
  });

  it('keeps hostile names and formula text as plain text, with BOM, CRLF and a loose header', () => {
    const bytes = settleUpFixtureBytes('names-and-formulas.csv');
    expect(bytes[0]).toBe(0xef);
    const file = parseSettleUp(bytes);
    expect(file.rowErrors).toEqual([]);
    expect(file.members.map((m) => m.name)).toEqual([
      "=cmd|' /C calc'!A0",
      'Smith, Jo',
      '@SUM(1)',
      'Ana "Q"',
      '-x-',
    ]);
    expect(file.ignoredColumns).toEqual([10]);
    expect(file.rows[0]?.purpose).toBe('=HYPERLINK("http://x")');
    expect(file.rows[1]?.purpose).toBe('+1+1');
    expect(file.rows[2]?.purpose).toBe('line one\r\nline two');
    expect(file.rows[2]?.date).toBe('2026-10-03');
    expect(file.rows[2]?.type).toBe('transfer');
  });

  it('reports each malformed row with its line and leaves it out', () => {
    const file = parseSettleUp(settleUpFixture('malformed.csv'));
    expect(file.rows.map((r) => r.purpose)).toEqual(['Good row']);
    expect(file.rowErrors.map((e) => [e.line, e.code])).toEqual([
      [3, 'DATE_INVALID'],
      [4, 'TYPE_UNKNOWN'],
      [5, 'CURRENCY_UNKNOWN'],
      [6, 'LIST_INVALID'],
      [7, 'AMOUNT_SIGNS_MIXED'],
      [8, 'LIST_INVALID'],
      [9, 'LIST_INVALID'],
      [10, 'AMOUNT_TOO_PRECISE'],
      [11, 'COLUMN_COUNT'],
      [12, 'AMOUNT_INVALID'],
      [13, 'SPLIT_INVALID'],
      [14, 'LIST_INVALID'],
    ]);
    // Names from rows with errors are not members.
    expect(file.members.map((m) => m.name)).toEqual(['Ana', 'Ben']);
    for (const e of file.rowErrors) expect(e.message).not.toMatch(/Ana|Ben|loan|XYZ|=1/);
  });

  it('stops the file on a header without the required columns, a duplicate column, or no header', () => {
    const missing = parseSettleUpCsv(
      'Who paid,Amount,Currency,Date & time\nAna,1.00,GBP,2026-01-01\n',
    );
    expect(missing.ok === false && missing.error.code).toBe('HEADER_INVALID');
    const twice = parseSettleUpCsv(`${HEADER},Amount\n`);
    expect(twice.ok === false && twice.error.code).toBe('HEADER_INVALID');
    const empty = parseSettleUpCsv('\n\n');
    expect(empty.ok === false && empty.error.code).toBe('FILE_EMPTY');
    const broken = parseSettleUpCsv(`${HEADER}\n"Ana,1.00`);
    expect(broken.ok === false && broken.error.code).toBe('UNTERMINATED_QUOTE');
    const bytes = parseSettleUpCsv(new Uint8Array([0xc3, 0x28]));
    expect(bytes.ok === false && bytes.error.code).toBe('FILE_NOT_UTF8');
    // A UTF-16 byte order mark then a lone high surrogate: not valid UTF-16 either.
    const halfPair = parseSettleUpCsv(new Uint8Array([0xff, 0xfe, 0x3d, 0xd8]));
    expect(halfPair.ok === false && halfPair.error.code).toBe('FILE_NOT_UTF8');
  });

  it('reads the real export shape: UTF-16 with a byte order mark, quoted cells, Timezone', () => {
    // Made-up rows in the layout of a real Settle Up "Export to CSV" file.
    const text = [
      '"Who paid","Amount","Currency","For whom","Split amounts","Purpose","Category","Date & time","Timezone","Exchange rate","Converted amount","Type","Receipt"',
      '"Ana","12.50","GBP","Ana;Ben","6.25;6.25","[Water] Mar"," ","2026-03-02 09:52:42","","","12.5","expense",""',
      '"Ben","6.25","GBP","Ana","","Paid back","","2026-03-03 18:00:00","","","6.25","transfer",""',
    ].join('\n');
    const utf16 = (bigEndian: boolean) => {
      const bytes = new Uint8Array(2 + text.length * 2);
      bytes.set(bigEndian ? [0xfe, 0xff] : [0xff, 0xfe]);
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        const [hi, lo] = [code >> 8, code & 0xff];
        bytes.set(bigEndian ? [hi, lo] : [lo, hi], 2 + i * 2);
      }
      return bytes;
    };
    for (const bigEndian of [false, true]) {
      const parsed = parseSettleUpCsv(utf16(bigEndian));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.file.ignoredColumns).toEqual([]);
      expect(parsed.file.rowErrors).toEqual([]);
      expect(parsed.file.members.map((m) => m.name)).toEqual(['Ana', 'Ben']);
      expect(parsed.file.rows.map((r) => [r.date, r.type, r.purpose])).toEqual([
        ['2026-03-02', 'expense', '[Water] Mar'],
        ['2026-03-03', 'transfer', 'Paid back'],
      ]);
    }
  });

  it('accepts rows that leave out trailing optional cells, and an empty type as expense', () => {
    const file = parseSettleUp(
      'Who paid,Amount,Currency,For whom,Date & time,Type,Receipt\nAna,4.00,EUR,Ana;Ben,2026-01-02,\nBen,2.00,EUR,Ana,2026-01-03\n',
    );
    expect(file.rowErrors).toEqual([]);
    expect(file.rows.map((r) => r.type)).toEqual(['expense', 'expense']);
  });

  it('stops when the names are more than a group can have', () => {
    const names = Array.from({ length: 201 }, (_, i) => `P${String(i)}`).join(';');
    const result = parseSettleUpCsv(`${HEADER}\nP0,1.00,GBP,${names},,x,,2026-01-01,expense\n`);
    expect(result.ok === false && result.error.code).toBe('TOO_MANY_MEMBERS');
  });
});

describe('settleUpDate', () => {
  it('accepts ISO forms and YYYY-MM-DD HH:mm:ss, and keeps the written date', () => {
    expect(settleUpDate('2026-03-01')).toBe('2026-03-01');
    expect(settleUpDate('2026-03-01 19:30:00')).toBe('2026-03-01');
    expect(settleUpDate('2026-03-01 19:30')).toBe('2026-03-01');
    expect(settleUpDate('2026-03-01T23:30:00Z')).toBe('2026-03-01');
    expect(settleUpDate('2026-03-01T23:30:00.5-05:00')).toBe('2026-03-01');
    expect(settleUpDate(' 2026-03-01T01:00:00+0200 ')).toBe('2026-03-01');
  });

  it('refuses other forms and impossible values', () => {
    for (const bad of [
      '01/03/2026',
      '2026-02-30',
      '2026-03-01 24:00',
      '1999-01-01',
      '2026-03-01x',
      '',
    ]) {
      expect(settleUpDate(bad)).toBeNull();
    }
  });
});

describe('detectImportSource', () => {
  it('tells Splitwise, Settle Up and other files apart from the header row', () => {
    expect(detectImportSource(fixture('simple-3-members.csv'))).toBe('splitwise');
    expect(detectImportSource(settleUpFixture('simple.csv'))).toBe('settleup');
    expect(detectImportSource(settleUpFixtureBytes('names-and-formulas.csv'))).toBe('settleup');
    expect(detectImportSource('Date,Amount,Payee\n2026-01-01,1,x\n')).toBe('unknown');
    expect(detectImportSource('"broken')).toBe('unknown');
    expect(detectImportSource('')).toBe('unknown');
    expect(detectImportSource(new Uint8Array([0xc3]))).toBe('unknown');
  });
});

describe('settleUpCategoryId', () => {
  it('maps common emoji, emoji with a word, and words, and falls back to other', () => {
    const file = parseSettleUp(settleUpFixture('emoji-categories.csv'));
    expect(file.rows.map((r) => settleUpCategoryId(r.category))).toEqual([
      'eating-out',
      'eating-out',
      'travel',
      'accommodation',
      'fuel',
      'gifts',
      'eating-out',
      'food',
      'other',
      'other',
      'clothing',
    ]);
    expect(settleUpCategoryId('Transport')).toBe('transport');
    expect(settleUpCategoryId('Hotel')).toBe('accommodation');
    // Words that name a default sub-category map to it, not only to its parent.
    expect(settleUpCategoryId('Water')).toBe('water');
    expect(settleUpCategoryId('Council tax')).toBe('council-tax');
    expect(settleUpCategoryId('Electricity')).toBe('electricity');
    expect(settleUpCategoryId('Energy')).toBe('utilities');
    expect(settleUpCategoryId(' ')).toBe('other');
    expect(settleUpCategoryId('=cmd()')).toBe('other');
  });
});

describe('file rates', () => {
  it('rounds a long rate once to 10 significant digits and refuses bad text', () => {
    expect(readFileRate('0.7891234567891')).toBe('0.7891234568');
    expect(readFileRate('0.8500')).toBe('0.85');
    expect(readFileRate('150')).toBe('150');
    for (const bad of ['', '0', '-1', '1e3', '1,5', '=1', 'x'])
      expect(readFileRate(bad)).toBeNull();
  });

  it('uses the file rates in our direction when amount x rate gives the converted amount', () => {
    const file = parseSettleUp(settleUpFixture('multi-currency.csv'));
    const rates = resolveFileRates(file, 'GBP');
    expect(rates.usable).toBe(true);
    expect(rates.direction).toBe('direct');
    expect([...rates.byLine.entries()]).toEqual([
      [2, '0.85'],
      [3, '0.0052'],
      [6, '0.7891234568'],
    ]);
    expect(rates.convertedDiffers).toEqual([]);
    expect(requiredSettleUpRates(file, 'GBP')).toEqual(['KWD']);
    expect(requiredSettleUpRates(file, 'GBP', false)).toEqual(['EUR', 'JPY', 'KWD', 'USD']);
  });

  it('inverts the file rates when amount / rate gives the converted amount', () => {
    const text = [
      'Who paid,Amount,Currency,For whom,Date & time,Exchange rate,Converted amount',
      'Ana,200.00,EUR,Ana;Ben,2026-01-01,1.176470588,170.00',
      'Ana,4800,JPY,Ana;Ben,2026-01-02,192.3076923,24.96',
      'Ana,10.00,EUR,Ana;Ben,2026-01-03,1.176470588,',
    ].join('\n');
    const rates = resolveFileRates(parseSettleUp(text), 'GBP');
    expect(rates.direction).toBe('inverse');
    // 1 / 1.176470588 rounded once to 10 significant digits.
    expect(rates.byLine.get(2)).toBe('0.8500000002');
    expect(rates.byLine.get(3)).toBe('0.0052');
    expect(rates.byLine.get(4)).toBe('0.8500000002');
    expect(rates.convertedDiffers).toEqual([]);
  });

  it('does not use file rates whose main currency is not the group currency', () => {
    const file = parseSettleUp(settleUpFixture('multi-currency.csv'));
    // In a EUR group, the EUR row has rate 0.85, not 1: the file's main currency is not EUR.
    const eur = resolveFileRates(file, 'EUR');
    expect(eur.usable).toBe(false);
    expect(eur.byLine.size).toBe(0);
    expect(requiredSettleUpRates(file, 'EUR')).toEqual(['GBP', 'JPY', 'KWD', 'USD']);
    expect(resolveFileRates(file, 'GBP', false).byLine.size).toBe(0);
  });

  it('flags a converted amount that does not fit the rate, and a rate cell that is not a rate', () => {
    const text = [
      'Who paid,Amount,Currency,For whom,Date & time,Exchange rate,Converted amount',
      'Ana,200.00,EUR,Ana;Ben,2026-01-01,0.85,170.00',
      'Ana,100.00,EUR,Ana;Ben,2026-01-02,0.85,90.00',
      'Ana,100.00,EUR,Ana;Ben,2026-01-03,abc,85.00',
    ].join('\n');
    const rates = resolveFileRates(parseSettleUp(text), 'GBP');
    expect(rates.convertedDiffers).toEqual([3]);
    expect(rates.invalidLines).toEqual([4]);
    expect(rates.byLine.has(4)).toBe(false);
  });
});

describe('settleUpRowLines and settleUpRowNets', () => {
  const row = (over: Partial<SettleUpRow>): SettleUpRow => ({
    line: 2,
    date: '2026-01-01',
    type: 'expense',
    purpose: '',
    category: '',
    currency: 'GBP',
    payers: [0],
    paid: [1000],
    participants: [0, 1, 2],
    splitAmounts: null,
    exchangeRate: null,
    convertedAmount: null,
    hasReceipt: false,
    ...over,
  });

  it('keeps split amounts that add up, and splits equally when the cell is empty', () => {
    expect(
      settleUpRowLines(row({ splitAmounts: [334, 333, 333] })).owed.map((o) => o.amount),
    ).toEqual([334, 333, 333]);
    expect(settleUpRowLines(row({})).owed.map((o) => o.amount)).toEqual([334, 333, 333]);
    expect(settleUpRowLines(row({ splitAmounts: [333, 334, 333] })).adjusted).toBe(false);
  });

  it('scales split amounts that do not add up to the paid total', () => {
    const lines = settleUpRowLines(row({ splitAmounts: [100, 100, 200] }));
    expect(lines.adjusted).toBe(true);
    expect(lines.owed.map((o) => o.amount)).toEqual([250, 250, 500]);
  });

  it('gives the same nets as paid minus owed, mirrored for income', () => {
    const r = row({ payers: [1, 0], paid: [600, 401], splitAmounts: [1, 1, 1] });
    const lines = settleUpRowLines(r);
    const nets = settleUpRowNets(r, 3);
    const want = [0n, 0n, 0n];
    for (const p of lines.paid) want[p.member] = (want[p.member] as bigint) + BigInt(p.amount);
    for (const o of lines.owed) want[o.member] = (want[o.member] as bigint) - BigInt(o.amount);
    expect(nets).toEqual(want);
    expect(settleUpRowNets({ ...r, type: 'income' }, 3)).toEqual(want.map((v) => -v));
    expect(settleUpRowNets(row({ paid: [-900] }), 3)).toEqual([-600n, 300n, 300n]);
  });
});
