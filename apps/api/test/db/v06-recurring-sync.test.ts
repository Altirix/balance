import { beforeEach, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/pglite';
import { and, eq } from 'drizzle-orm';
import { ClientEvent, newId } from '@balance/schema';
import { dbSchema, type Database } from '../../src/db/client';
import { appendEvents, SERVER_CALLER } from '../../src/db/event-store';
import { recurringBills, recurringOccurrences } from '../../src/db/schema/index';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';
import { CREATOR, DEVICE, openTestDb, seedGroup, type TestDb } from './helpers';

/*
 * The append path keeps `recurring_bills` in step with the bills a push changed. Before 0.6 it
 * ran two statements for each changed bill (its last posted run, then an upsert), so an import of
 * n bills ran 2n statements under the group row lock. Now it runs two for the whole push.
 */

let t: TestDb;
let loader: GroupStateLoader;
let statements: string[];
let db: Database;

beforeEach(async () => {
  t = await openTestDb();
  loader = createFoldingStateLoader();
  statements = [];
  db = drizzle(t.client, {
    schema: dbSchema,
    logger: { logQuery: (query) => statements.push(query) },
  });
});

function recurringEvent(
  billId: string,
  groupId: string,
  type: string,
  base: number,
  payload: unknown,
) {
  return ClientEvent.parse({
    id: newId(),
    group_id: groupId,
    entity_id: billId,
    base_version: base,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type,
    entity_type: 'recurring',
    payload,
  });
}

function bill(anchor: string) {
  return {
    title: 'Rent',
    amount: 90_000,
    currency: 'EUR',
    payer_member_id: CREATOR,
    preset_id: null,
    split: { method: 'equal', inputs: { participants: [{ member_id: CREATOR }] } },
    category_id: newId(),
    frequency: 'monthly',
    anchor_date: anchor,
    day_of_month: null,
    end_date: null,
    pro_rata: false,
  };
}

async function nextDue(groupId: string, billId: string) {
  const [r] = await t.db
    .select()
    .from(recurringBills)
    .where(and(eq(recurringBills.groupId, groupId), eq(recurringBills.id, billId)));
  return r;
}

const touchesRecurring = (q: string) => /"recurring_(bills|occurrences)"/.test(q);

describe('recurring_bills sync of one push (v0.6)', () => {
  it('writes the rows of many new bills with a fixed number of statements', async () => {
    const groupId = await seedGroup(t.db, loader);
    const ids = Array.from({ length: 60 }, () => newId());
    const events = ids.map((id) =>
      recurringEvent(id, groupId, 'recurring.created', 0, bill('2027-01-31')),
    );

    statements = [];
    const out = await appendEvents(db, groupId, events, { loader, caller: SERVER_CALLER });

    expect(out.accepted).toBe(true);
    // Claims lookup is skipped (no expense), so: the last posted runs, then one upsert.
    expect(statements.filter(touchesRecurring)).toHaveLength(2);
    for (const id of [ids[0], ids[59]] as string[]) {
      expect(await nextDue(groupId, id)).toMatchObject({ nextDue: '2027-01-31', paused: false });
    }
  });

  it('starts each changed bill after its own last posted run, and clears a paused one', async () => {
    const groupId = await seedGroup(t.db, loader);
    const [posted, fresh, paused] = [newId(), newId(), newId()];
    const created = [posted, fresh, paused].map((id) =>
      recurringEvent(id, groupId, 'recurring.created', 0, bill('2027-01-31')),
    );
    expect(
      (await appendEvents(t.db, groupId, created, { loader, caller: SERVER_CALLER })).accepted,
    ).toBe(true);
    await t.db.insert(recurringOccurrences).values({
      groupId,
      recurringBillId: posted,
      occurrenceDate: '2027-02-28',
      expenseId: newId(),
      eventId: newId(),
    });

    const changes = [
      recurringEvent(posted, groupId, 'recurring.updated', 1, bill('2027-01-31')),
      recurringEvent(fresh, groupId, 'recurring.updated', 1, bill('2027-04-15')),
      recurringEvent(paused, groupId, 'recurring.paused', 1, {}),
    ];
    const out = await appendEvents(t.db, groupId, changes, { loader, caller: SERVER_CALLER });

    expect(out.accepted).toBe(true);
    expect(await nextDue(groupId, posted)).toMatchObject({ nextDue: '2027-03-31' });
    expect(await nextDue(groupId, fresh)).toMatchObject({ nextDue: '2027-04-15' });
    expect(await nextDue(groupId, paused)).toMatchObject({ nextDue: null, paused: true });
  });
});
