import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { project, type ProjectionState } from '@balance/core';
import {
  ClientEvent,
  MAX_RECEIPT_ASSIGNEE_ENTRIES,
  newId,
  type StoredEvent,
} from '@balance/schema';
import type { Hono } from 'hono';
import { receiptWorkUnits } from '../../src/db/event-store';
import { CREATOR, DEVICE, memberAdded, openTestDb, type TestDb } from './helpers';
import {
  createGroup,
  expectRateLimited,
  limitsWith,
  makeApp,
  push,
  type Group,
} from '../security/helpers';

const NOW = 1_800_000_000_000;
const LINES = 10;
const PRICE = 500;

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  if (!t.client.closed) await t.client.close();
});

/** An app whose receipt work budget of each group is `max` units, with no refill. */
function appWithReceiptBudget(max: number): Hono {
  return makeApp(t, limitsWith({ receiptWorkPerGroup: { max, windowSeconds: 3600 } }), {
    now: () => NOW,
  });
}

function event(
  g: Group,
  entityId: string,
  type: string,
  payload: object,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: entityId,
    base_version: baseVersion,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type,
    entity_type: type.split('.')[0],
    payload,
  });
}

const itemId = (n: number) => `00000000-0000-7000-8000-${String(n + 1).padStart(12, '0')}`;

/** An open receipt of `LINES` lines that nobody holds yet, paid by the creator. */
function openReceipt(g: Group, id: string): ClientEvent {
  const amount = LINES * PRICE;
  const line = { member_id: CREATOR, amount, base_amount: amount };
  return event(
    g,
    id,
    'expense.created',
    {
      title: 'Dinner',
      expense_date: '2026-01-05',
      category_id: newId(),
      amount,
      currency: 'EUR',
      rate: '1',
      rate_source: 'manual',
      base_amount: amount,
      payers: [line],
      split: {
        method: 'item',
        inputs: {
          items: Array.from({ length: LINES }, (_, n) => ({
            item_id: itemId(n),
            price: PRICE,
            assignees: [],
          })),
          discount: 0,
          tax: 0,
          tax_included: false,
          tip: 0,
        },
      },
      shares: [line],
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    },
    0,
  );
}

function assign(
  g: Group,
  expenseId: string,
  rows: { item: number; member: string; weight: number }[],
  baseVersion = 1,
): ClientEvent {
  return event(
    g,
    expenseId,
    'expense.items_assigned',
    {
      assignments: rows.map((r) => ({
        item_id: itemId(r.item),
        member_id: r.member,
        weight: r.weight,
      })),
    },
    baseVersion,
  );
}

/** Rows that put both members on every line. */
function everyLine(ben: string) {
  return Array.from({ length: LINES }, (_, n) => [
    { item: n, member: CREATOR, weight: 1 },
    { item: n, member: ben, weight: 1 },
  ]).flat();
}

async function serverState(app: Hono, g: Group): Promise<ProjectionState> {
  const res = await app.request(`/v1/groups/${g.id}/events?after=0&limit=500`, {
    headers: { authorization: `Bearer ${g.token}` },
  });
  const body = (await res.json()) as { events: StoredEvent[] };
  return project(body.events);
}

/** A group with a second member and an open receipt. Pushes cost no receipt work yet. */
async function receiptGroup(app: Hono): Promise<{ g: Group; ben: string; expenseId: string }> {
  const g = await createGroup(app);
  const ben = newId();
  const expenseId = newId();
  const res = await push(app, g, [memberAdded(g.id, 'Ben', ben), openReceipt(g, expenseId)]);
  expect(res.status).toBe(200);
  return { g, ben, expenseId };
}

function weightOf(state: ProjectionState, expenseId: string, member: string): number | undefined {
  const split = state.expenses[expenseId]?.data.split;
  if (split?.method !== 'item') return undefined;
  return split.inputs.items[0]?.assignees.find((a) => a.member_id === member)?.weight;
}

describe('receipt work budget (security review M5-13, U1)', () => {
  it('charges the assignee entries of the target expense', async () => {
    // 1 unit for the first tap (the receipt holds no entry yet), then 20 for each tap on the
    // receipt with 2 members on 10 lines: 1 + 20 + 20 = 41.
    const app = appWithReceiptBudget(41);
    const { g, ben, expenseId } = await receiptGroup(app);
    expect((await push(app, g, [assign(g, expenseId, everyLine(ben))])).status).toBe(200);
    const tap = (weight: number) => assign(g, expenseId, [{ item: 0, member: ben, weight }]);
    expect((await push(app, g, [tap(2)])).status).toBe(200);
    expect((await push(app, g, [tap(3)])).status).toBe(200);
    // One unit for each event would still pass here; 20 for each entry does not.
    await expectRateLimited(await push(app, g, [tap(4)]));
    expect(weightOf(await serverState(app, g), expenseId, ben)).toBe(3);
  });

  it('answers 429 and applies nothing when the receipt work budget is short', async () => {
    const app = appWithReceiptBudget(1);
    const { g, ben, expenseId } = await receiptGroup(app);
    expect((await push(app, g, [assign(g, expenseId, everyLine(ben))])).status).toBe(200);
    const before = await serverState(app, g);
    // The member event comes first and is fine: the whole push is refused all the same.
    const cy = newId();
    const res = await push(app, g, [
      memberAdded(g.id, 'Cy', cy),
      assign(g, expenseId, [{ item: 0, member: ben, weight: 5 }]),
    ]);
    await expectRateLimited(res);
    const after = await serverState(app, g);
    expect(after.members[cy]).toBeUndefined();
    expect(after.expenses[expenseId]).toEqual(before.expenses[expenseId]);
    // Pushes without an assignment still work: the budget has buckets of its own.
    expect((await push(app, g, [memberAdded(g.id, 'Cy', cy)])).status).toBe(200);
  });

  it('costs 1 unit for a receipt with no entry and nothing for other events', async () => {
    const app = appWithReceiptBudget(MAX_RECEIPT_ASSIGNEE_ENTRIES);
    const { g, ben, expenseId } = await receiptGroup(app);
    const state = await serverState(app, g);
    expect(receiptWorkUnits(state, assign(g, expenseId, everyLine(ben)))).toBe(1);
    expect(receiptWorkUnits(state, assign(g, newId(), everyLine(ben)))).toBe(1);
    expect(receiptWorkUnits(state, memberAdded(g.id, 'Cy'))).toBe(0);
    expect((await push(app, g, [assign(g, expenseId, everyLine(ben))])).status).toBe(200);
    const full = await serverState(app, g);
    expect(receiptWorkUnits(full, assign(g, expenseId, everyLine(ben), 2))).toBe(2 * LINES);
  });
});
