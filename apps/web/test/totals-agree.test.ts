import { countedState, isOpenReceipt, type ProjectionState } from '@balance/core';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runProgram, steps } from './any-history';
import { expenseList, groupDays, isUpcomingRow, sumOf } from '../src/features/expenses/list';
import { buildBalancesCsv, buildExpensesCsv } from '../src/features/export/csv';
import { buildPrintModel } from '../src/features/export/print';
import { balanceRows } from '../src/features/import/backup-check';
import { buildBalanceView } from '../src/features/settlements/model';
import { summaryOf } from '../src/features/summary/view';

/*
 * Every place that shows a total or a balance says the same, for any history and on any day.
 * The histories are random (packages/core/test/projection/program.ts): refunds, foreign amounts,
 * open receipts, deletes and undo, imports, on dates before and after "today". A new screen,
 * export or message that shows such an amount gets a line here.
 */

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const ALL = { from: null, to: null };
/** The dates in the histories run from 10 to 16 January. */
const today = fc.integer({ min: 9, max: 17 }).map((d) => `2026-01-${String(d).padStart(2, '0')}`);

/** Any group history, looked at on any day around its dates. */
function onAnyDay(check: (state: ProjectionState, day: string) => void): void {
  fc.assert(
    fc.property(steps(25), today, (program, day) => check(runProgram(program).state, day)),
    { numRuns: 200 },
  );
}

const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);

/** The amounts that are not 0, by member. */
const nonZero = (amounts: Iterable<readonly [string, number]>) =>
  Object.fromEntries([...amounts].filter(([, amount]) => amount !== 0));

/** The cells of a CSV file. The histories use no text that needs quotes. */
const cellsOf = (csv: string) =>
  csv
    .slice(1)
    .trimEnd()
    .split('\r\n')
    .map((line) => line.split(','));

/** The Expenses rows that count on `day`. An open receipt is listed but is not spending yet. */
function spendingRows(state: ProjectionState, day: string) {
  const { rows } = expenseList(state, '', day);
  return rows.filter((row) => {
    const split = state.expenses[row.id]?.data.split;
    return !isUpcomingRow(row, day) && split !== undefined && !isOpenReceipt(split);
  });
}

describe('amounts shown in more than one place agree', () => {
  it('the Expenses total is the Summary total', () => {
    onAnyDay((state, day) => {
      const summary = summaryOf(countedState(state, day), ALL);

      expect(sumOf(spendingRows(state, day))).toBe(summary.total);
    });
  });

  it('the day totals in Expenses are the days of Summary', () => {
    onAnyDay((state, day) => {
      const rows = spendingRows(state, day);
      const listed = groupDays(rows, rows, day).map((d) => [d.date, d.total]);
      const { byDay } = summaryOf(countedState(state, day), ALL);

      expect(Object.fromEntries(listed)).toEqual(
        Object.fromEntries(byDay.map((d) => [d.date, d.total])),
      );
    });
  });

  it('what members paid and their shares both add up to the spending', () => {
    onAnyDay((state, day) => {
      const { total, byMember } = summaryOf(countedState(state, day), ALL);

      expect(sum(byMember.map((m) => m.share))).toBe(total);
      expect(sum(byMember.map((m) => m.paid))).toBe(total);
    });
  });

  it('a balance is what a member paid less their share, and the payments they sent', () => {
    onAnyDay((state, day) => {
      const counted = countedState(state, day);
      const expected = new Map(
        summaryOf(counted, ALL).byMember.map((m) => [m.memberId, m.paid - m.share]),
      );
      const move = (id: string, by: number) => expected.set(id, (expected.get(id) ?? 0) + by);
      for (const { deleted, data } of Object.values(state.settlements)) {
        if (deleted) continue;
        move(data.from_member_id, data.base_amount);
        move(data.to_member_id, -data.base_amount);
      }

      expect(nonZero(buildBalanceView(counted, '').balances)).toEqual(nonZero(expected));
    });
  });

  it('Balances, the printed summary and the restore preview hold the same balances', () => {
    onAnyDay((state, day) => {
      vi.setSystemTime(new Date(`${day}T12:00:00Z`));
      const counted = countedState(state, day);
      const { rows } = buildBalanceView(counted, '');
      const shown = rows.map((r) => r.amount).filter(Boolean);

      expect(sum(shown)).toBe(0);
      const printed = buildPrintModel(counted, ALL, day).balances.map((r) => r.amount);
      expect(printed.filter(Boolean)).toEqual(shown);
      const restored = balanceRows(state).map((r) => r.amount);
      expect(restored.filter(Boolean)).toEqual(shown);
    });
  });

  it('the last row of the expenses CSV is the balances CSV', () => {
    onAnyDay((state, day) => {
      const counted = countedState(state, day);
      const [, ...members] = cellsOf(buildBalancesCsv(counted).text);
      const ledger = cellsOf(buildExpensesCsv(state, counted).text);
      const [header = [], last = []] = [ledger[0], ledger.at(-1)];

      const balances = members.map(([name = '', balance]) => [name, Number(balance)] as const);
      const totals = header.map((name, i) => [name, Number(last[i])] as const);
      const names = new Set(balances.map(([name]) => name));
      expect(nonZero(totals.filter(([name]) => names.has(name)))).toEqual(nonZero(balances));
    });
  });
});
