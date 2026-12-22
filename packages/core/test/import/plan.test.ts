import { describe, expect, it } from 'vitest';
import { categoryById, ClientEvent } from '@balance/schema';
import {
  everyExpense,
  computeBalances,
  mappedTwice,
  parseSplitwiseCsv,
  planSplitwiseImport,
  requiredRates,
  suggestMemberMapping,
  type ImportPlan,
  type SplitwiseFile,
} from '../../src/index';
import {
  AUTHOR_ID,
  balancesByCurrency,
  columnIds,
  fixture,
  idSource,
  options,
  readyPlan,
  startGroup,
} from './helpers';

function parsed(name: string): SplitwiseFile {
  const result = parseSplitwiseCsv(fixture(name));
  if (!result.ok) throw new Error(result.error.code);
  return result.file;
}

/** Pushes the plan into a new group and checks every total row against the projection. */
function importAndCheck(file: SplitwiseFile, plan: ImportPlan, base = 'GBP') {
  const { log } = startGroup(base);
  log.push(plan.events);
  const state = log.state;
  const ids = columnIds(plan);
  const byCurrency = balancesByCurrency(everyExpense(state));
  for (const total of file.totals) {
    const got = byCurrency.get(total.currency);
    total.balances.forEach((value, i) => {
      expect(got?.get(ids[i] as string) ?? 0).toBe(value);
    });
  }
  const base_ = computeBalances(everyExpense(state));
  expect([...base_.values()].reduce((a, b) => a + b, 0)).toBe(0);
  for (const b of plan.baseBalances ?? []) expect(base_.get(b.memberId)).toBe(b.amount);
  expect(state.batches[plan.batchId]?.entities).toHaveLength(plan.counts.events - 1);
  return state;
}

