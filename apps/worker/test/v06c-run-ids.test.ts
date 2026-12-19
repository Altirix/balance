import { beforeEach, describe, expect, it } from 'vitest';
import { occurrenceEventId, occurrenceExpenseId } from '@balance/core';
import { newId, type EventId } from '@balance/schema';
import {
  createBill,
  memberEvent,
  openTestDb,
  postedExpenses,
  push,
  seedGroup,
  tickAt,
  tickDeps,
  type TestDb,
  type TestGroup,
} from './helpers';

/**
 * Fable review S3: run event IDs were a public hash of group, bill and date, and event IDs are
 * unique across the instance. Another group could store them first and stop the bill silently.
 */

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
}, 60_000);

const RUNS = ['2027-01-15', '2027-02-15'];

/** A settlement of Ana to Ben in `g`. */
function settlement(g: TestGroup, entityId: string = newId()) {
  return memberEvent(
    g.groupId,
    g.ana,
    { type: 'settlement.created', entity_type: 'settlement', entity_id: entityId },
    {
      from_member_id: g.ana,
      to_member_id: g.ben,
      amount: 100,
      currency: 'EUR',
      rate: '1',
      base_amount: 100,
      settled_date: '2026-12-01',
      method: 'manual',
      note: null,
    },
  );
}

/** A settlement of `g` with the given event ID: any event of any group takes the ID. */
function settlementWithId(g: TestGroup, id: EventId) {
  return { ...settlement(g), id };
}

describe('recurring run IDs (Fable review S3)', () => {
  it('posts every run when another group already stored the IDs that the runs used to get', async () => {
    const victim = await seedGroup(t.db);
    const billId = await createBill(t.db, victim, { anchor: RUNS[0] });
    const attacker = await seedGroup(t.db);
    const taken = RUNS.map((date) => occurrenceEventId(victim.groupId, billId, date));
    for (const id of taken) await push(t.db, attacker.groupId, [settlementWithId(attacker, id)]);

    const report = await tickAt(tickDeps(t.db), '2027-02-20T10:00:00Z');
    expect(report.failures).toEqual([]);
    expect(report.posted).toBe(RUNS.length);
    const posted = await postedExpenses(t.db, victim.groupId);
    expect(posted.map((e) => e.payload.occurrence_date)).toEqual(RUNS);
    expect(posted.map((e) => e.row.id)).not.toContain(taken[0]);
  });

  it('posts the run when a member already used the expense ID that the run used to get', async () => {
    const g = await seedGroup(t.db);
    const billId = await createBill(t.db, g, { anchor: RUNS[0] });
    const expenseId = occurrenceExpenseId(g.groupId, billId, RUNS[0] ?? '');
    await push(t.db, g.groupId, [settlement(g, expenseId)]);
    // An expense with that ID would do the same; a settlement keeps the test short.
    const report = await tickAt(tickDeps(t.db), '2027-01-20T10:00:00Z');
    expect(report.failures).toEqual([]);
    expect(report.posted).toBe(1);
  });
});
