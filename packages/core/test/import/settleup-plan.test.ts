import { describe, expect, it } from 'vitest';
import { categoryById, type ClientEvent } from '@balance/schema';
import {
  planSettleUpImport,
  requiredSettleUpRates,
  suggestMemberMapping,
  type ImportPlan,
} from '../../src/index';
import { AUTHOR_ID, FILE_SHA } from './helpers';
import {
  fileNets,
  importSettleUp,
  parseSettleUp,
  readySettleUpPlan,
  settleUpFixture,
  settleUpOptions,
} from './settleup-helpers';

function load(name: string) {
  return parseSettleUp(settleUpFixture(name));
}

function codes(list: readonly { code: string }[]): string[] {
  return list.map((i) => i.code);
}

function expenses(plan: ImportPlan) {
  return plan.events.flatMap((e) => (e.type === 'expense.created' ? [e.payload] : []));
}

function settlements(plan: ImportPlan) {
  return plan.events.flatMap((e) => (e.type === 'settlement.created' ? [e.payload] : []));
}

const commit = (plan: ImportPlan): ClientEvent | undefined => plan.events[plan.events.length - 1];

describe('planSettleUpImport with the sample files', () => {
  it('simple: payers and shares from the file, equal splits, balances exact', () => {
    const file = load('simple.csv');
    const plan = readySettleUpPlan(file);
    expect(plan.counts).toEqual({
      rows: 3,
      expenses: 3,
      settlements: 0,
      skipped: 0,
      rowErrors: 0,
      recurringBills: 0,
      runs: 0,
      membersCreated: 3,
      membersMapped: 0,
      membersSkipped: 0,
      events: 7,
    });
    expect(plan.warnings).toEqual([]);
    expect(plan.rows.map((r) => r.split)).toEqual(['equal', 'equal', 'equal']);
    expect(plan.dateRange).toEqual({ from: '2026-03-01', to: '2026-03-03' });
    expect(plan.events.map((e) => e.type)).toEqual([
      'member.added',
      'member.added',
      'member.added',
      'expense.created',
      'expense.created',
      'expense.created',
      'import.committed',
    ]);
    for (const e of plan.events) {
      expect(e.batch_id).toBe(plan.batchId);
      expect(e.author_member_id).toBe(AUTHOR_ID);
    }
    const last = commit(plan);
    expect(last?.type === 'import.committed' && last.payload).toEqual({
      source: 'settleup',
      file_sha256: FILE_SHA,
      event_count: 6,
    });
    const [dinner] = expenses(plan);
    expect(dinner).toMatchObject({
      title: 'Dinner',
      amount: 6000,
      currency: 'GBP',
      rate: '1',
      rate_source: 'provider',
      category_id: categoryById('eating-out').entityId,
    });
    expect(plan.currencies).toHaveLength(1);
    expect(plan.currencies[0]?.members.map((m) => [m.columnSum, m.imported, m.totalRow])).toEqual([
      [2391, 2391, null],
      [-1333, -1333, null],
      [-1058, -1058, null],
    ]);
    const state = importSettleUp(plan, new Map([['GBP', [2391, -1333, -1058]]]));
    expect(state.batches[plan.batchId]?.entities).toHaveLength(6);
  });

  it('several payers: multi-payer expenses, scaled split amounts, an expense for one person', () => {
    const file = load('several-payers.csv');
    const plan = readySettleUpPlan(file, { baseCurrency: 'EUR' });
    expect(plan.counts.expenses).toBe(5);
    expect(plan.warnings.map((w) => [w.code, w.line])).toEqual([
      ['SPLIT_ADJUSTED', 3],
      ['SPLIT_ADJUSTED', 6],
    ]);
    const [groceries, scaled, , self] = expenses(plan);
    expect(groceries?.payers.map((p) => p.amount)).toEqual([6000, 3000]);
    expect(scaled?.amount).toBe(1500);
    expect(scaled?.shares.map((s) => s.amount)).toEqual([375, 375, 375, 375]);
    expect(self?.payers).toHaveLength(1);
    expect(self?.shares).toHaveLength(1);
    importSettleUp(plan, new Map([['EUR', [2691, 592, -3808, 525]]]), 'EUR');
  });

  it('transfers: settlements, a skipped self transfer, a transfer to two people as an expense', () => {
    const file = load('transfers.csv');
    const plan = readySettleUpPlan(file);
    expect(plan.counts).toMatchObject({ rows: 7, expenses: 2, settlements: 4, skipped: 1 });
    expect(plan.skipped).toEqual([{ line: 5, reason: 'ZERO_NET' }]);
    expect(plan.warnings.map((w) => [w.code, w.line])).toEqual([
      ['PAYMENT_AS_EXPENSE', 6],
      ['PAYMENT_AMOUNT_DIFFERS', 7],
    ]);
    const ids = plan.members.map((m) => m.memberId);
    const [ana, ben, cleo] = ids;
    expect(settlements(plan).map((s) => [s.from_member_id, s.to_member_id, s.amount])).toEqual([
      [ben, ana, 1500],
      [cleo, ana, 1000],
      [ben, cleo, 400],
      [cleo, ben, 200],
    ]);
    const made = settlements(plan);
    expect(made.map(({ method, note }) => ({ method, note }))).toEqual(
      made.map(() => ({ method: 'manual', note: null })),
    );
    importSettleUp(plan, new Map([['GBP', [200, -100, -100]]]));
  });

  it('income: negative expenses, so the receiver owes the others', () => {
    const file = load('income.csv');
    const plan = readySettleUpPlan(file);
    expect(expenses(plan).map((e) => e.amount)).toEqual([9000, -3000, -600, -900]);
    const deposit = expenses(plan)[1];
    expect(deposit?.payers.map((p) => p.amount)).toEqual([-3000]);
    expect(deposit?.shares.map((s) => s.amount)).toEqual([-1000, -1000, -1000]);
    expect(plan.rows.map((r) => r.split)).toEqual(['equal', 'equal', 'equal', 'equal']);
    importSettleUp(plan, new Map([['GBP', [4500, -2100, -2400]]]));
  });

  it('multi-currency: file rates where valid, a manual rate where missing, receipts counted', () => {
    const file = load('multi-currency.csv');
    expect(requiredSettleUpRates(file, 'GBP')).toEqual(['KWD']);
    const missing = planSettleUpImport(file, settleUpOptions(file));
    expect(missing.ready).toBe(false);
    expect(codes(missing.blockers)).toEqual(['RATE_MISSING']);
    expect(missing.blockers[0]?.message).toContain('KWD');

    const plan = readySettleUpPlan(file, { rates: { KWD: '2.6' } });
    expect(plan.warnings.map((w) => w.code)).toEqual(['RECEIPTS_NOT_IMPORTED']);
    expect(plan.warnings[0]?.message).toBe(
      '2 rows have a receipt link. Links are not opened and not imported',
    );
    expect(JSON.stringify(plan)).not.toContain('example.com');
    expect(plan.currencies.map((c) => [c.currency, c.rate])).toEqual([
      ['EUR', '0.85'],
      ['GBP', '1'],
      ['JPY', '0.0052'],
      ['KWD', '2.6'],
      ['USD', '0.7891234568'],
    ]);
    const rows = expenses(plan);
    expect(rows.map((e) => [e.currency, e.rate, e.rate_source, e.base_amount])).toEqual([
      ['EUR', '0.85', 'manual', 17000],
      ['JPY', '0.0052', 'manual', 2496],
      ['KWD', '2.6', 'manual', 13000],
      ['USD', '0.7891234568', 'manual', 789],
    ]);
    for (const e of rows) expect('rate_date' in e).toBe(false);
    const [ana, ben] = plan.members.map((m) => m.memberId as string);
    expect(plan.baseBalances).toEqual(
      [
        { memberId: ana as string, amount: 11541 },
        { memberId: ben as string, amount: -11541 },
      ].sort((a, b) => (a.memberId < b.memberId ? -1 : 1)),
    );
    importSettleUp(
      plan,
      new Map<string, number[]>([
        ['EUR', [10000, -10000]],
        ['JPY', [-2400, 2400]],
        ['KWD', [25000, -25000]],
        ['GBP', [-3000, 3000]],
        ['USD', [1000, -1000]],
      ]),
    );
  });

  it('a manual rate wins over the file rates; file rates can be turned off', () => {
    const file = load('multi-currency.csv');
    const plan = readySettleUpPlan(file, { rates: { KWD: '2.6', EUR: '0.9000' } });
    expect(expenses(plan)[0]).toMatchObject({ rate: '0.9', base_amount: 18000 });
    const off = planSettleUpImport(
      file,
      settleUpOptions(file, { rates: { KWD: '2.6' }, useFileRates: false }),
    );
    expect(off.blockers.map((b) => b.message)).toEqual([
      'Rows in EUR need a rate to the group currency',
      'Rows in JPY need a rate to the group currency',
      'Rows in USD need a rate to the group currency',
    ]);
    const bad = planSettleUpImport(file, settleUpOptions(file, { rates: { KWD: '-1' } }));
    expect(codes(bad.blockers)).toEqual(['RATE_INVALID']);
  });

  it('inverse file rates are turned into our direction', () => {
    const text = [
      'Who paid,Amount,Currency,For whom,Date & time,Exchange rate,Converted amount',
      'Ana,200.00,EUR,Ana;Ben,2026-01-01,1.176470588,170.00',
      'Ben,20.00,GBP,Ana,2026-01-02,1,20.00',
    ].join('\n');
    const file = parseSettleUp(text);
    const plan = readySettleUpPlan(file);
    expect(expenses(plan)[0]).toMatchObject({ rate: '0.8500000002', base_amount: 17000 });
    importSettleUp(
      plan,
      new Map([
        ['EUR', [10000, -10000]],
        ['GBP', [-2000, 2000]],
      ]),
    );
  });

  it('a file whose main currency is not the group currency ignores its rates with a warning', () => {
    const file = load('multi-currency.csv');
    const plan = planSettleUpImport(file, settleUpOptions(file, { baseCurrency: 'EUR' }));
    expect(codes(plan.warnings)).toContain('FILE_RATES_IGNORED');
    expect(plan.blockers.map((b) => b.code)).toEqual([
      'RATE_MISSING',
      'RATE_MISSING',
      'RATE_MISSING',
      'RATE_MISSING',
    ]);
  });

  it('emoji categories become seed categories', () => {
    const file = load('emoji-categories.csv');
    const plan = readySettleUpPlan(file);
    const want = [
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
    ].map((id) => categoryById(id as 'other').entityId);
    expect(expenses(plan).map((e) => e.category_id)).toEqual(want);
  });

  it('hostile names and formula text stay plain text; unknown columns are ignored with a warning', () => {
    const file = load('names-and-formulas.csv');
    const plan = readySettleUpPlan(file);
    expect(plan.members.map((m) => m.name)).toEqual([
      "=cmd|' /C calc'!A0",
      'Smith, Jo',
      '@SUM(1)',
      'Ana "Q"',
      '-x-',
    ]);
    expect(plan.warnings.map((w) => [w.code, w.line, w.column])).toEqual([
      ['COLUMN_IGNORED', null, 10],
      ['TITLE_REPLACED', 6, 6],
    ]);
    expect(expenses(plan).map((e) => e.title)).toEqual([
      '=HYPERLINK("http://x")',
      '+1+1',
      'Settle Up expense',
    ]);
    for (const w of plan.warnings) expect(w.message).not.toMatch(/cmd|Smith|SUM|HYPERLINK/);
    importSettleUp(plan, new Map([['GBP', [2000, -100, -1600, -350, 50]]]));
  });

  it('malformed rows block the plan with one ROW_ERROR each', () => {
    const file = load('malformed.csv');
    const plan = planSettleUpImport(file, settleUpOptions(file));
    expect(plan.ready).toBe(false);
    expect(plan.events).toEqual([]);
    expect(codes(plan.blockers)).toEqual(new Array(12).fill('ROW_ERROR'));
    expect(plan.counts.rowErrors).toBe(12);
  });
});