describe('planSplitwiseImport with the sample files', () => {
  it('simple three members: equal and exact splits, balances equal the total row', () => {
    const file = parsed('simple-3-members.csv');
    const plan = readyPlan(file);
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
    expect(plan.rows.map((r) => r.split)).toEqual(['equal', 'equal', 'equal']);
    expect(plan.dateRange).toEqual({ from: '2026-01-03', to: '2026-01-09' });
    expect(plan.warnings).toEqual([]);
    expect(plan.currencies).toHaveLength(1);
    expect(plan.currencies[0]).toMatchObject({
      currency: 'GBP',
      isBase: true,
      rate: '1',
      matches: true,
    });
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
    const first = plan.events[3];
    expect(first?.type === 'expense.created' && first.payload).toMatchObject({
      title: 'Weekly shop',
      category_id: categoryById('food').entityId,
      rate: '1',
      rate_source: 'provider',
      amount: 6000,
    });
    const member = plan.events[0];
    expect(member?.type === 'member.added' && member.payload.periods).toEqual([
      { join_date: '2026-01-03', leave_date: null },
    ]);
    const commit = plan.events[6];
    expect(commit?.type === 'import.committed' && commit.payload).toEqual({
      source: 'splitwise',
      file_sha256: 'ab'.repeat(32),
      event_count: 6,
    });
    importAndCheck(file, plan);
  });

  it('thirds: rounding that is not ours becomes an exact split, nets stay exact', () => {
    const file = parsed('thirds.csv');
    const plan = readyPlan(file);
    const splits = plan.rows.map((r) => r.split);
    expect(splits).toContain('exact');
    expect(plan.counts.skipped).toBe(0);
    importAndCheck(file, plan);
  });

  it('payments become settlements, multi-payer and refund rows stay exact', () => {
    const file = parsed('payments.csv');
    const plan = readyPlan(file);
    expect(plan.rows.map((r) => r.kind)).toEqual([
      'expense',
      'settlement',
      'settlement',
      'expense',
      'expense',
    ]);
    const ids = columnIds(plan);
    const settlement = plan.events.find((e) => e.type === 'settlement.created');
    expect(settlement?.type === 'settlement.created' && settlement.payload).toMatchObject({
      from_member_id: ids[1],
      to_member_id: ids[0],
      amount: 30000,
      method: 'manual',
      settled_date: '2026-04-02',
    });
    const party = plan.events.find(
      (e) => e.type === 'expense.created' && e.payload.title === 'Party',
    );
    expect(party?.type === 'expense.created' && party.payload.payers).toHaveLength(2);
    const refund = plan.events.find(
      (e) => e.type === 'expense.created' && e.payload.title === 'Returned tickets',
    );
    expect(refund?.type === 'expense.created' && refund.payload.amount).toBe(-3000);
    importAndCheck(file, plan);
  });

  it('names with commas and quotes, formula text kept as titles', () => {
    const file = parsed('names-and-formulas.csv');
    const plan = readyPlan(file);
    expect(plan.members.map((m) => m.name)).toEqual(['Ana "The Boss" Lima', 'Smith, Ben', '@cleo']);
    const titles = plan.events.flatMap((e) =>
      e.type === 'expense.created' ? [e.payload.title] : [],
    );
    expect(titles).toEqual(['=SUM(A1:A9)', 'Trip, "big" one second line', '+44 dinner', '@import']);
    importAndCheck(file, plan);
  });

  it('multi-currency: needs one rate for each foreign currency', () => {
    const file = parsed('multi-currency.csv');
    expect(requiredRates(file, 'GBP')).toEqual(['EUR', 'JPY', 'KWD']);
    const missing = planSplitwiseImport(file, options(file, { rates: { EUR: '0.85' } }));
    expect(missing.ready).toBe(false);
    expect(missing.events).toEqual([]);
    expect(missing.blockers.map((b) => b.code)).toEqual(['RATE_MISSING', 'RATE_MISSING']);
    // The per-currency table is filled without rates.
    expect(missing.currencies.every((c) => c.matches)).toBe(true);
    expect(missing.baseBalances).toBeNull();

    const bad = planSplitwiseImport(
      file,
      options(file, { rates: { EUR: '0', JPY: 'abc', KWD: '2.6' } }),
    );
    expect(bad.blockers.map((b) => b.code)).toEqual(['RATE_INVALID', 'RATE_INVALID']);

    const plan = readyPlan(file, { rates: { EUR: '0.850', JPY: '0.0052', KWD: '2.6' } });
    const eur = plan.events.find(
      (e) => e.type === 'expense.created' && e.payload.currency === 'EUR',
    );
    expect(eur?.type === 'expense.created' && eur.payload).toMatchObject({
      rate: '0.85',
      rate_source: 'manual',
      base_amount: 17000,
    });
    expect(eur?.type).toBe('expense.created');
    expect(eur?.payload).not.toHaveProperty('rate_date');
    expect(plan.currencies.map((c) => [c.currency, c.rate])).toEqual([
      ['EUR', '0.85'],
      ['GBP', '1'],
      ['JPY', '0.0052'],
      ['KWD', '2.6'],
    ]);
    importAndCheck(file, plan);
  });

  it('a group in another base currency imports base rows with rate 1', () => {
    const file = parsed('multi-currency.csv');
    const plan = readyPlan(file, {
      baseCurrency: 'EUR',
      rates: { GBP: '1.17', JPY: '0.0061', KWD: '3' },
    });
    importAndCheck(file, plan, 'EUR');
  });

  it('malformed rows block the plan, each with its line', () => {
    const file = parsed('malformed-rows.csv');
    const plan = planSplitwiseImport(file, options(file));
    expect(plan.ready).toBe(false);
    expect(plan.blockers.filter((b) => b.code === 'ROW_ERROR').map((b) => b.line)).toEqual([
      4, 5, 6, 7, 8, 9,
    ]);
    expect(plan.counts.rowErrors).toBe(6);
  });
});

