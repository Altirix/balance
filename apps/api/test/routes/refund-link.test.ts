import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeBalances, planRefund, project, refundStatus } from '@balance/core';
import { ClientEvent, newId, PullResponse, PushRejectedResponse } from '@balance/schema';
import type { Hono } from 'hono';
import { CREATOR, DEVICE, memberAdded, openTestDb, type TestDb } from '../db/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { createGroupRaw, makeApp, pull, push, type Group } from '../security/helpers';

/*
 * Refunds linked to the expense they give money back for (I29, D39): the API folds the link for
 * every member and refuses, per event, a refund above what is left, a refund of a refund, a link
 * on a positive amount, and the delete of an original that still has refunds.
 */

let t: TestDb;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS);
});

afterEach(async () => {
  if (!t.client.closed) await t.client.close();
});

const BEN = newId();

/** A raw event (not parsed, so a bad one reaches the server as sent). */
function raw(
  g: Group,
  type: string,
  entityId: string,
  baseVersion: number,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return {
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
    entity_type: 'expense',
    payload,
  };
}

/** Dinner of 90.00, paid by Ana, split equally by Ana and Ben. */
function dinner(amount = 9_000): Record<string, unknown> {
  const half = amount / 2;
  return {
    title: 'Dinner',
    expense_date: '2026-01-05',
    category_id: newId(),
    amount,
    currency: 'EUR',
    rate: '1',
    rate_source: 'manual',
    base_amount: amount,
    payers: [{ member_id: CREATOR, amount, base_amount: amount }],
    split: {
      method: 'equal',
      inputs: { participants: [{ member_id: CREATOR }, { member_id: BEN }] },
    },
    shares: [
      { member_id: CREATOR, amount: half, base_amount: half },
      { member_id: BEN, amount: half, base_amount: half },
    ],
    items: [],
    preset_id: null,
    recurring_bill_id: null,
    occurrence_date: null,
    note: null,
  };
}

async function group(): Promise<Group> {
  const { res, group: g } = await createGroupRaw(app, undefined, [
    memberAdded(newId(), 'Ben', BEN),
  ]);
  expect(res.status).toBe(201);
  return g;
}

async function state(g: Group) {
  return project(PullResponse.parse(await (await pull(app, g)).json()).events);
}

async function refused(g: Group, event: Record<string, unknown>, code = 'INVARIANT_VIOLATION') {
  const res = await push(app, g, [event as unknown as ClientEvent]);
  expect(res.status).toBe(422);
  const answer = PushRejectedResponse.parse(await res.json());
  expect(answer.results).toEqual([
    expect.objectContaining({ id: event.id, status: 'invalid', code }),
  ]);
}

describe('refund links on pushed expenses (I29)', () => {
  it('keeps a partial and a full refund, and the balances come back to 0', async () => {
    const g = await group();
    const original = newId();
    expect(
      (await push(app, g, [ClientEvent.parse(raw(g, 'expense.created', original, 0, dinner()))]))
        .status,
    ).toBe(200);
    const part = planRefund(await state(g), original, {
      amount: 3_000,
      date: '2026-01-09',
      note: 'Wine',
    });
    const first = newId();
    expect(
      (await push(app, g, [ClientEvent.parse(raw(g, 'expense.created', first, 0, part))])).status,
    ).toBe(200);
    let s = await state(g);
    expect(s.expenses[first]?.data.refund_of).toBe(original);
    expect(refundStatus(s, original)).toMatchObject({ kind: 'partial', refunded: 3_000 });
    const rest = planRefund(s, original, { amount: 6_000, date: '2026-01-10', note: null });
    expect(
      (await push(app, g, [ClientEvent.parse(raw(g, 'expense.created', newId(), 0, rest))])).status,
    ).toBe(200);
    s = await state(g);
    expect(refundStatus(s, original)?.kind).toBe('full');
    expect([...computeBalances(s).values()].every((v) => v === 0)).toBe(true);
  });

  it('refuses a refund above what is left, a refund of a refund, and a link on a positive amount', async () => {
    const g = await group();
    const original = newId();
    await push(app, g, [ClientEvent.parse(raw(g, 'expense.created', original, 0, dinner()))]);
    const refundId = newId();
    const part = planRefund(await state(g), original, {
      amount: 8_000,
      date: '2026-01-09',
      note: null,
    });
    await push(app, g, [ClientEvent.parse(raw(g, 'expense.created', refundId, 0, part))]);
    const more = planRefund(await state(g), original, {
      amount: 1_000,
      date: '2026-01-09',
      note: null,
    });
    const over = { ...more, amount: -1_002, base_amount: -1_002 };
    over.payers = [
      { member_id: CREATOR, amount: -1_002, base_amount: -1_002 },
    ] as typeof more.payers;
    over.shares = [
      { member_id: CREATOR, amount: -501, base_amount: -501 },
      { member_id: BEN, amount: -501, base_amount: -501 },
    ] as typeof more.shares;
    over.split = {
      method: 'exact',
      inputs: { participants: over.shares.map(({ member_id, amount }) => ({ member_id, amount })) },
    };
    await refused(g, raw(g, 'expense.created', newId(), 0, over));
    await refused(g, raw(g, 'expense.created', newId(), 0, { ...more, refund_of: refundId }));
    await refused(g, raw(g, 'expense.created', newId(), 0, { ...dinner(), refund_of: original }));
    // What is left can still be refunded.
    expect(
      (await push(app, g, [ClientEvent.parse(raw(g, 'expense.created', newId(), 0, more))])).status,
    ).toBe(200);
  });

  it('deletes an original only after its refunds', async () => {
    const g = await group();
    const original = newId();
    await push(app, g, [ClientEvent.parse(raw(g, 'expense.created', original, 0, dinner()))]);
    const refundId = newId();
    const part = planRefund(await state(g), original, {
      amount: 1_000,
      date: '2026-01-09',
      note: null,
    });
    await push(app, g, [ClientEvent.parse(raw(g, 'expense.created', refundId, 0, part))]);
    await refused(g, raw(g, 'expense.deleted', original, 1, {}));
    const both = [
      ClientEvent.parse(raw(g, 'expense.deleted', refundId, 1, {})),
      ClientEvent.parse(raw(g, 'expense.deleted', original, 1, {})),
    ];
    expect((await push(app, g, both)).status).toBe(200);
    const s = await state(g);
    expect([s.expenses[original]?.deleted, s.expenses[refundId]?.deleted]).toEqual([true, true]);
  });
});
