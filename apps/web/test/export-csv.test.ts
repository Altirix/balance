import { everyExpense, computeBalances } from '@balance/core';
import { describe, expect, it } from 'vitest';
import {
  CSV_BOM,
  buildBalancesCsv,
  buildBudgetsCsv,
  buildExpensesCsv,
  csvField,
  exportFileName,
  fileNamePart,
  guardText,
} from '../src/features/export';
import { budgetLog, subcategoryLog } from './export-support';
import { world } from './world';

/** Reads RFC 4180 text back into rows, so a test sees exactly what a spreadsheet would. */
function parseCsv(text: string): string[][] {
  const body = text.startsWith(CSV_BOM) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const c = body.charAt(i);
    if (quoted) {
      if (c === '"' && body.charAt(i + 1) === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' && body.charAt(i + 1) === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else cell += c;
  }
  expect(quoted).toBe(false);
  expect(cell).toBe('');
  expect(row).toEqual([]);
  return rows;
}

describe('csv cells', () => {
  it('puts an apostrophe before every formula start', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r']) {
      expect(guardText(`${start}1+1`)).toBe(`'${start}1+1`);
    }
    expect(guardText('plain')).toBe('plain');
    expect(guardText('a=1')).toBe('a=1');
    expect(guardText("'=x")).toBe("'=x");
    expect(guardText('')).toBe('');
  });

  it('guards the full-width formula starts (security review T11)', () => {
    for (const start of ['\uFF1D', '\uFF0B', '\uFF0D', '\uFF20']) {
      expect(guardText(`${start}1+1`)).toBe(`'${start}1+1`);
      expect(csvField(`${start}cmd`)).toBe(`'${start}cmd`);
    }
    expect(guardText('a\uFF1D1')).toBe('a\uFF1D1');
  });

  it('doubles quotes and quotes cells with a comma, a quote, or a line break', () => {
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('line\nbreak')).toBe('"line\nbreak"');
    expect(csvField('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(csvField('\rcr')).toBe('"\'\rcr"');
    expect(csvField('plain')).toBe('plain');
  });

  it('writes a BOM, CRLF line ends, and amounts as plain decimals that are never guarded', () => {
    const log = world({ name: 'Flat', members: ['Ana', 'Ben'] });
    const ana = log.id('Ana');
    const ben = log.id('Ben');
    log.expense({ title: 'Tea', amount: 2500, payers: { [ana]: 2500 }, shares: { [ben]: 2500 } });
    const { text } = buildBalancesCsv(everyExpense(log.state));
    expect(text).toBe(
      '\uFEFFMember,Balance (GBP),Currency,Status\r\n' +
        'Ana,25.00,GBP,Is owed\r\nBen,-25.00,GBP,Owes\r\n',
    );
  });

  it('makes safe file names', () => {
    expect(fileNamePart('Flat 12')).toBe('flat-12');
    expect(fileNamePart('Café / ../etc?')).toBe('cafe-etc');
    expect(fileNamePart('日本')).toBe('balance');
    expect(fileNamePart('=cmd')).toBe('cmd');
    expect(fileNamePart('x'.repeat(200)).length).toBeLessThanOrEqual(60);
    expect(exportFileName('Flat 12', 'expenses', '2026-12-05', 'csv')).toBe(
      'flat-12-expenses-2026-12-05.csv',
    );
  });
});