describe('member mapping', () => {
  const file = parsed('simple-3-members.csv');
  const ben = { id: '0190a000-0000-7000-8000-00000000b001', name: ' ben ' };
  const old = { id: '0190a000-0000-7000-8000-00000000b002', name: 'Cleo', archived: true };

  it('suggests existing active members by name, new members for the rest', () => {
    expect(suggestMemberMapping(file, [ben, old])).toEqual([
      { kind: 'new', name: 'Ana' },
      { kind: 'existing', memberId: ben.id },
      { kind: 'new', name: 'Cleo' },
    ]);
  });

  it('finds the members that take an existing member another one takes too', () => {
    const mapping = [
      { kind: 'existing', memberId: ben.id },
      { kind: 'new', name: 'Ana' },
      { kind: 'existing', memberId: ben.id },
      { kind: 'existing', memberId: old.id },
    ] as const;

    const twice = mappedTwice(mapping);

    expect([...twice]).toEqual([0, 2]);
  });

  it('maps a column to an existing member and imports onto it', () => {
    const { log, existing } = startGroup('GBP', [ben]);
    const mapping = suggestMemberMapping(file, existing);
    const plan = planSplitwiseImport(file, options(file, { existingMembers: existing, mapping }));
    expect(plan.ready).toBe(true);
    expect(plan.counts).toMatchObject({ membersCreated: 2, membersMapped: 1 });
    expect(plan.members[1]).toMatchObject({ action: 'map', memberId: ben.id, name: ' ben ' });
    log.push(plan.events);
    expect(balancesByCurrency(everyExpense(log.state)).get('GBP')?.get(ben.id)).toBe(1000);
  });

  it('blocks unknown members, double mapping, bad names, and a wrong mapping length', () => {
    const codes = (m: Parameters<typeof options>[1]) =>
      planSplitwiseImport(file, options(file, m)).blockers.map((b) => b.code);
    expect(
      codes({
        mapping: [
          { kind: 'existing', memberId: AUTHOR_ID },
          { kind: 'existing', memberId: AUTHOR_ID },
          { kind: 'existing', memberId: ben.id },
        ],
      }),
    ).toEqual(['MEMBER_MAPPED_TWICE', 'MEMBER_UNKNOWN']);
    expect(
      codes({
        mapping: [
          { kind: 'new', name: '  ' },
          { kind: 'new', name: 'B\u0000en' },
          { kind: 'new', name: 'Cleo' },
        ],
      }),
    ).toEqual(['MEMBER_NAME_INVALID', 'MEMBER_NAME_INVALID']);
    expect(codes({ mapping: [] })[0]).toBe('MAPPING_INVALID');
  });

  it('skips a column only when it has no amounts', () => {
    const plan = planSplitwiseImport(
      file,
      options(file, {
        mapping: [{ kind: 'new', name: 'Ana' }, { kind: 'new', name: 'Ben' }, { kind: 'skip' }],
      }),
    );
    expect(plan.blockers.map((b) => b.code)).toContain('SKIPPED_MEMBER_HAS_AMOUNTS');
    const zero = parseSplitwiseCsv(
      'Date,Description,Category,Cost,Currency,Ana,Ben,Ghost\n2026-01-01,Tea,General,2.00,GBP,1.00,-1.00,0.00\n',
    );
    if (!zero.ok) throw new Error('parse');
    const ok = planSplitwiseImport(
      zero.file,
      options(zero.file, {
        mapping: [{ kind: 'new', name: 'Ana' }, { kind: 'new', name: 'Ben' }, { kind: 'skip' }],
      }),
    );
    expect(ok.ready).toBe(true);
    expect(ok.counts.membersSkipped).toBe(1);
  });

  it('warns about duplicate and shortened names, and archived targets', () => {
    const plan = planSplitwiseImport(
      file,
      options(file, {
        existingMembers: [{ id: AUTHOR_ID, name: 'Importer' }, old],
        mapping: [
          { kind: 'new', name: 'importer' },
          { kind: 'new', name: 'x'.repeat(150) },
          { kind: 'existing', memberId: old.id },
        ],
      }),
    );
    expect(plan.ready).toBe(true);
    expect(plan.warnings.map((w) => w.code)).toEqual([
      'DUPLICATE_NAME',
      'NAME_SHORTENED',
      'MEMBER_ARCHIVED',
    ]);
  });

  it('warns about a new name that only looks like a member name (M4 security review, T17)', () => {
    const plan = planSplitwiseImport(
      file,
      options(file, {
        existingMembers: [{ id: AUTHOR_ID, name: 'Alice' }, old],
        mapping: [
          // A Cyrillic capital A.
          { kind: 'new', name: '\u0410lice' },
          { kind: 'new', name: 'Ben' },
          { kind: 'existing', memberId: old.id },
        ],
      }),
    );
    expect(plan.ready).toBe(true);
    expect(plan.warnings.map((w) => w.code)).toEqual(['LOOKALIKE_NAME', 'MEMBER_ARCHIVED']);
    expect(plan.warnings[0]?.message).toBe('Two members will have names that look alike');
  });
});

