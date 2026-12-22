import { everyExpense } from '@balance/core';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { buildPrintModel, downloadText, REVOKE_DELAY_MS } from '../src/features/export';
import { blobBytes, budgetLog, richLog } from './export-support';
import { world } from './world';

describe('print model budgets', () => {
  it('compares spending with each budget when the period is one whole month', () => {
    const { log } = budgetLog();
    const model = buildPrintModel(
      everyExpense(log.state),
      { from: '2026-03-01', to: '2026-03-31' },
      '2026-04-02',
    );
    expect(model.budgets.noteText).toBe('Spending is counted for March 2026.');
    expect(model.budgets.rows).toEqual([
      {
        key: expect.any(String),
        name: 'Whole group',
        amountText: '£\u202f60.00',
        spentText: '£\u202f70.00',
        statusText: 'Over budget by £\u202f10.00',
        over: true,
      },
      {
        key: expect.any(String),
        name: 'Food',
        amountText: '£\u202f50.00',
        spentText: '£\u202f40.00',
        statusText: '£\u202f10.00 left',
        over: false,
      },
    ]);
  });

  it('shows the budget amounts alone for a period that is not one month', () => {
    const { log } = budgetLog();
    const model = buildPrintModel(everyExpense(log.state), { from: null, to: null }, '2026-04-02');
    expect(model.budgets.rows.map((r) => [r.name, r.amountText, r.spentText])).toEqual([
      ['Whole group', '£\u202f60.00', null],
      ['Food', '£\u202f50.00', null],
    ]);
    expect(model.budgets.noteText).toMatch(/one whole month/);
  });

  it('has no rows for a group without a budget', () => {
    const { log } = richLog();
    expect(
      buildPrintModel(everyExpense(log.state), { from: null, to: null }, '2026-12-05').budgets.rows,
    ).toEqual([]);
  });
});

describe('print model', () => {
  it('holds the group name, balances, transfers, expenses, and category totals', () => {
    const { log, ana, ben, chloe } = richLog();
    const model = buildPrintModel(everyExpense(log.state), { from: null, to: null }, '2026-12-05');
    expect(model.groupName).toBe('Rich flat 2026');
    expect(model.currency).toBe('GBP');
    expect(model.madeOn).toBe('Made on 5 Dec 2026');
    expect(model.balances.map((b) => b.name)).toEqual(['Ana', 'Ben', 'Chloe']);
    expect(model.balances.reduce((sum, b) => sum + b.amount, 0)).toBe(0);
    // Transfers settle every balance.
    const net = new Map<string, number>(
      [ana, ben, chloe].map((id) => [log.state.members[id]?.data.name as string, 0]),
    );
    for (const t of model.transfers) {
      net.set(t.from, (net.get(t.from) ?? 0) + t.amount);
      net.set(t.to, (net.get(t.to) ?? 0) - t.amount);
    }
    for (const b of model.balances) expect((net.get(b.name) ?? 0) + b.amount).toBe(0);
    expect(model.transfers.length).toBeGreaterThan(0);
    expect(model.transfers[0]?.text).toMatch(/^\w+ pays \w+ £\u202f\d/);
  });

  it('lists live expenses by date, marks refunds and foreign amounts, and leaves out deleted ones', () => {
    const { log } = richLog();
    const model = buildPrintModel(everyExpense(log.state), { from: null, to: null }, '2026-12-05');
    const titles = model.expenses.map((e) => e.title);
    expect(titles).not.toContain('Deleted');
    expect(titles).toContain('Restored');
    expect(titles).not.toContain('Mistake');
    const dates = model.expenses.map((e) => e.date);
    expect(dates).toEqual([...dates].sort());
    const sushi = model.expenses.find((e) => e.title === 'Sushi');
    expect(sushi?.amountText).toBe('JPY\u202f4,500');
    expect(sushi?.baseText).toMatch(/^GBP\u202f/);
    const taxi = model.expenses.find((e) => e.title === 'Taxi');
    expect(taxi?.amountText).toBe('KWD\u202f12.345');
    expect(model.expenses.find((e) => e.title === 'Refund')?.refund).toBe(true);
    const dinner = model.expenses.find((e) => e.title.startsWith('Dinner'));
    expect(dinner?.paidBy).toBe('Ana; Ben');
    expect(dinner?.baseText).toBe('');
  });

  it('follows the date range for expenses and categories, not for balances', () => {
    const { log } = richLog();
    const all = buildPrintModel(everyExpense(log.state), { from: null, to: null }, '2026-12-05');
    const some = buildPrintModel(
      everyExpense(log.state),
      { from: '2026-01-05', to: '2026-01-05' },
      '2026-12-05',
    );
    expect(some.expenses.length).toBeLessThan(all.expenses.length);
    expect(some.expenses.every((e) => e.date === '5 Jan 2026')).toBe(true);
    expect(some.balances).toEqual(all.balances);
    expect(some.transfers).toEqual(all.transfers);
    expect(some.periodText).toBe('5 Jan 2026 to 5 Jan 2026');
    const count = some.categories.reduce((n, c) => n + c.count, 0);
    expect(count).toBe(some.expenseCount);
    expect(some.expenseCount).toBe(some.expenses.length);
  });

  it('describes open ranges and the period of all dates', () => {
    const { log } = richLog();
    expect(
      buildPrintModel(everyExpense(log.state), { from: '2026-01-02', to: null }, 'x').periodText,
    ).toBe('From 2 Jan 2026');
    expect(
      buildPrintModel(everyExpense(log.state), { from: null, to: '2026-01-02' }, 'x').periodText,
    ).toBe('Until 2 Jan 2026');
    const open = buildPrintModel(everyExpense(log.state), { from: null, to: null }, 'x').periodText;
    expect(open).toMatch(/^\d+ \w+ \d{4} to \d+ \w+ \d{4}$/);
    const empty = world({ name: 'Empty', members: ['Ana'] });
    const none = buildPrintModel(everyExpense(empty.state), { from: null, to: null }, 'x');
    expect(none.periodText).toBe('All dates');
    expect(none.expenses).toEqual([]);
    expect(none.transfers).toEqual([]);
    expect(none.categories).toEqual([]);
  });

  it('keeps hostile names as plain text', () => {
    const log = world({ name: '=Group', members: ['=Ana', '<b>Ben</b>'] });
    const a = log.id('=Ana');
    const b = log.id('<b>Ben</b>');
    log.expense({
      title: '<img src=x>',
      amount: 1000,
      payers: { [a]: 1000 },
      shares: { [a]: 500, [b]: 500 },
    });
    const model = buildPrintModel(everyExpense(log.state), { from: null, to: null }, 'x');
    expect(model.groupName).toBe('=Group');
    expect(model.expenses[0]?.title).toBe('<img src=x>');
    expect(model.transfers[0]?.text).toContain('<b>Ben</b>');
  });
});

describe('download', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('hands a Blob to a link with download, clicks it once, and revokes the URL', async () => {
    vi.useFakeTimers();
    let blob: Blob | undefined;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      blob = b as Blob;
      return 'blob:test';
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clicked: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ href: this.href, download: this.download });
    });

    downloadText('﻿a,b\r\n', 'file.csv');
    expect(create).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([{ href: 'blob:test', download: 'file.csv' }]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(REVOKE_DELAY_MS);
    expect(revoke).toHaveBeenCalledWith('blob:test');
    expect(blob?.type).toBe('text/csv;charset=utf-8');
    vi.useRealTimers();
    const bytes = await blobBytes(blob as Blob);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
});
