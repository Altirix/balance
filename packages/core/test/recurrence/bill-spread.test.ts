import { describe, expect, it } from 'vitest';
import { spreadBill, type BillLine, type BillRun } from '../../src/bill-spread';

/** Monthly runs on the 26th, periods 26th to 25th (as an energy supplier bills). */
function monthly(months: readonly string[], amount: number, estimate = false): BillRun[] {
  return months.map((m) => {
    const [y, mo] = m.split('-').map(Number) as [number, number];
    const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
    return { id: m, start: `${m}-26`, end: `${next}-25`, amount, estimate };
  });
}

const charge = (amount: number, from: string, to: string): BillLine => ({
  kind: 'charge',
  amount,
  from,
  to,
});
const credit = (amount: number, from: string, to: string): BillLine => ({
  kind: 'credit',
  amount,
  from,
  to,
});

describe('spreading a bill over the runs (16 Dec, bill reader)', () => {
  it('replaces the estimate of the run a monthly bill covers', () => {
    const runs = monthly(['2026-01', '2026-02'], 15000, true);
    const { changes, outside } = spreadBill([charge(12951, '2026-01-26', '2026-02-25')], runs);
    expect(changes).toEqual([
      {
        id: '2026-01',
        before: 15000,
        after: 12951,
        shares: [{ line: 0, amount: 12951 }],
        replacesEstimate: true,
      },
    ]);
    expect(outside).toEqual([0]);
  });

  it('adds two lines of one period (a price change mid-month) to one run', () => {
    const runs = monthly(['2026-03'], 9000, true);
    const lines = [
      charge(4000, '2026-03-26', '2026-03-31'),
      charge(6123, '2026-04-01', '2026-04-25'),
    ];
    expect(spreadBill(lines, runs).changes[0]?.after).toBe(10123);
  });

  it('spreads a six-monthly bill over the Direct Debit runs by days, to the penny', () => {
    // Monthly runs on the 5th at a set 9.45; the bill covers 5 Jun to 4 Dec (183 days).
    const runs: BillRun[] = [
      ['2026-06-05', '2026-07-04'],
      ['2026-07-05', '2026-08-04'],
      ['2026-08-05', '2026-09-04'],
      ['2026-09-05', '2026-10-04'],
      ['2026-10-05', '2026-11-04'],
      ['2026-11-05', '2026-12-04'],
    ].map(([start, end]) => ({
      id: start as string,
      start: start as string,
      end: end as string,
      amount: 945,
      estimate: true,
    }));
    const { changes } = spreadBill([charge(5205, '2026-06-05', '2026-12-04')], runs);
    const days = [30, 31, 31, 30, 31, 30];
    changes.forEach((c, i) => {
      expect(Math.abs(c.after - (5205 * (days[i] as number)) / 183)).toBeLessThan(1);
    });
    expect(changes.reduce((s, c) => s + c.after, 0)).toBe(5205);
  });

  it('corrects real amounts with a rebill: reversals and a long recharge net out per run', () => {
    const runs = monthly(['2025-10', '2025-11'], 0, false).map((r, i) => ({
      ...r,
      amount: [5000, 6000][i] as number,
    }));
    const lines = [
      credit(5000, '2025-10-26', '2025-11-25'),
      credit(6000, '2025-11-26', '2025-12-25'),
      charge(11001, '2025-10-26', '2025-12-25'),
    ];
    const { changes } = spreadBill(lines, runs);
    expect(changes.map((c) => c.after).reduce((a, b) => a + b, 0)).toBe(11001);
    expect(changes.map((c) => c.after - c.before).reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('lowers an old run with a credit for its dates and keeps what no run covers outside', () => {
    const runs = monthly(['2024-01'], 8000, false);
    const { changes, outside } = spreadBill([credit(3100, '2023-12-26', '2024-02-25')], runs);
    // 62 days, 31 of them in the run.
    expect(changes).toMatchObject([{ id: '2024-01', before: 8000, after: 6450 }]);
    expect(outside).toEqual([-1550]);
  });

  it('puts a one day line whole on the run that holds the day, and leaves other runs out', () => {
    const runs = monthly(['2025-05', '2025-06'], 7000, false);
    const { changes } = spreadBill([credit(12759, '2025-06-30', '2025-06-30')], runs);
    expect(changes).toMatchObject([{ id: '2025-06', after: 7000 - 12759 }]);
  });
});