/** Warnings other than the missing total row, which these inline files never have. */
function rowWarnings(p: ImportPlan) {
  return p.warnings.filter((w) => w.code !== 'TOTAL_MISSING');
}

describe('row rules and checks', () => {
  function plan(rows: string[], overrides: Parameters<typeof options>[1] = {}) {
    const result = parseSplitwiseCsv(
      ['Date,Description,Category,Cost,Currency,Ana,Ben,Cleo', ...rows].join('\n'),
    );
    if (!result.ok) throw new Error(result.error.code);
    return {
      file: result.file,
      plan: planSplitwiseImport(result.file, options(result.file, overrides)),
    };
  }

  it('skips rows with no balance change, with a reason', () => {
    const { plan: p } = plan([
      '2026-01-01,Own lunch,General,9.00,GBP,0.00,0.00,0.00',
      '2026-01-02,Nothing,General,0.00,GBP,0.00,0.00,0.00',
      '2026-01-03,Tea,General,2.00,GBP,1.00,-1.00,0.00',
    ]);
    expect(p.skipped).toEqual([
      { line: 2, reason: 'ZERO_NET' },
      { line: 3, reason: 'ZERO_COST' },
    ]);
    expect(p.ready).toBe(true);
    expect(p.counts).toMatchObject({ rows: 3, expenses: 1, skipped: 2 });
  });

  it('raises a cost that cannot hold the nets, and warns', () => {
    const { file, plan: p } = plan(['2026-01-01,Odd,General,1.00,GBP,5.00,-5.00,0.00']);
    expect(rowWarnings(p).map((w) => [w.code, w.line])).toEqual([['AMOUNT_ADJUSTED', 2]]);
    const e = p.events.find((x) => x.type === 'expense.created');
    expect(e?.type === 'expense.created' && e.payload.amount).toBe(500);
    importAndCheck(file, p);
  });

  it('imports a payment between more than two members as an expense, with a warning', () => {
    const { file, plan: p } = plan(['2026-01-01,Odd payment,Payment,10.00,GBP,10.00,-5.00,-5.00']);
    expect(p.rows[0]?.kind).toBe('expense');
    expect(rowWarnings(p).map((w) => w.code)).toEqual(['PAYMENT_AS_EXPENSE']);
    importAndCheck(file, p);
  });

  it('uses the member amounts of a payment whose cost differs', () => {
    const { plan: p } = plan(['2026-01-01,A paid B,Payment,12.00,GBP,10.00,-10.00,0.00']);
    expect(rowWarnings(p).map((w) => w.code)).toEqual(['PAYMENT_AMOUNT_DIFFERS']);
    expect(p.rows[0]).toMatchObject({ kind: 'settlement', amount: 1000 });
  });

  it('blocks a file whose rows do not add up to its total row', () => {
    const { plan: p } = plan([
      '2026-01-01,Tea,General,2.00,GBP,1.00,-1.00,0.00',
      '2026-01-02,Total balance, , ,GBP,1.00,-0.50,-0.50',
    ]);
    expect(p.ready).toBe(false);
    expect(p.blockers.map((b) => [b.code, b.column])).toEqual([
      ['TOTAL_MISMATCH', 7],
      ['TOTAL_MISMATCH', 8],
    ]);
    expect(p.currencies[0]?.members.map((m) => m.matches)).toEqual([true, false, false]);
  });

  it('warns when a currency has no total row', () => {
    const { plan: p } = plan(['2026-01-01,Tea,General,2.00,GBP,1.00,-1.00,0.00']);
    expect(p.warnings.map((w) => w.code)).toEqual(['TOTAL_MISSING']);
    expect(p.ready).toBe(true);
  });

  it('replaces unusable titles and shortens long ones', () => {
    const { plan: p } = plan([
      `2026-01-01,${'a'.repeat(250)},General,2.00,GBP,1.00,-1.00,0.00`,
      '2026-01-02,"  ",General,2.00,GBP,1.00,-1.00,0.00',
      '2026-01-03,"bell\u0007",General,2.00,GBP,1.00,-1.00,0.00',
    ]);
    expect(p.warnings.map((w) => w.code)).toEqual([
      'TITLE_SHORTENED',
      'TITLE_REPLACED',
      'TITLE_REPLACED',
      'TOTAL_MISSING',
    ]);
    const titles = p.events.flatMap((e) => (e.type === 'expense.created' ? [e.payload.title] : []));
    expect(titles.map((t) => t.length)).toEqual([200, 17, 17]);
  });

  it('maps Splitwise categories to seed categories, unknown ones to other', () => {
    const { plan: p } = plan([
      '2026-01-01,a,Dining out,2.00,GBP,1.00,-1.00,0.00',
      '2026-01-02,b,TV/Phone/Internet,2.00,GBP,1.00,-1.00,0.00',
      '2026-01-03,c,=cmd(),2.00,GBP,1.00,-1.00,0.00',
      '2026-01-04,d,,2.00,GBP,1.00,-1.00,0.00',
    ]);
    const ids = p.events.flatMap((e) =>
      e.type === 'expense.created' ? [e.payload.category_id] : [],
    );
    expect(ids).toEqual(
      ['eating-out', 'internet', 'other', 'other'].map((c) => categoryById(c).entityId),
    );
  });

  it('imports a payment worth less than one base minor unit as an expense, with a warning', () => {
    const { file, plan: p } = plan(['2026-01-01,A paid B,Payment,1,JPY,1,-1,0'], {
      rates: { JPY: '0.001' },
    });
    expect(rowWarnings(p).map((w) => w.code)).toEqual(['PAYMENT_TOO_SMALL']);
    expect(p.rows[0]?.kind).toBe('expense');
    const e = p.events.find((x) => x.type === 'expense.created');
    expect(e?.type === 'expense.created' && e.payload.base_amount).toBe(0);
    importAndCheck(file, p);
  });

  it('blocks bad options and an empty file', () => {
    const { plan: p } = plan([], { groupId: 'not-a-group' });
    expect(p.blockers.map((b) => b.code)).toEqual(['OPTIONS_INVALID']);
    const result = parseSplitwiseCsv('Date,Description,Category,Cost,Currency,Ana\n');
    if (!result.ok) throw new Error('parse');
    const empty = planSplitwiseImport(
      result.file,
      options(result.file, { mapping: [{ kind: 'skip' }] }),
    );
    expect(empty.blockers.map((b) => b.code)).toEqual(['NOTHING_TO_IMPORT']);
  });

  it('every event passes the client event schema', () => {
    const file = parsed('payments.csv');
    for (const e of readyPlan(file).events) expect(ClientEvent.safeParse(e).success).toBe(true);
  });

  it('is deterministic: the same inputs and ID sequence give the same plan', () => {
    const file = parsed('multi-currency.csv');
    const rates = { EUR: '0.85', JPY: '0.0052', KWD: '2.6' };
    const a = planSplitwiseImport(file, options(file, { rates, nextId: idSource() }));
    const b = planSplitwiseImport(file, options(file, { rates, nextId: idSource() }));
    expect(b).toEqual(a);
    const c = planSplitwiseImport(file, options(file, { rates, nextId: idSource('0190d000') }));
    expect(c.events.map((e) => e.id)).not.toEqual(a.events.map((e) => e.id));
  });
});
