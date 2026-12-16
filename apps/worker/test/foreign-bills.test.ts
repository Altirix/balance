import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { convertMinor } from '@balance/core';
import { lockRunRate } from '../src/rates/table';
import {
  createBill,
  nextDueOf,
  openTestDb,
  postedExpenses,
  publishRates,
  seedGroup,
  tickAt,
  tickDeps,
  type TestDb,
} from './helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
}, 60_000);

afterEach(async () => {
  await t.client.close();
});

/** A GBP group: the bills below are in EUR (the pivot) or USD (a cross rate). */
const gbpGroup = () => seedGroup(t.db, {}, undefined, 'GBP');

const sum = (xs: { base_amount: number }[]) => xs.reduce((a, x) => a + x.base_amount, 0);

describe('foreign currency recurring bills (D11, D13, 04 Algorithms section 4)', () => {
  it('posts a EUR bill in a GBP group with the provider rate and exact base amounts', async () => {
    const g = await gbpGroup();
    // 2027-01-15 is a Friday.
    await publishRates(t.db, '2027-01-15', { GBP: '0.8571', USD: '1.1' });
    await createBill(t.db, g, { anchor: '2027-01-15', amount: 90_000, currency: 'EUR' });
    const report = await tickAt(tickDeps(t.db), '2027-01-15T18:00:00Z');
    expect(report).toMatchObject({ posted: 1, waiting: 0, failures: [] });
    const [run] = await postedExpenses(t.db, g.groupId);
    expect(run?.payload).toMatchObject({
      currency: 'EUR',
      rate: '0.8571',
      rate_source: 'provider',
      rate_date: '2027-01-15',
      amount: 90_000,
      base_amount: 77_139,
    });
    // The total converts once, then the lines split it (section 4.3): 25713 each, no penny lost.
    expect(run?.payload.shares.map((s) => s.amount)).toEqual([30_000, 30_000, 30_000]);
    expect(run?.payload.shares.map((s) => s.base_amount)).toEqual([25_713, 25_713, 25_713]);
    expect(run?.payload.payers).toEqual([
      { member_id: g.ana, amount: 90_000, base_amount: 77_139 },
    ]);
  });

  it('uses the cross rate through the pivot for a bill that is not in EUR', async () => {
    const g = await gbpGroup();
    await publishRates(t.db, '2027-01-15', { GBP: '0.85', USD: '1.1' });
    await createBill(t.db, g, { anchor: '2027-01-15', amount: 10_000, currency: 'USD' });
    await tickAt(tickDeps(t.db), '2027-01-15T18:00:00Z');
    const [run] = await postedExpenses(t.db, g.groupId);
    // 0.85 / 1.1 = 0.7727272727..., rounded once to 10 digits.
    expect(run?.payload.rate).toBe('0.7727272727');
    expect(run?.payload.base_amount).toBe(convertMinor(10_000, '0.7727272727', 'USD', 'GBP'));
    expect(run?.payload.base_amount).toBe(7727);
    expect(sum(run?.payload.shares ?? [])).toBe(7727);
    expect(sum(run?.payload.payers ?? [])).toBe(7727);
  });

  it('waits when no rate exists, posts once after rates arrive, and never twice', async () => {
    const g = await gbpGroup();
    const billId = await createBill(t.db, g, { anchor: '2027-01-15', currency: 'EUR' });
    const deps = tickDeps(t.db);

    const none = await tickAt(deps, '2027-01-15T12:00:00Z');
    expect(none).toMatchObject({ posted: 0, waiting: 1, failures: [] });
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-01-15');

    // Thursday's rate exists, but Friday may still get its own: not final, so it still waits.
    await publishRates(t.db, '2027-01-14', { GBP: '0.80' });
    const early = await tickAt(deps, '2027-01-15T12:00:00Z');
    expect(early).toMatchObject({ posted: 0, waiting: 1 });
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-01-15');
    expect(await postedExpenses(t.db, g.groupId)).toHaveLength(0);

    await publishRates(t.db, '2027-01-15', { GBP: '0.85' });
    const done = await tickAt(deps, '2027-01-15T17:00:00Z');
    expect(done).toMatchObject({ posted: 1, waiting: 0 });
    const again = await tickAt(deps, '2027-01-15T18:00:00Z');
    expect(again).toMatchObject({ posted: 0, waiting: 0, skipped: 0 });
    const runs = await postedExpenses(t.db, g.groupId);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.payload).toMatchObject({ rate: '0.85', base_amount: 76_500 });
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-02-15');
  });

  it('a weekend run waits for Monday, then posts with the Friday rate', async () => {
    const g = await gbpGroup();
    // 2027-01-16 is a Saturday.
    await publishRates(t.db, '2027-01-15', { GBP: '0.85' });
    const billId = await createBill(t.db, g, { anchor: '2027-01-16', currency: 'EUR' });
    const deps = tickDeps(t.db);
    expect(await tickAt(deps, '2027-01-17T12:00:00Z')).toMatchObject({ posted: 0, waiting: 1 });
    await publishRates(t.db, '2027-01-18', { GBP: '0.90' });
    expect(await tickAt(deps, '2027-01-18T17:00:00Z')).toMatchObject({ posted: 1, waiting: 0 });
    const [run] = await postedExpenses(t.db, g.groupId);
    // The last published rate on or before Saturday, as section 4.2 says. The rate date is
    // Friday, the day the rate was published for, not the run date (D12).
    expect(run?.payload).toMatchObject({
      rate: '0.85',
      rate_date: '2027-01-15',
      expense_date: '2027-01-16',
      occurrence_date: '2027-01-16',
    });
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-02-16');
  });

  it('catches up over months with the own rate of each run date, in date order', async () => {
    const g = await gbpGroup();
    const billId = await createBill(t.db, g, { anchor: '2027-01-15', amount: 10_000 });
    await publishRates(t.db, '2027-01-15', { GBP: '0.80' });
    await publishRates(t.db, '2027-02-15', { GBP: '0.82' });
    // March has no rate: 15 March is a Monday, and no earlier day is within the look-back window.
    await publishRates(t.db, '2027-04-15', { GBP: '0.90' });
    const deps = tickDeps(t.db);

    const first = await tickAt(deps, '2027-04-20T10:00:00Z');
    expect(first).toMatchObject({ posted: 2, waiting: 1, failures: [] });
    // The bill stops at the run without a rate, so the April run cannot jump ahead of it.
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-03-15');

    await publishRates(t.db, '2027-03-15', { GBP: '0.85' });
    const second = await tickAt(deps, '2027-04-20T10:30:00Z');
    expect(second).toMatchObject({ posted: 2, waiting: 0 });

    const runs = await postedExpenses(t.db, g.groupId);
    expect(runs.map((r) => r.payload.occurrence_date)).toEqual([
      '2027-01-15',
      '2027-02-15',
      '2027-03-15',
      '2027-04-15',
    ]);
    expect(runs.map((r) => r.payload.rate)).toEqual(['0.8', '0.82', '0.85', '0.9']);
    expect(runs.map((r) => r.payload.rate_date)).toEqual([
      '2027-01-15',
      '2027-02-15',
      '2027-03-15',
      '2027-04-15',
    ]);
    expect(runs.map((r) => r.payload.base_amount)).toEqual([8000, 8200, 8500, 9000]);
    const seqs = runs.map((r) => r.row.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-05-15');
  });

  it('keeps a run in the base currency independent of the rate table', async () => {
    const g = await gbpGroup();
    await createBill(t.db, g, { anchor: '2027-01-15', amount: 10_000, currency: 'GBP' });
    const report = await tickAt(tickDeps(t.db), '2027-01-15T12:00:00Z');
    expect(report).toMatchObject({ posted: 1, waiting: 0 });
    const [run] = await postedExpenses(t.db, g.groupId);
    expect(run?.payload).toMatchObject({ rate: '1', base_amount: 10_000 });
    expect(run?.payload.rate_date).toBeUndefined();
  });

  it('waits on an unusable table value instead of failing the bill', async () => {
    const g = await gbpGroup();
    const billId = await createBill(t.db, g, { anchor: '2027-01-15', currency: 'EUR' });
    // Eleven significant digits pass the database check but not the core rate rule.
    await publishRates(t.db, '2027-01-15', { GBP: '0.85714285714' });
    const lines: string[] = [];
    const report = await tickAt(
      tickDeps(t.db, { log: (_at, msg) => lines.push(msg) }),
      '2027-01-15T18:00:00Z',
    );
    expect(report).toMatchObject({ posted: 0, waiting: 1, failures: [] });
    expect(lines.join('\n')).toContain('RATE_TABLE_INVALID');
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-01-15');
  });
});

describe('lockRunRate', () => {
  const table = {
    pivot: 'EUR',
    days: { '2027-01-15': { GBP: '0.85' }, '2027-01-18': { GBP: '0.9' } },
  };

  it('gives the published date of the rate with the rate', () => {
    expect(lockRunRate(table, '2027-01-16', 'EUR', 'GBP')).toEqual({
      kind: 'rate',
      rate: { rate: '0.85', source: 'provider', rateDate: '2027-01-15' },
    });
  });

  it('waits while no later day is published', () => {
    const early = { pivot: 'EUR', days: { '2027-01-15': { GBP: '0.85' } } };
    expect(lockRunRate(early, '2027-01-16', 'EUR', 'GBP')).toEqual({
      kind: 'wait',
      code: 'RATE_PENDING',
    });
  });
});