/** A group with hostile names, three currencies, a refund, a payment, and edited entries. */
function scenario() {
  const log = world({
    name: 'Flat "12", =cmd',
    members: ['Ana', '=SUM(1+1)', '+Chloe, "Jr"', '@Dan'],
  });
  const ana = log.id('Ana');
  const ben = log.id('=SUM(1+1)');
  const chloe = log.id('+Chloe, "Jr"');
  const dan = log.id('@Dan');

  const dinner = log.expense({
    title: '=HYPERLINK("http://evil","x")',
    amount: 6000,
    payers: { [ana]: 6000 },
    shares: { [ana]: 1500, [ben]: 1500, [chloe]: 1500, [dan]: 1500 },
    note: '-1+1\nsecond line',
    date: '2026-01-05',
  }).last.entity_id;
  const jpy = log.expense({
    title: 'Ramen',
    amount: 10000,
    currency: 'JPY',
    rate: '0.0052',
    payers: { [ben]: 10000 },
    shares: { [ana]: 5000, [ben]: 5000 },
    date: '2026-01-06',
  }).last.entity_id;
  const kwd = log.expense({
    title: 'Taxi',
    amount: 12345,
    currency: 'KWD',
    rate: '2.5',
    payers: { [chloe]: 12345 },
    shares: { [ana]: 4115, [chloe]: 4115, [ben]: 4115 },
    date: '2026-01-07',
  }).last.entity_id;
  log.expense({
    title: 'Refund',
    amount: -2000,
    payers: { [ana]: -2000 },
    shares: { [ana]: -1000, [ben]: -1000 },
    date: '2026-01-08',
  });
  const gone = log.expense({
    title: 'Deleted one',
    amount: 900,
    payers: { [ana]: 900 },
    shares: { [ana]: 450, [ben]: 450 },
  }).last.entity_id;
  log.remove('expense', gone);
  const edited = log.expense({
    title: 'Original title',
    amount: 3000,
    payers: { [dan]: 3000 },
    shares: { [ana]: 1000, [ben]: 1000, [dan]: 1000 },
    date: '2026-01-09',
  }).last.entity_id;
  const created = log.events[log.events.length - 1];
  log.editExpense(edited, { title: 'Changed title' });
  log.rollback('expense', edited, created?.id as string);
  log.settlement({ from: ben, to: ana, amount: 1000, note: '=cash' });
  const deletedPayment = log.settlement({ from: chloe, to: ana, amount: 500 }).last.entity_id;
  log.remove('settlement', deletedPayment);
  return { log, ids: { ana, ben, chloe, dan, dinner, jpy, kwd } };
}

