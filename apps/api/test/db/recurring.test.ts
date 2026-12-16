import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { ClientEvent, newId } from '@balance/schema';
import { appendEvents, purgeGroup, SERVER_CALLER } from '../../src/db/event-store';
import { recurringBills } from '../../src/db/schema/index';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';
import { CREATOR, DEVICE, openTestDb, seedGroup, type TestDb } from './helpers';

let t: TestDb;
let loader: GroupStateLoader;

beforeEach(async () => {
  t = await openTestDb();
  loader = createFoldingStateLoader();
});

afterEach(async () => {
  await t.client.close();
});

function recurringEvent(
  groupId: string,
  billId: string,
  type: string,
  baseVersion: number,
  payload: unknown,
): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: groupId,
    entity_id: billId,
    base_version: baseVersion,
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

async function row(groupId: string, billId: string) {
  const [r] = await t.db
    .select()
    .from(recurringBills)
    .where(and(eq(recurringBills.groupId, groupId), eq(recurringBills.id, billId)));
  return r;
}

async function push(groupId: string, e: ClientEvent): Promise<void> {
  const out = await appendEvents(t.db, groupId, [e], { loader, caller: SERVER_CALLER });
  expect(out.accepted).toBe(true);
}

describe('recurring_bills maintained by the append path', () => {
  it('follows create, update, pause, resume, delete and rollback', async () => {
    const groupId = await seedGroup(t.db, loader);
    const billId = newId();
    const created = recurringEvent(groupId, billId, 'recurring.created', 0, bill('2027-01-31'));
    await push(groupId, created);
    expect(await row(groupId, billId)).toMatchObject({
      nextDue: '2027-01-31',
      paused: false,
      deleted: false,
    });

    await push(
      groupId,
      recurringEvent(groupId, billId, 'recurring.updated', 1, bill('2027-03-10')),
    );
    expect((await row(groupId, billId))?.nextDue).toBe('2027-03-10');

    await push(groupId, recurringEvent(groupId, billId, 'recurring.paused', 2, {}));
    expect(await row(groupId, billId)).toMatchObject({ nextDue: null, paused: true });

    await push(
      groupId,
      recurringEvent(groupId, billId, 'recurring.resumed', 3, { resume_from: '2027-05-11' }),
    );
    expect(await row(groupId, billId)).toMatchObject({ nextDue: '2027-06-10', paused: false });

    await push(groupId, recurringEvent(groupId, billId, 'recurring.deleted', 4, {}));
    expect(await row(groupId, billId)).toMatchObject({ nextDue: null, deleted: true });

    // A rollback to the first version brings the bill back with its first schedule (D05).
    await push(
      groupId,
      recurringEvent(groupId, billId, 'entity.rolled_back', 5, { target_event_id: created.id }),
    );
    expect(await row(groupId, billId)).toMatchObject({
      nextDue: '2027-01-31',
      paused: false,
      deleted: false,
    });
  });

  it('removes the rows with the group (D27)', async () => {
    const groupId = await seedGroup(t.db, loader);
    const billId = newId();
    await push(
      groupId,
      recurringEvent(groupId, billId, 'recurring.created', 0, bill('2027-01-31')),
    );
    expect(await purgeGroup(t.db, groupId)).toBe(true);
    expect(await row(groupId, billId)).toBeUndefined();
  });
});