describe('planSettleUpImport members and options', () => {
  it('suggestMemberMapping maps a name to an existing member', () => {
    const file = load('simple.csv');
    const existing = [
      { id: AUTHOR_ID, name: 'Importer' },
      { id: '0190a000-0000-7000-8000-00000000a003', name: ' ana ' },
    ];
    const mapping = suggestMemberMapping(file, existing);
    expect(mapping).toEqual([
      { kind: 'existing', memberId: '0190a000-0000-7000-8000-00000000a003' },
      { kind: 'new', name: 'Ben' },
      { kind: 'new', name: 'Cleo' },
    ]);
    const plan = planSettleUpImport(
      file,
      settleUpOptions(file, { existingMembers: existing, mapping }),
    );
    expect(plan.ready).toBe(true);
    expect(plan.counts).toMatchObject({ membersCreated: 2, membersMapped: 1 });
  });

  it('warns about new names that look alike, and keeps the exact duplicate warning (M4 review, T17)', () => {
    const file = load('simple.csv');
    const existing = [{ id: AUTHOR_ID, name: 'Importer' }];
    const plan = planSettleUpImport(
      file,
      settleUpOptions(file, {
        existingMembers: existing,
        mapping: [
          // A Greek capital I and a zero for o: "lmporter" and "lmporter".
          { kind: 'new', name: '\u0399mp0rter' },
          { kind: 'new', name: 'importer' },
          { kind: 'new', name: 'Cleo' },
        ],
      }),
    );
    expect(plan.ready).toBe(true);
    expect(codes(plan.warnings)).toEqual(['LOOKALIKE_NAME', 'DUPLICATE_NAME']);
  });

  it('blocks a skipped member with amounts, a wrong mapping length, and a bad context', () => {
    const file = load('simple.csv');
    const skip = planSettleUpImport(
      file,
      settleUpOptions(file, {
        mapping: [{ kind: 'skip' }, { kind: 'new', name: 'Ben' }, { kind: 'new', name: 'Cleo' }],
      }),
    );
    expect(codes(skip.blockers)).toEqual([
      'SKIPPED_MEMBER_HAS_AMOUNTS',
      'SKIPPED_MEMBER_HAS_AMOUNTS',
      'SKIPPED_MEMBER_HAS_AMOUNTS',
    ]);
    const short = planSettleUpImport(file, settleUpOptions(file, { mapping: [] }));
    expect(codes(short.blockers)).toContain('MAPPING_INVALID');
    const ctx = planSettleUpImport(file, settleUpOptions(file, { fileSha256: 'nope' }));
    expect(codes(ctx.blockers)).toEqual(['OPTIONS_INVALID']);
  });

  it('the independent nets agree with the plan tables for every sample file', () => {
    const cases: [string, string, Record<string, string>][] = [
      ['simple.csv', 'GBP', {}],
      ['several-payers.csv', 'EUR', {}],
      ['transfers.csv', 'GBP', {}],
      ['income.csv', 'GBP', {}],
      ['multi-currency.csv', 'GBP', { KWD: '2.6' }],
      ['names-and-formulas.csv', 'GBP', {}],
    ];
    for (const [name, base, rates] of cases) {
      const file = load(name);
      const plan = readySettleUpPlan(file, { baseCurrency: base, rates });
      const nets = fileNets(file);
      for (const c of plan.currencies) {
        expect(c.members.map((m) => BigInt(m.imported))).toEqual(nets.get(c.currency));
        expect(c.matches).toBe(true);
      }
    }
  });
});
