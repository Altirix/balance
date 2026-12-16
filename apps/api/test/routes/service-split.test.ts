import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeShares, computeBalances, project } from '@balance/core';
import { ClientEvent, newId, PullResponse, PushRejectedResponse, Split } from '@balance/schema';
import type { Hono } from 'hono';
import { CREATOR, DEVICE, memberAdded, openTestDb, type TestDb } from '../db/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { createGroupRaw, makeApp, pull, push, type Group } from '../security/helpers';

/*
 * The service split of an itemised expense (04 Algorithms 3.16, invariant I26): the API keeps each
 * rule and folds it for every member. It refuses, per event, a mode it does not know, a fee payer
 * who is not a member of the group, and shares that do not follow the rule.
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
const CLEO = newId();
const itemId = (n: number) => `00000000-0000-7000-8000-${String(n + 1).padStart(12, '0')}`;

/** Ana had 30.00, Ben had 10.00, and the fee is 4.00. */
function inputs(rule: unknown): Record<string, unknown> {
  return {
    items: [
      { item_id: itemId(0), price: 3000, assignees: [{ member_id: CREATOR, weight: 1 }] },
      { item_id: itemId(1), price: 1000, assignees: [{ member_id: BEN, weight: 1 }] },
    ],
    discount: 0,
    tax: 0,
    tax_included: false,
    service: 400,
    ...(rule === undefined ? {} : { service_split: rule }),
    tip: 0,
  };
}

/** A raw expense event (not parsed, so a bad one reaches the server as sent). */
function expense(
  g: Group,
  splitInputs: Record<string, unknown>,
  shares: readonly (readonly [string, number])[],
): Record<string, unknown> {
  const amount = 4400;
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
      title: 'Takeaway',
      expense_date: '2026-01-05',
      category_id: newId(),
      amount,
      currency: 'EUR',
      rate: '1',
      rate_source: 'manual',
      base_amount: amount,
      payers: [{ member_id: CREATOR, amount, base_amount: amount }],
      split: { method: 'item', inputs: splitInputs },
      shares: shares.map(([member_id, a]) => ({ member_id, amount: a, base_amount: a })),
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    },
  };
}

/** The shares core gives for the inputs, as the app would send them. */
function sharesFor(splitInputs: Record<string, unknown>): [string, number][] {
  const split = Split.parse({ method: 'item', inputs: splitInputs });
  return computeShares(4400, split, { memberIds: [CREATOR, BEN, CLEO] }).map((s) => [
    s.member_id,
    s.amount,
  ]);
}

async function threeMembers(): Promise<Group> {
  const { res, group } = await createGroupRaw(app, undefined, [
    memberAdded(newId(), 'Ben', BEN),
    memberAdded(newId(), 'Cleo', CLEO),
  ]);
  expect(res.status).toBe(201);
  return group;
}

describe('service split on pushed expenses (I26)', () => {
  it('keeps each rule, and every member folds the same balances', async () => {
    const g = await threeMembers();
    const cases: [unknown, [string, number][]][] = [
      [
        undefined,
        [
          [CREATOR, 3300],
          [BEN, 1100],
        ],
      ],
      [
        { mode: 'equal' },
        [
          [CREATOR, 3200],
          [BEN, 1200],
        ],
      ],
      [
        { mode: 'member', member_id: CLEO },
        [
          [CREATOR, 3000],
          [BEN, 1000],
          [CLEO, 400],
        ],
      ],
    ];
    const events: ClientEvent[] = [];
    for (const [rule, shares] of cases) {
      const split = inputs(rule);
      expect(sharesFor(split).sort()).toEqual([...shares].sort());
      events.push(ClientEvent.parse(expense(g, split, shares)));
    }
    expect((await push(app, g, events)).status).toBe(200);
    const body = PullResponse.parse(await (await pull(app, g)).json());
    const state = project(body.events);
    const rules = events.map((e) => {
      const split = state.expenses[e.entity_id]?.data.split;
      return split?.method === 'item' ? split.inputs.service_split : null;
    });
    expect(rules).toEqual([undefined, { mode: 'equal' }, { mode: 'member', member_id: CLEO }]);
    const balances = computeBalances(state);
    // Ana paid 132.00 and owes 33.00 + 32.00 + 30.00. Ben owes 11.00 + 12.00 + 10.00. Cleo 4.00.
    expect(balances.get(CREATOR)).toBe(13_200 - 9_500);
    expect(balances.get(BEN)).toBe(-3_300);
    expect(balances.get(CLEO)).toBe(-400);
  });

  it('refuses an unknown mode, a fee payer outside the group, and shares that ignore the rule', async () => {
    const g = await threeMembers();
    const proportional: [string, number][] = [
      [CREATOR, 3300],
      [BEN, 1100],
    ];
    const stranger = newId();
    const bad: [Record<string, unknown>, [string, number][], string][] = [
      [inputs({ mode: 'half' }), proportional, 'INVARIANT_VIOLATION'],
      [inputs({ mode: 'member' }), proportional, 'INVARIANT_VIOLATION'],
      [inputs({ mode: 'equal', member_id: BEN }), proportional, 'INVARIANT_VIOLATION'],
      [
        inputs({ mode: 'member', member_id: stranger }),
        [
          [CREATOR, 3000],
          [BEN, 1000],
          [stranger, 400],
        ],
        'UNKNOWN_REFERENCE',
      ],
      [inputs({ mode: 'equal' }), proportional, 'INVARIANT_VIOLATION'],
    ];
    for (const [splitInputs, shares, code] of bad) {
      const event = expense(g, splitInputs, shares);
      const res = await push(app, g, [event as unknown as ClientEvent]);
      expect(res.status).toBe(422);
      const answer = PushRejectedResponse.parse(await res.json());
      expect(answer.results).toEqual([
        expect.objectContaining({ id: event.id, status: 'invalid', code }),
      ]);
    }
    const body = PullResponse.parse(await (await pull(app, g)).json());
    expect(body.events.filter((e) => e.type === 'expense.created')).toEqual([]);
  });
});