describe('expenses and settlements CSV', () => {
  it('has one row per live entry, a balance row, and one net column per member', () => {
    const { log } = scenario();
    const { text, rowCount } = buildExpensesCsv(log.state, everyExpense(log.state));
    const rows = parseCsv(text);
    expect(rowCount).toBe(6);
    expect(rows).toHaveLength(1 + 6 + 1);
    const width = rows[0]?.length ?? 0;
    expect(width).toBe(9 + 4 + 1);
    expect(rows[0]?.at(-1)).toBe('Refund of');
    for (const row of rows) expect(row).toHaveLength(width);
    expect(rows[0]?.slice(0, 9)).toEqual([
      'Date',
      'Type',
      'Description',
      'Category',
      'Sub-category',
      'Original amount',
      'Base amount (GBP)',
      'Paid by',
      'Note',
    ]);
  });

  it('guards hostile names, titles, and notes, and keeps every other byte', () => {
    const { log } = scenario();
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    const header = rows[0] as string[];
    expect(header.slice(9, -1)).toEqual(['Ana', "'=SUM(1+1)", '\'+Chloe, "Jr"', "'@Dan"]);
    const dinner = rows.find((r) => r[2]?.includes('HYPERLINK')) as string[];
    expect(dinner[2]).toBe('\'=HYPERLINK("http://evil","x")');
    expect(dinner[8]).toBe("'-1+1\nsecond line");
    const payment = rows.find((r) => r[1] === 'Payment') as string[];
    expect(payment[2]).toBe("'=SUM(1+1) paid Ana");
    expect(payment[8]).toBe("'=cash");
    // No text cell of the file starts with a formula character.
    for (const row of rows.slice(0, -1)) {
      for (const cell of row.slice(0, 9)) {
        if (/^[=+@\t\r]/.test(cell) || (cell.startsWith('-') && !/^-?\d/.test(cell))) {
          throw new Error(`unguarded cell ${JSON.stringify(cell)}`);
        }
      }
    }
  });

  it('writes amounts as plain decimals by the exponent of each currency', () => {
    const { log } = scenario();
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    const jpy = rows.find((r) => r[2] === 'Ramen') as string[];
    expect(jpy[5]).toBe('JPY 10000');
    expect(jpy[6]).toBe('52.00');
    const kwd = rows.find((r) => r[2] === 'Taxi') as string[];
    expect(kwd[5]).toBe('KWD 12.345');
    expect(kwd[6]).toBe('30.86');
    const gbp = rows.find((r) => r[2]?.includes('HYPERLINK')) as string[];
    expect(gbp[5]).toBe('GBP 60.00');
    expect(gbp[6]).toBe('60.00');
    for (const row of rows.slice(1)) {
      expect(row[6]).toMatch(/^-?\d+(\.\d+)?$|^$/);
      for (const cell of row.slice(9, -1)) expect(cell).toMatch(/^-?\d+\.\d{2}$/);
    }
  });

  it('shows a refund as a negative number with no apostrophe', () => {
    const { log } = scenario();
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    const refund = rows.find((r) => r[1] === 'Refund') as string[];
    expect(refund[5]).toBe('GBP -20.00');
    expect(refund[6]).toBe('-20.00');
    expect(refund[9]).toBe('-10.00');
  });

  it('leaves out deleted entries and shows a rolled back entry in its restored form', () => {
    const { log } = scenario();
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    expect(rows.some((r) => r[2] === 'Deleted one')).toBe(false);
    expect(rows.filter((r) => r[1] === 'Payment' && r[5] === 'GBP 5.00')).toEqual([]);
    expect(rows.some((r) => r[2] === 'Original title')).toBe(true);
    expect(rows.some((r) => r[2] === 'Changed title')).toBe(false);
  });

  it('makes each row sum to zero and the last row equal the balances', () => {
    const { log, ids } = scenario();
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    for (const row of rows.slice(1)) {
      const cents = row.slice(9, -1).map((c) => Math.round(Number(c) * 100));
      expect(cents.reduce((a, b) => a + b, 0)).toBe(0);
    }
    const last = rows[rows.length - 1] as string[];
    expect(last.slice(1, 3)).toEqual(['Balance', 'Total balance']);
    const balances = computeBalances(everyExpense(log.state));
    const order = [ids.ana, ids.ben, ids.chloe, ids.dan];
    expect(last.slice(9, -1).map((c) => Math.round(Number(c) * 100))).toEqual(
      order.map((id) => balances.get(id)),
    );
    // Column sums over all entries equal the balance row.
    const sums = order.map((_, i) =>
      rows.slice(1, -1).reduce((total, row) => total + Math.round(Number(row[9 + i]) * 100), 0),
    );
    expect(sums).toEqual(order.map((id) => balances.get(id)));
  });

  it('numbers a repeated member name so headers stay unique', () => {
    const log = world({ name: 'Twins', members: ['Sam', 'Sam'] });
    const header = parseCsv(
      buildExpensesCsv(log.state, everyExpense(log.state)).text,
    )[0] as string[];
    expect(header.slice(9, -1)).toEqual(['Sam', 'Sam (2)']);
  });

  it('exports a group with no entries as a header and a zero balance row', () => {
    const log = world({ name: 'Empty', members: ['Ana'] });
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    expect(rows).toHaveLength(2);
    expect(rows[1]?.slice(9, -1)).toEqual(['0.00']);
  });

  it('writes a 3 decimal base currency with 3 decimals', () => {
    const log = world({ name: 'Kuwait', currency: 'KWD', members: ['Ana', 'Ben'] });
    const a = log.id('Ana');
    const b = log.id('Ben');
    log.expense({
      title: 'Tea',
      amount: 1001,
      payers: { [a]: 1001 },
      shares: { [a]: 501, [b]: 500 },
    });
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    expect(rows[1]?.slice(5, 7)).toEqual(['KWD 1.001', '1.001']);
    expect(rows[1]?.slice(9, -1)).toEqual(['0.500', '-0.500']);
  });

  it('writes a 0 decimal base currency with no fraction', () => {
    const log = world({ name: 'Tokyo', currency: 'JPY', members: ['Ana', 'Ben'] });
    const a = log.id('Ana');
    const b = log.id('Ben');
    log.expense({
      title: 'Sushi',
      amount: 3001,
      payers: { [a]: 3001 },
      shares: { [a]: 1500, [b]: 1501 },
    });
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    expect(rows[1]?.slice(5, 7)).toEqual(['JPY 3001', '3001']);
    expect(rows[1]?.slice(9, -1)).toEqual(['1501', '-1501']);
  });
});

