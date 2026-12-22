import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  emptyState,
  everyExpense,
  PERCENT_TOTAL,
  summarize,
  type ExpenseRecord,
  type MemberRecord,
  type SummarySource,
} from '../../src/index';
import {
  body,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  settlementPayload,
  uid,
  type LogBuilder,
} from '../projection/builders';
import { fcParams } from '../support/fc-config';

const ALL = { from: null, to: null } as const;

let counter = 0;
function fresh(): string {
  counter += 1;
  return uid(KIND.entity, 70_000 + counter);
}

function addExpense(
  log: LogBuilder,
  amount: number,
  payer: string,
  shares: [string, number][],
  extra: Record<string, unknown> = {},
): string {
  const id = fresh();
  log.add(id, body('expense.created', expensePayload(amount, payer, shares, extra)));
  return id;
}

describe('summarize with a real log', () => {
  it('counts shares and payments, skips deleted expenses and settlements', () => {
    const { log, ana, ben } = flatGroup();
    const custom = uid(KIND.entity, 123);
    log.add(custom, body('category.created', { name: 'Pets', icon: '🐶' }));
    addExpense(log, 9000, ana, [
      [ana, 4500],
      [ben, 4500],
    ]);
    addExpense(log, 2000, ben, [[ana, 2000]], { category_id: custom, expense_date: '2026-02-03' });
    const gone = addExpense(log, 5000, ana, [[ana, 5000]]);
    log.add(gone, body('expense.deleted'));
    log.add(fresh(), body('settlement.created', settlementPayload(ben, ana, 1000)));

    const s = summarize(everyExpense(log.state), ALL);
    expect(s.currency).toBe('EUR');
    expect(s.total).toBe(11000);
    expect(s.count).toBe(2);
    expect(s.byMember).toEqual([
      { memberId: ana, name: 'Ana', share: 6500, paid: 9000 },
      { memberId: ben, name: 'Ben', share: 4500, paid: 2000 },
    ]);
    expect(s.byMonth).toEqual([
      { month: '2026-01', total: 9000 },
      { month: '2026-02', total: 2000 },
    ]);
    expect(s.byDay).toEqual([
      { date: '2026-01-10', total: 9000, count: 1 },
      { date: '2026-02-03', total: 2000, count: 1 },
    ]);
    const pets = s.byCategory.find((c) => c.categoryId === custom);
    expect(pets).toMatchObject({ name: 'Pets', icon: '🐶', total: 2000, count: 1 });
    // 9000 of 11000 is 81.8181..%, 2000 of 11000 is 18.1818..%.
    expect(s.byCategory.map((c) => c.percent)).toEqual([8182, 1818]);
  });

  it('leaves out an open receipt until every line has a member', () => {
    const { log, ana, ben } = flatGroup();
    addExpense(log, 900, ana, [[ben, 900]]);
    const line = { item_id: uid(KIND.item, 1), price: 1000, assignees: [] };
    const split = {
      method: 'item',
      inputs: { items: [line], discount: 0, tax: 0, tax_included: false, tip: 0 },
    };
    addExpense(log, 1000, ana, [[ana, 1000]], { split });
    const s = summarize(everyExpense(log.state), ALL);
    expect([s.total, s.count]).toEqual([900, 1]);
    expect(s.byMember.map((m) => [m.share, m.paid])).toEqual([
      [0, 900],
      [900, 0],
    ]);
  });

  it('keeps an archived member who paid, and drops one with no spending', () => {
    const { log, ana } = flatGroup();
    const chi = uid(KIND.member, 3);
    const dan = uid(KIND.member, 4);
    log.add(chi, body('member.added', memberPayload('Chi')));
    log.add(dan, body('member.added', memberPayload('Dan')));
    addExpense(log, 700, chi, [[ana, 700]]);
    log.add(chi, body('member.archived', { reason: 'manual' }));
    log.add(dan, body('member.archived', { reason: 'manual' }));
    const s = summarize(everyExpense(log.state), ALL);
    expect(s.byMember.map((m) => m.name)).toEqual(['Ana', 'Ben', 'Chi']);
    expect(s.byMember[2]).toMatchObject({ share: 0, paid: 700 });
  });

  it('treats an unknown category id as other', () => {
    const { log, ana } = flatGroup();
    addExpense(log, 1000, ana, [[ana, 1000]]);
    const s = summarize(everyExpense(log.state), ALL);
    expect(s.byCategory).toHaveLength(1);
    expect(s.byCategory[0]).toMatchObject({ categoryId: 'other', name: 'Other', percent: 10000 });
  });

  it('applies the date range to the expense date, both ends inclusive', () => {
    const { log, ana } = flatGroup();
    for (const date of ['2026-01-31', '2026-02-01', '2026-02-28', '2026-03-01']) {
      addExpense(log, 100, ana, [[ana, 100]], { expense_date: date });
    }
    const s = summarize(everyExpense(log.state), { from: '2026-02-01', to: '2026-02-28' });
    expect(s.total).toBe(200);
    expect(s.byMonth).toEqual([{ month: '2026-02', total: 200 }]);
    expect(s.byDay.map((d) => d.date)).toEqual(['2026-02-01', '2026-02-28']);
  });

  it('fills empty months, or leaves them out on request', () => {
    const { log, ana } = flatGroup();
    addExpense(log, 100, ana, [[ana, 100]], { expense_date: '2025-11-30' });
    addExpense(log, 300, ana, [[ana, 300]], { expense_date: '2026-02-01' });
    expect(summarize(everyExpense(log.state), ALL).byMonth.map((m) => [m.month, m.total])).toEqual([
      ['2025-11', 100],
      ['2025-12', 0],
      ['2026-01', 0],
      ['2026-02', 300],
    ]);
    expect(
      summarize(everyExpense(log.state), ALL, { fillEmptyMonths: false }).byMonth,
    ).toHaveLength(2);
  });

  it('gives an empty summary for an empty range', () => {
    const { log } = flatGroup();
    const s = summarize(everyExpense(log.state), { from: '2026-05-01', to: '2026-05-31' });
    expect(s).toMatchObject({ total: 0, count: 0, byCategory: [] });
    expect(s.byMonth).toEqual([{ month: '2026-05', total: 0 }]);
    expect(s.byDay).toEqual([]);
    expect(s.byMember.map((m) => [m.share, m.paid])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });
});

describe('refunds', () => {
  it('reduce the totals, and a full refund cancels the expense', () => {
    const { log, ana, ben } = flatGroup();
    const shares: [string, number][] = [
      [ana, 500],
      [ben, 500],
    ];
    addExpense(log, 1000, ana, shares);
    addExpense(log, -1000, ana, [
      [ana, -500],
      [ben, -500],
    ]);
    const s = summarize(everyExpense(log.state), ALL);
    expect(s.total).toBe(0);
    expect(s.byCategory[0]?.total).toBe(0);
    expect(s.byCategory[0]?.percent).toBe(0);
    expect(s.byMember.map((m) => m.share)).toEqual([0, 0]);
    // The refund shares the day of the expense: the day nets to 0 with two expenses.
    expect(s.byDay).toEqual([{ date: '2026-01-10', total: 0, count: 2 }]);
  });

  it('gives a negative category no share of the percentages', () => {
    const { log, ana } = flatGroup();
    const custom = uid(KIND.entity, 124);
    log.add(custom, body('category.created', { name: 'Back', icon: '↩' }));
    addExpense(log, 3000, ana, [[ana, 3000]]);
    addExpense(log, -500, ana, [[ana, -500]], { category_id: custom });
    const s = summarize(everyExpense(log.state), ALL);
    expect(s.total).toBe(2500);
    expect(s.byCategory.map((c) => [c.total, c.percent])).toEqual([
      [3000, PERCENT_TOTAL],
      [-500, 0],
    ]);
  });
});

/** Minimal source with hand-made expenses, so category ids can be any string. */
function source(
  expenses: readonly {
    cat: string;
    amount: number;
    date: string;
    a: number;
    deleted: boolean;
  }[],
): SummarySource {
  const m1 = uid(KIND.member, 1);
  const m2 = uid(KIND.member, 2);
  const member = (id: string, name: string) =>
    ({ id, archived: false, data: { name } }) as unknown as MemberRecord;
  const records: Record<string, ExpenseRecord> = {};
  expenses.forEach((e, i) => {
    const id = uid(KIND.entity, i + 1);
    const first = Math.trunc(e.amount / 2);
    const lines = (a: number) => [
      { member_id: m1, amount: a, base_amount: a },
      { member_id: m2, amount: e.amount - a, base_amount: e.amount - a },
    ];
    records[id] = {
      id,
      deleted: e.deleted,
      data: {
        category_id: e.cat,
        expense_date: e.date,
        base_amount: e.amount,
        payers: [{ member_id: m1, amount: e.amount, base_amount: e.amount }],
        shares: lines(first),
        split: {
          method: 'equal',
          inputs: { participants: [{ member_id: m1 }, { member_id: m2 }] },
        },
      },
    } as unknown as ExpenseRecord;
  });
  return everyExpense({
    ...emptyState(),
    group: { data: { base_currency: 'EUR' } } as unknown as SummarySource['group'],
    members: { [m1]: member(m1, 'Ana'), [m2]: member(m2, 'Ben') },
    expenses: records,
  });
}

describe('summarize with seed ids', () => {
  it('uses seed icons and labels', () => {
    const s = summarize(
      source([{ cat: 'rent', amount: 600, date: '2026-01-01', a: 0, deleted: false }]),
      ALL,
    );
    expect(s.byCategory[0]).toMatchObject({ categoryId: 'rent', name: 'Rent', icon: '🏠' });
  });
});

const expenseArb = fc.record({
  cat: fc.constantFrom('food', 'rent', 'fuel', 'other', 'nope', '__proto__', 'x-y'),
  amount: fc.integer({ min: -9_999_999, max: 9_999_999 }).filter((n) => n !== 0),
  date: fc
    .tuple(fc.integer({ min: 2024, max: 2027 }), fc.integer({ min: 1, max: 12 }))
    .map(([y, m]) => `${y}-${String(m).padStart(2, '0')}-15`),
  a: fc.nat(),
  deleted: fc.boolean(),
});

describe('summarize properties', () => {
  it('category, month and member totals all add up to the grand total', () => {
    fc.assert(
      fc.property(fc.array(expenseArb, { maxLength: 30 }), (list) => {
        const s = summarize(source(list), ALL);
        const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
        const live = list.filter((e) => !e.deleted);
        expect(s.total).toBe(sum(live.map((e) => e.amount)));
        expect(sum(s.byCategory.map((c) => c.total))).toBe(s.total);
        expect(sum(s.byMonth.map((m) => m.total))).toBe(s.total);
        expect(sum(s.byDay.map((d) => d.total))).toBe(s.total);
        expect(sum(s.byDay.map((d) => d.count))).toBe(s.count);
        expect(s.byDay.map((d) => d.date)).toEqual([...new Set(s.byDay.map((d) => d.date))].sort());
        expect(sum(s.byMember.map((m) => m.share))).toBe(s.total);
        expect(sum(s.byMember.map((m) => m.paid))).toBe(s.total);
        expect(sum(s.byCategory.map((c) => c.count))).toBe(live.length);
      }),
      fcParams(),
    );
  });

  it('percentages sum to exactly 100.00% when any category is positive', () => {
    fc.assert(
      fc.property(fc.array(expenseArb, { maxLength: 30 }), (list) => {
        const s = summarize(source(list), ALL);
        const percent = s.byCategory.reduce((a, c) => a + c.percent, 0);
        const anyPositive = s.byCategory.some((c) => c.total > 0);
        expect(percent).toBe(anyPositive ? PERCENT_TOTAL : 0);
        for (const c of s.byCategory) expect(c.percent).toBeGreaterThanOrEqual(0);
      }),
      fcParams(),
    );
  });

  it('a narrower range never gains spending: ranges split the total', () => {
    fc.assert(
      fc.property(fc.array(expenseArb, { maxLength: 20 }), (list) => {
        const src = source(list);
        const all = summarize(src, ALL).total;
        const first = summarize(src, { from: null, to: '2025-12-31' }).total;
        const rest = summarize(src, { from: '2026-01-01', to: null }).total;
        expect(first + rest).toBe(all);
      }),
      fcParams(),
    );
  });
});
