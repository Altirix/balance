import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newId, PullResponse } from '@balance/schema';
import { createApp } from '@balance/api';
import {
  appendEvents,
  createFoldingStateLoader,
  groups,
  OCCURRENCE_EXISTS_REASON,
  recurringOccurrences,
  SERVER_CALLER,
} from '@balance/api/store';
import { occurrenceEvent } from '../src/occurrence';
import {
  billPayload,
  changeBill,
  createBill,
  memberEvent,
  nextDueOf,
  openTestDb,
  postedExpenses,
  push,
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

const dates = async (groupId: string) =>
  (await postedExpenses(t.db, groupId)).map((e) => e.payload.occurrence_date);

describe('recurring worker tick', () => {
  it('posts a due run once, as author system, in the group time zone', async () => {
    const g = await seedGroup(t.db);
    const billId = await createBill(t.db, g, { anchor: '2027-01-15' });
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-01-15');
    const deps = tickDeps(t.db);

    // 23:30 on 14 January in Berlin: not due yet, although the query bound includes the bill.
    const early = await tickAt(deps, '2027-01-14T22:30:00Z');
    expect(early.posted).toBe(0);
    // 00:30 on 15 January in Berlin, still 14 January in UTC: due.
    const first = await tickAt(deps, '2027-01-14T23:30:00Z');
    expect(first.posted).toBe(1);
    const again = await tickAt(deps, '2027-01-15T12:00:00Z');
    expect(again.posted).toBe(0);

    const posted = await postedExpenses(t.db, g.groupId);
    expect(posted).toHaveLength(1);
    const [e] = posted;
    expect(e?.row.authorKind).toBe('system');
    expect(e?.row.authorMemberId).toBeNull();
    expect(e?.row.deviceId).toBe('system');
    expect(e?.payload.expense_date).toBe('2027-01-15');
    expect(e?.payload.recurring_bill_id).toBe(billId);
    expect(e?.payload.shares.reduce((s, x) => s + x.amount, 0)).toBe(90_000);
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-02-15');
  });

  it('catches up every missed run in date order after 3 months down', async () => {
    const g = await seedGroup(t.db);
    const billId = await createBill(t.db, g, { anchor: '2027-01-31' });
    const report = await tickAt(tickDeps(t.db), '2027-04-30T10:00:00Z');
    expect(report.posted).toBe(4);
    // Month end clamp (D18) and seq order equal to date order.
    expect(await dates(g.groupId)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
    const seqs = (await postedExpenses(t.db, g.groupId)).map((e) => e.row.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-05-31');
  });

  it('posts more runs than one push holds over chunks, up to the catch-up limit', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { frequency: 'weekly', anchor: '2027-01-01', amount: 300 });
    // 2027-01-01 to 2031-12-26 is 261 weekly runs: two chunks in one tick.
    const report = await tickAt(tickDeps(t.db), '2031-12-30T10:00:00Z');
    expect(report.posted).toBe(261);
    expect(report.failures).toEqual([]);
  }, 60_000);

  it('posts only the bills of one group with the onlyGroup test hook', async () => {
    const mine = await seedGroup(t.db);
    const other = await seedGroup(t.db);
    await createBill(t.db, mine, { anchor: '2027-01-15' });
    await createBill(t.db, other, { anchor: '2027-01-15' });
    const report = await tickAt(
      { ...tickDeps(t.db), onlyGroup: mine.groupId },
      '2027-01-15T12:00:00Z',
    );
    expect(report).toMatchObject({ bills: 1, posted: 1 });
    expect(await dates(mine.groupId)).toEqual(['2027-01-15']);
    expect(await dates(other.groupId)).toEqual([]);
  });

  it('posts once with a double tick and with two workers at the same time', async () => {
    const g = await seedGroup(t.db);
    const billId = await createBill(t.db, g, { anchor: '2027-01-15' });
    const a = tickDeps(t.db);
    const b = tickDeps(t.db);
    const [ra, rb] = await Promise.all([
      tickAt(a, '2027-03-20T10:00:00Z'),
      tickAt(b, '2027-03-20T10:00:00Z'),
    ]);
    expect(ra.posted + rb.posted).toBe(3);
    const rc = await tickAt(a, '2027-03-20T10:00:00Z');
    expect(rc.posted).toBe(0);
    expect(await dates(g.groupId)).toEqual(['2027-01-15', '2027-02-15', '2027-03-15']);
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-04-15');
  });

  it('recovers from a crash between the append and the next_due update', async () => {
    const g = await seedGroup(t.db);
    const billId = await createBill(t.db, g, { anchor: '2027-01-15' });
    const crash = tickDeps(t.db, {
      afterAppend: () => {
        throw new Error('crash');
      },
    });
    const crashed = await tickAt(crash, '2027-02-20T10:00:00Z');
    expect(crashed.failures.map((f) => f.code)).toEqual(['INTERNAL']);
    // The append and next_due share one transaction: nothing is half stored.
    expect(await dates(g.groupId)).toEqual([]);
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-01-15');

    const retry = await tickAt(tickDeps(t.db), '2027-02-20T10:00:00Z');
    expect(retry.posted).toBe(2);
    expect(await dates(g.groupId)).toEqual(['2027-01-15', '2027-02-15']);
  });

  it('skips runs already posted when next_due was lost', async () => {
    const g = await seedGroup(t.db);
    const billId = await createBill(t.db, g, { anchor: '2027-01-15' });
    await tickAt(tickDeps(t.db), '2027-02-20T10:00:00Z');
    // The bookkeeping of an older post is lost: next_due back at the start, and no
    // occurrence rows (as for events stored before the worker tables existed).
    await t.db.execute(sql`update recurring_bills set next_due = '2027-01-15'`);
    await t.db.delete(recurringOccurrences);
    const report = await tickAt(tickDeps(t.db), '2027-02-20T10:00:00Z');
    expect(report.posted).toBe(0);
    expect(report.skipped).toBe(2);
    expect(await dates(g.groupId)).toEqual(['2027-01-15', '2027-02-15']);
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-03-15');
  });

  it('posts the edited bill after a crash, and never re-posts an edited run (I03)', async () => {
    const g = await seedGroup(t.db);
    const billId = await createBill(t.db, g, { anchor: '2027-01-15', amount: 90_000 });
    const crash = tickDeps(t.db, {
      afterAppend: () => {
        throw new Error('crash');
      },
    });
    await tickAt(crash, '2027-01-20T10:00:00Z');
    await changeBill(t.db, g, billId, 'recurring.updated', billPayload(g, { amount: 120_000 }));
    await tickAt(tickDeps(t.db), '2027-01-20T10:00:00Z');
    let posted = await postedExpenses(t.db, g.groupId);
    expect(posted.map((e) => e.payload.amount)).toEqual([120_000]);

    // Edit again after the post. The same run now builds another payload under the same ID.
    await changeBill(t.db, g, billId, 'recurring.updated', billPayload(g, { amount: 150_000 }));
    const loader = createFoldingStateLoader();
    const state = await t.db.transaction(async (tx) => {
      const [row] = await tx.select().from(groups).where(eq(groups.id, g.groupId));
      return (await loader.load(tx, g.groupId, row?.headSeq ?? 0)).state;
    });
    const bill = state.recurring[billId];
    if (bill === undefined) throw new Error('bill missing');
    const edited = occurrenceEvent(state, g.groupId, bill, '2027-01-15');
    const out = await appendEvents(t.db, g.groupId, [edited], {
      loader,
      caller: SERVER_CALLER,
      allowSystemAuthor: true,
    });
    expect(out.results[0]?.status).toBe('id_reuse');

    // The worker treats it as posted: lost bookkeeping and a retry post nothing new.
    await t.db.execute(sql`update recurring_bills set next_due = '2027-01-15'`);
    await t.db.delete(recurringOccurrences);
    const report = await tickAt(tickDeps(t.db), '2027-01-20T10:00:00Z');
    expect(report.posted).toBe(0);
    expect(report.failures).toEqual([]);
    posted = await postedExpenses(t.db, g.groupId);
    expect(posted.map((e) => e.payload.amount)).toEqual([120_000]);
  });

  it('refuses a second expense for a bill and run date (I13)', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    await tickAt(tickDeps(t.db), '2027-01-20T10:00:00Z');
    const [posted] = await postedExpenses(t.db, g.groupId);
    const copy = memberEvent(
      g.groupId,
      g.ana,
      { type: 'expense.created', entity_type: 'expense', entity_id: newId() },
      posted?.row.payload,
    );
    const out = await appendEvents(t.db, g.groupId, [copy], {
      loader: createFoldingStateLoader(),
      caller: SERVER_CALLER,
    });
    expect(out.accepted).toBe(false);
    expect(out.results[0]?.reason).toBe(OCCURRENCE_EXISTS_REASON);
  });

  it('posts nothing while paused and nothing before resume_from', async () => {
    const g = await seedGroup(t.db);
    const billId = await createBill(t.db, g, { anchor: '2027-01-15' });
    await changeBill(t.db, g, billId, 'recurring.paused');
    expect(await nextDueOf(t.db, g.groupId, billId)).toBeNull();
    const paused = await tickAt(tickDeps(t.db), '2027-03-20T10:00:00Z');
    expect(paused.bills).toBe(0);
    await changeBill(t.db, g, billId, 'recurring.resumed', { resume_from: '2027-03-01' });
    expect(await nextDueOf(t.db, g.groupId, billId)).toBe('2027-03-15');
    await tickAt(tickDeps(t.db), '2027-03-20T10:00:00Z');
    expect(await dates(g.groupId)).toEqual(['2027-03-15']);
  });

  it('posts nothing after the end date and nothing for a deleted bill', async () => {
    const g = await seedGroup(t.db);
    const ended = await createBill(t.db, g, { anchor: '2027-01-15', end: '2027-02-20' });
    const gone = await createBill(t.db, g, { anchor: '2027-01-10', title: 'Gym' });
    await changeBill(t.db, g, gone, 'recurring.deleted');
    await tickAt(tickDeps(t.db), '2027-06-01T10:00:00Z');
    expect(await dates(g.groupId)).toEqual(['2027-01-15', '2027-02-15']);
    expect(await nextDueOf(t.db, g.groupId, ended)).toBeNull();
    expect(await nextDueOf(t.db, g.groupId, gone)).toBeNull();
  });

  it('drops a member who left before the run date', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15', amount: 90_000 });
    await push(t.db, g.groupId, [
      memberEvent(
        g.groupId,
        g.ana,
        {
          type: 'member.period_changed',
          entity_type: 'member',
          entity_id: g.cleo,
          base_version: 1,
        },
        { periods: [{ join_date: '2026-01-01', leave_date: '2027-01-31' }] },
      ),
    ]);
    await tickAt(tickDeps(t.db), '2027-02-20T10:00:00Z');
    const [jan, feb] = await postedExpenses(t.db, g.groupId);
    expect(jan?.payload.shares.map((s) => s.member_id).sort()).toEqual(
      [g.ana, g.ben, g.cleo].sort(),
    );
    expect(feb?.payload.shares.map((s) => s.member_id).sort()).toEqual([g.ana, g.ben].sort());
    expect(feb?.payload.shares.map((s) => s.amount)).toEqual([45_000, 45_000]);
  });

  it('applies a preset with the rescale rule for an inactive member', async () => {
    const g = await seedGroup(t.db, {
      cleo: [{ join_date: '2026-01-01', leave_date: '2027-01-31' }],
    });
    const presetId = newId();
    await push(t.db, g.groupId, [
      memberEvent(
        g.groupId,
        g.ana,
        { type: 'preset.created', entity_type: 'preset', entity_id: presetId },
        {
          name: 'Rooms',
          split: {
            method: 'percent',
            inputs: {
              participants: [
                { member_id: g.ana, basis_points: 5000 },
                { member_id: g.ben, basis_points: 3000 },
                { member_id: g.cleo, basis_points: 2000 },
              ],
            },
          },
        },
      ),
    ]);
    await createBill(t.db, g, { anchor: '2027-01-15', amount: 9_999, presetId });
    await tickAt(tickDeps(t.db), '2027-02-20T10:00:00Z');
    const [jan, feb] = await postedExpenses(t.db, g.groupId);
    const byMember = (e: typeof jan) =>
      Object.fromEntries((e?.payload.shares ?? []).map((s) => [s.member_id, s.amount]));
    // Largest remainder: 4999.5, 2999.7 and 1999.8 give the two extra units to Cleo and Ben.
    expect(byMember(jan)).toEqual({ [g.ana]: 4999, [g.ben]: 3000, [g.cleo]: 2000 });
    // 04 Algorithms section 6.3 example: A 6249, B 3750.
    expect(byMember(feb)).toEqual({ [g.ana]: 6249, [g.ben]: 3750 });
  });

  it('splits a pro-rata bill by active days (section 6.4 example)', async () => {
    const g = await seedGroup(t.db, { cleo: [{ join_date: '2027-07-10', leave_date: null }] });
    await createBill(t.db, g, { anchor: '2027-07-01', amount: 150_000, proRata: true });
    await tickAt(tickDeps(t.db), '2027-07-05T10:00:00Z');
    const [july] = await postedExpenses(t.db, g.groupId);
    const shares = Object.fromEntries(
      (july?.payload.shares ?? []).map((s) => [s.member_id, s.amount]),
    );
    expect(shares).toEqual({ [g.ana]: 55_357, [g.ben]: 55_357, [g.cleo]: 39_286 });
  });

  it('logs a bill that waits for a rate by code only and posts the other bills and groups', async () => {
    const g1 = await seedGroup(t.db);
    const g2 = await seedGroup(t.db);
    const waiting = await createBill(t.db, g1, {
      anchor: '2027-01-15',
      currency: 'USD',
      title: 'Secret title',
    });
    await createBill(t.db, g1, { anchor: '2027-01-16' });
    await createBill(t.db, g2, { anchor: '2027-01-14' });
    const lines: string[] = [];
    const report = await tickAt(
      tickDeps(t.db, { log: (_at, msg) => lines.push(msg) }),
      '2027-01-20T10:00:00Z',
    );
    expect(report.posted).toBe(2);
    // No rate in the store yet: not a failure, the run waits and keeps its date.
    expect(report.failures).toEqual([]);
    expect(report.waiting).toBe(1);
    expect(await dates(g1.groupId)).toEqual(['2027-01-16']);
    expect(await dates(g2.groupId)).toEqual(['2027-01-14']);
    expect(await nextDueOf(t.db, g1.groupId, waiting)).toBe('2027-01-15');
    const text = lines.join('\n');
    expect(text).toContain('RATE_PENDING');
    for (const secret of ['Secret', g1.groupId, waiting, g1.ana])
      expect(text).not.toContain(secret);
  });

  it('logs a failing bill by code only and posts the other bills', async () => {
    const g = await seedGroup(t.db);
    // A percent split that names a member who does not exist cannot be built.
    const bad = await createBill(t.db, g, {
      anchor: '2027-01-15',
      title: 'Secret title',
      proRata: true,
      split: {
        method: 'exact',
        inputs: {
          participants: [
            { member_id: g.ana, amount: 60_000 },
            { member_id: g.ben, amount: 30_000 },
          ],
        },
      },
    });
    await createBill(t.db, g, { anchor: '2027-01-16' });
    const lines: string[] = [];
    const report = await tickAt(
      tickDeps(t.db, { log: (_at, msg) => lines.push(msg) }),
      '2027-01-20T10:00:00Z',
    );
    expect(report.posted).toBe(1);
    expect(report.failures).toEqual([
      { groupId: g.groupId, billId: bad, code: 'SPLIT_UNSUPPORTED' },
    ]);
    expect(await nextDueOf(t.db, g.groupId, bad)).toBe('2027-01-15');
    const text = lines.join('\n');
    expect(text).toContain('SPLIT_UNSUPPORTED');
    for (const secret of ['Secret', g.groupId, bad, g.ana]) expect(text).not.toContain(secret);
  });

  it('does not count system posts as group activity (O3)', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    await t.db.execute(
      sql`update groups set last_activity_at = '2026-01-01T00:00:00Z' where id = ${g.groupId}`,
    );
    await tickAt(tickDeps(t.db), '2027-01-20T10:00:00Z');
    const [row] = await t.db
      .select({ at: groups.lastActivityAt, head: groups.headSeq })
      .from(groups)
      .where(and(eq(groups.id, g.groupId)));
    expect(row?.at.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(await dates(g.groupId)).toEqual(['2027-01-15']);
  });

  it('serves the system event in a pull that passes the client schema', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    await tickAt(tickDeps(t.db), '2027-01-20T10:00:00Z');
    const app = createApp({ config: { maxBodyBytes: 1_048_576, version: 'test' }, db: t.db });
    const res = await app.request(`/v1/groups/${g.groupId}/events?after=0&limit=500`, {
      headers: { authorization: `Bearer ${g.token}` },
    });
    expect(res.status).toBe(200);
    const body = PullResponse.parse(await res.json());
    const system = body.events.filter((e) => e.author_kind === 'system');
    expect(system).toHaveLength(1);
    expect(system[0]?.type).toBe('expense.created');
    expect(system[0]?.device_id).toBe('system');
  });
});
