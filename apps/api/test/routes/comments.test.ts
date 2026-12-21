import { beforeEach, describe, expect, it } from 'vitest';
import { project } from '@balance/core';
import { ClientEvent, newId, PullResponse, PushRejectedResponse } from '@balance/schema';
import type { Hono } from 'hono';
import { CREATOR, DEVICE, memberAdded, openTestDb, type TestDb } from '../db/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { createGroupRaw, makeApp, pull, push, type Group } from '../security/helpers';

/*
 * Comments on an expense (I30): the server stores them, sends them to every device, and refuses
 * one in another member's name.
 */

const BEN = newId();
const DINNER = newId();

let t: TestDb;
let app: Hono;
let g: Group;

const event = (entityType: string, action: string, entityId: string, more: object) =>
  ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: entityId,
    base_version: 0,
    author_kind: 'member',
    author_member_id: BEN,
    device_id: DEVICE,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type: `${entityType}.${action}`,
    entity_type: entityType,
    ...more,
  });

const comment = (id: string, writer: string) =>
  event('comment', 'added', id, {
    payload: {
      expense_id: DINNER,
      member_id: writer,
      written_at: '2026-01-05T20:00:00.000Z',
      text: 'Was the wine shared?',
    },
  });

const dinner = () =>
  event('expense', 'created', DINNER, {
    payload: {
      title: 'Dinner',
      expense_date: '2026-01-05',
      category_id: newId(),
      amount: 9_000,
      currency: 'EUR',
      rate: '1',
      rate_source: 'manual',
      base_amount: 9_000,
      payers: [{ member_id: BEN, amount: 9_000, base_amount: 9_000 }],
      split: { method: 'equal', inputs: { participants: [{ member_id: BEN }] } },
      shares: [{ member_id: BEN, amount: 9_000, base_amount: 9_000 }],
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    },
  });

beforeEach(async () => {
  t = await openTestDb();
  app = makeApp(t, PERMISSIVE_TEST_LIMITS);
  const created = await createGroupRaw(app, undefined, [memberAdded(newId(), 'Ben', BEN)]);
  g = created.group;
  expect((await push(app, g, [dinner()])).status).toBe(200);
});

describe('comments on an expense', () => {
  it('stores a comment and its removal, and sends both to every device', async () => {
    const id = newId();

    const added = await push(app, g, [comment(id, BEN)]);
    const removed = await push(app, g, [
      event('comment', 'removed', id, { base_version: 1, payload: {} }),
    ]);

    expect([added.status, removed.status]).toEqual([200, 200]);
    const { events } = PullResponse.parse(await (await pull(app, g)).json());
    expect(project(events).comments[id]).toMatchObject({
      removed: true,
      data: { member_id: BEN, text: 'Was the wine shared?' },
    });
  });

  it("refuses a comment in another member's name", async () => {
    const res = await push(app, g, [comment(newId(), CREATOR)]);

    expect(res.status).toBe(422);
    expect(PushRejectedResponse.parse(await res.json()).results).toEqual([
      expect.objectContaining({ status: 'invalid', code: 'INVARIANT_VIOLATION' }),
    ]);
  });
});
