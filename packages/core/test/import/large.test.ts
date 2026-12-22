import { describe, expect, it } from 'vitest';
import {
  MAX_IMPORT_CELL_LENGTH,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
} from '@balance/schema';
import { everyExpense, parseSplitwiseCsv, planSplitwiseImport } from '../../src/index';
import { balancesByCurrency, columnIds, options, startGroup } from './helpers';
import { renderSplitwiseCsv, ledgerTotals, type Ledger, type LedgerExpense } from './ledger';

/** A ledger with `rows` expenses among `members` members, generated without randomness. */
function bigLedger(rows: number, members: number): Ledger {
  const names = Array.from({ length: members }, (_, i) => `Member ${i + 1}`);
  const list: LedgerExpense[] = [];
  for (let r = 0; r < rows; r++) {
    const amount = 100 + ((r * 7919) % 99_901);
    const payer = r % members;
    const paid = names.map((_, i) => (i === payer ? amount : 0));
    const base = Math.floor(amount / members);
    const owed = names.map((_, i) => base + (i < amount - base * members ? 1 : 0));
    list.push({
      kind: 'expense',
      day: r % 360,
      currency: r % 5 === 0 ? 'EUR' : 'GBP',
      description: `Row ${r}, "quoted" =1+${r}`,
      category: 'Groceries',
      paid,
      owed,
    });
  }
  return { names, rows: list };
}

describe('very large Splitwise files (generated, not stored)', () => {
  it('reads and imports a file close to the row limit, balances exact', () => {
    const ledger = bigLedger(MAX_IMPORT_ROWS - 10, 12);
    const text = renderSplitwiseCsv(ledger);
    const parsed = parseSplitwiseCsv(text);
    if (!parsed.ok) throw new Error(parsed.error.code);
    expect(parsed.file.rows).toHaveLength(MAX_IMPORT_ROWS - 10);
    const plan = planSplitwiseImport(parsed.file, options(parsed.file, { rates: { EUR: '0.85' } }));
    expect(plan.blockers).toEqual([]);
    expect(plan.counts.events).toBe(12 + MAX_IMPORT_ROWS - 10 + 1);
    const { log } = startGroup('GBP');
    log.push(plan.events);
    const ids = columnIds(plan);
    const projected = balancesByCurrency(everyExpense(log.state));
    for (const [currency, sums] of ledgerTotals(ledger)) {
      sums.forEach((v, i) => expect(projected.get(currency)?.get(ids[i] as string)).toBe(v));
    }
  }, 120_000);

  it('stops a file with one row over the limit', () => {
    const text = renderSplitwiseCsv(bigLedger(MAX_IMPORT_ROWS, 2));
    expect(parseSplitwiseCsv(text)).toMatchObject({ ok: false, error: { code: 'TOO_MANY_ROWS' } });
  });

  it('stops a file over the byte limit before reading it', () => {
    const header = 'Date,Description,Category,Cost,Currency,Ana,Ben\n';
    const text = header + 'x'.repeat(MAX_IMPORT_FILE_BYTES);
    expect(parseSplitwiseCsv(text)).toMatchObject({ ok: false, error: { code: 'FILE_TOO_LARGE' } });
    expect(parseSplitwiseCsv(new TextEncoder().encode(text))).toMatchObject({
      ok: false,
      error: { code: 'FILE_TOO_LARGE' },
    });
  });

  it('stops a header with too many member columns, and a cell over the length limit', () => {
    const names = Array.from({ length: MAX_IMPORT_COLUMNS - 4 }, (_, i) => `M${i}`);
    const wide = `Date,Description,Category,Cost,Currency,${names.join(',')}\n`;
    expect(parseSplitwiseCsv(wide)).toMatchObject({ error: { code: 'TOO_MANY_COLUMNS' } });
    const long = `Date,Description,Category,Cost,Currency,Ana\n2026-01-01,"${'a'.repeat(MAX_IMPORT_CELL_LENGTH + 1)}",General,1,GBP,0\n`;
    expect(parseSplitwiseCsv(long)).toMatchObject({ error: { code: 'CELL_TOO_LONG', line: 2 } });
  });

  it('reads a file of many short lines in linear time', () => {
    const text = 'Date,Description,Category,Cost,Currency,Ana\n' + '\n'.repeat(MAX_IMPORT_ROWS - 2);
    const started = performance.now();
    const result = parseSplitwiseCsv(text);
    expect(result.ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