describe('expenses CSV with sub-categories (D37)', () => {
  it('writes the top-level category, then the sub-category or nothing', () => {
    const { log } = subcategoryLog();
    const rows = parseCsv(buildExpensesCsv(log.state, everyExpense(log.state)).text);
    const cells = (title: string) => (rows.find((r) => r[2] === title) as string[]).slice(3, 5);
    expect(cells('Water bill')).toEqual(['Utilities', 'Water']);
    expect(cells('Bin fee')).toEqual(['Utilities', 'Bins']);
    expect(cells('Jabs')).toEqual(['Pets', 'Vet']);
    expect(cells('Meter reading')).toEqual(['Utilities', '']);
  });
});

describe('balances CSV', () => {
  it('lists each member with a plain decimal balance and a status', () => {
    const { log, ids } = scenario();
    const rows = parseCsv(buildBalancesCsv(everyExpense(log.state)).text);
    expect(rows[0]).toEqual(['Member', 'Balance (GBP)', 'Currency', 'Status']);
    const balances = computeBalances(everyExpense(log.state));
    expect(rows).toHaveLength(5);
    for (const row of rows.slice(1)) {
      expect(row[1]).toMatch(/^-?\d+\.\d{2}$/);
      expect(row[2]).toBe('GBP');
      const cents = Math.round(Number(row[1]) * 100);
      expect(row[3]).toBe(cents > 0 ? 'Is owed' : cents < 0 ? 'Owes' : 'Settled');
    }
    expect(rows[1]?.[0]).toBe('Ana');
    expect(Math.round(Number(rows[1]?.[1]) * 100)).toBe(balances.get(ids.ana));
    expect(rows[2]?.[0]).toBe("'=SUM(1+1)");
  });

  it('leaves out an archived member with no balance', () => {
    const log = world({ name: 'Flat', members: ['Ana', 'Left'] });
    const left = log.id('Left');
    log.add(left, 'member.archived', 'member', { reason: 'manual' });
    const rows = parseCsv(buildBalancesCsv(everyExpense(log.state)).text);
    expect(rows.map((r) => r[0])).toEqual(['Member', 'Ana']);
    expect(rows[1]?.slice(1)).toEqual(['0.00', 'GBP', 'Settled']);
  });
});

describe('budgets CSV', () => {
  it('lists each budget with the spending of the month that holds today', () => {
    const { log } = budgetLog();
    const rows = parseCsv(buildBudgetsCsv(everyExpense(log.state), '2026-03-20').text);
    expect(rows).toEqual([
      ['Budget for', 'Budget per month (GBP)', 'Month', 'Spent (GBP)', 'Left (GBP)', 'Status'],
      ['Whole group', '60.00', '2026-03', '70.00', '-10.00', 'Over budget'],
      ['Food', '50.00', '2026-03', '40.00', '10.00', 'Within budget'],
    ]);
  });

  it('shows no spending for a month with no expense, and only a header with no budget', () => {
    const { log } = budgetLog();
    const quiet = parseCsv(buildBudgetsCsv(everyExpense(log.state), '2026-05-01').text);
    expect(quiet[1]).toEqual(['Whole group', '60.00', '2026-05', '0.00', '60.00', 'Within budget']);
    const none = world({ name: 'Empty', members: ['Ana'] });
    expect(parseCsv(buildBudgetsCsv(everyExpense(none.state), '2026-05-01').text)).toHaveLength(1);
  });
});
