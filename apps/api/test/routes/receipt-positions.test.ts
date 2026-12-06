import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { project } from '@balance/core';
import { ClientEvent, newId, PullResponse, PushRejectedResponse } from '@balance/schema';
import type { Hono } from 'hono';
import { CREATOR, DEVICE, openTestDb, type TestDb } from '../db/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { createGroup, makeApp, pull, push, type Group } from '../security/helpers';

/*
 * Receipt positions and pictures on an itemised expense (02 Architecture 13.5, invariant I24):
 * the API keeps valid ones and refuses, per event, a position out of bounds, a position that
 * names no picture, too many pictures or the same picture twice.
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

const itemId = (n: number) => `00000000-0000-7000-8000-${String(n + 1).padStart(12, '0')}`;
const box = (y: number) => ({ x0: 300, y0: y, x1: 9600, y1: y + 450 });

function inputs(pictures: string[]): Record<string, unknown> {
  return {
    items: [
      {
        item_id: itemId(0),
        price: 300,
        assignees: [],
        position: { picture: 0, box: box(1000), coupon: box(1500) },
      },
      {
        item_id: itemId(1),
        price: 200,
        assignees: [],
        position: { picture: pictures.length > 1 ? 1 : 0, box: box(3000) },
      },
      { item_id: itemId(2), price: 100, assignees: [] },
    ],
    discount: 0,
    tax: 0,
    tax_included: false,
    tip: 0,
    receipt_pictures: pictures.map((attachment_id, i) => ({ attachment_id, top: i * 20_000 })),
  };
}

/** A raw expense event (not parsed, so a bad one reaches the server as sent). */
function expense(g: Group, splitInputs: Record<string, unknown>): Record<string, unknown> {
  const amount = 600;
  const line = { member_id: CREATOR, amount, base_amount: amount };
  return {
    id: newId(),
    group_id: g.id,
    entity_id: newId(),
    base_version: 0,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type: 'expense.created',
    entity_type: 'expense',
    payload: {
      title: 'Shop',
      expense_date: '2026-01-05',
      category_id: newId(),
      amount,
      currency: 'EUR',
      rate: '1',
      rate_source: 'manual',
      base_amount: amount,
      payers: [line],
      split: { method: 'item', inputs: splitInputs },
      shares: [line],
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    },
  };
}

describe('receipt positions on pushed expenses', () => {
  it('keeps valid positions and pictures, and they fold for every member', async () => {
    const g = await createGroup(app);
    const pictures = [newId(), newId()];
    const event = ClientEvent.parse(expense(g, inputs(pictures)));
    expect((await push(app, g, [event])).status).toBe(200);
    const body = PullResponse.parse(await (await pull(app, g)).json());
    const state = project(body.events);
    const split = state.expenses[event.entity_id]?.data.split;
    if (split?.method !== 'item') throw new Error('no receipt');
    expect(split.inputs.receipt_pictures?.map((p) => p.attachment_id)).toEqual(pictures);
    expect(split.inputs.items[0]?.position).toEqual({
      picture: 0,
      box: box(1000),
      coupon: box(1500),
    });
    expect(split.inputs.items[2]?.position).toBeUndefined();
  });

  it('refuses each broken position or picture list with a per-event answer', async () => {
    const g = await createGroup(app);
    const one = [newId()];
    const good = inputs(one);
    const items = good.items as Record<string, unknown>[];
    const withItem0 = (position: unknown) => ({
      ...good,
      items: [{ ...items[0], position }, items[1], items[2]],
    });
    const twin = newId();
    const bad: Record<string, unknown>[] = [
      // A position past the end of the picture list.
      withItem0({ picture: 1, box: box(1000) }),
      // A box edge past 1 (10 000 ten-thousandths).
      withItem0({ picture: 0, box: { ...box(1000), x1: 10_001 } }),
      // A box with no width.
      withItem0({ picture: 0, box: { ...box(1000), x0: 5000, x1: 5000 } }),
      // A fractional edge: positions are whole ten-thousandths.
      withItem0({ picture: 0, box: { ...box(1000), y0: 10.5 } }),
      // Positions with no picture list at all.
      { ...good, receipt_pictures: undefined },
      // Six pictures: one past the cap.
      {
        ...good,
        receipt_pictures: Array.from({ length: 6 }, () => ({ attachment_id: newId(), top: 0 })),
      },
      // The same picture twice.
      {
        ...good,
        receipt_pictures: [
          { attachment_id: twin, top: 0 },
          { attachment_id: twin, top: 100 },
        ],
      },
      // A top past its cap.
      { ...good, receipt_pictures: [{ attachment_id: one[0], top: 1_000_001 }] },
    ];
    for (const splitInputs of bad) {
      const event = expense(g, splitInputs);
      const res = await push(app, g, [event as unknown as ClientEvent]);
      expect(res.status).toBe(422);
      const answer = PushRejectedResponse.parse(await res.json());
      expect(answer.results).toEqual([
        expect.objectContaining({ id: event.id, status: 'invalid', code: 'INVARIANT_VIOLATION' }),
      ]);
    }
    // Nothing of it was stored.
    const body = PullResponse.parse(await (await pull(app, g)).json());
    expect(Object.keys(project(body.events).expenses)).toEqual([]);
  });
});
