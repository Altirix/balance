import { newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildActivity, isolateRtl, type LooseEvent } from '../src/features/activity/build';
import type { OutboxRow } from '../src/db/schema';
import { LogBuilder } from './activity-seed';
import { DINNER_SCAN, receiptPayload } from './receipt-support';
import type { ReceiptScanInput } from '@balance/core';

/** A group, and an open receipt "Dinner" made by Ana. */
function dinner(scan?: ReceiptScanInput) {
  const log = new LogBuilder();
  log.createGroup();
  const built = receiptPayload({
    payer: log.ids.Ana as string,
    date: '2025-11-20',
    ...(scan === undefined ? {} : { scan }),
  });
  const expenseId = newId();
  log.add({
    type: 'expense.created',
    entity_type: 'expense',
    entity_id: expenseId,
    payload: built.payload,
    ts: '2025-11-20T18:00:00.000Z',
  });
  return { log, expenseId, lines: built.lineIds, payload: built.payload };
}

/** One tap event. `at` is the minute of the evening. */
function tap(
  d: ReturnType<typeof dinner>,
  by: string,
  at: number,
  rows: [item: string, member: string, weight?: number][],
) {
  const time = new Date(Date.UTC(2025, 10, 20, 18, at)).toISOString();
  return d.log.add({
    type: 'expense.items_assigned',
    entity_type: 'expense',
    entity_id: d.expenseId,
    author: d.log.ids[by] as string,
    ts: time,
    payload: {
      assignments: rows.map(([item, member, weight]) => ({
        item_id: d.lines[item],
        member_id: d.log.ids[member],
        weight: weight ?? 1,
      })),
    },
  });
}

function model(d: ReturnType<typeof dinner>, outbox: OutboxRow[] = []) {
  return buildActivity({
    groupId: d.log.groupId,
    events: d.log.events as unknown as LooseEvent[],
    outbox,
  });
}

const sentences = (d: ReturnType<typeof dinner>) => model(d).entries.map((e) => e.sentence);

describe('activity: item names in sentences', () => {
  it('puts right to left names between direction isolates, and leaves plain names alone', () => {
    expect(isolateRtl('Pizza')).toBe('Pizza');
    expect(isolateRtl('\u05e4\u05d9\u05e6\u05d4')).toBe('\u2068\u05e4\u05d9\u05e6\u05d4\u2069');
    expect(isolateRtl('x\u202ey')).toBe('\u2068x\u202ey\u2069');
  });

  it('isolates a right to left item name in the change line', () => {
    const hebrew = '\u05e4\u05d9\u05e6\u05d4';
    const first = DINNER_SCAN.items[0];
    const d = dinner({
      ...DINNER_SCAN,
      items: [
        { ...(first as (typeof DINNER_SCAN.items)[number]), name: hebrew },
        ...DINNER_SCAN.items.slice(1),
      ],
    });
    tap(d, 'Ana', 1, [[hebrew, 'Ana']]);
    expect(model(d).entries[0]?.lines).toEqual([`Ana chose \u2068${hebrew}\u2069`]);
  });
});

describe('activity: tapping sessions', () => {
  it('many taps of one member are one row', () => {
    const d = dinner();
    tap(d, 'Ana', 1, [['Pizza', 'Ana']]);
    tap(d, 'Ana', 2, [['Beer', 'Ana']]);
    tap(d, 'Ana', 4, [['Salad', 'Ana']]);
    const entries = model(d).entries;
    expect(entries.map((e) => e.sentence)).toEqual(
      ['Ana chose 3 items on Dinner', 'Ana added Dinner', 'Ana created the group Flat 12']
        .filter((x) => x !== 'Ana created the group Flat 12')
        .concat(['Ana created the group Flat 12']),
    );
    const row = entries[0];
    expect(row?.lines).toEqual(['Ana chose Pizza, Beer, Salad']);
    expect(row?.eventIds).toHaveLength(3);
    expect(row?.filters).toEqual(['all', 'expenses']);
    expect(row?.undo).toBeNull();
    expect(row?.target).toMatchObject({ kind: 'open', entityId: d.expenseId });
  });

  it('taps of two members at the same time are one row for each', () => {
    const d = dinner();
    tap(d, 'Ana', 1, [['Pizza', 'Ana']]);
    tap(d, 'Ben', 2, [['Beer', 'Ben']]);
    tap(d, 'Ana', 3, [['Salad', 'Ana']]);
    tap(d, 'Ben', 4, [['Water', 'Ben']]);
    const rows = model(d).entries.slice(0, 2);
    // Each row sits where its last tap is, newest first.
    expect(rows.map((e) => e.sentence)).toEqual([
      'Ben chose 2 items on Dinner',
      'Ana chose 2 items on Dinner',
    ]);
    expect(rows[0]?.lines).toEqual(['Ben chose Beer, Water']);
  });

  it('a pause of more than ten minutes starts a new row', () => {
    const d = dinner();
    tap(d, 'Ana', 1, [['Pizza', 'Ana']]);
    tap(d, 'Ana', 5, [['Beer', 'Ana']]);
    tap(d, 'Ana', 30, [['Salad', 'Ana']]);
    expect(sentences(d).slice(0, 2)).toEqual([
      'Ana chose 1 item on Dinner',
      'Ana chose 2 items on Dinner',
    ]);
  });

  it('another change to the expense ends the session', () => {
    const d = dinner();
    tap(d, 'Ana', 1, [['Pizza', 'Ana']]);
    d.log.add({
      type: 'expense.updated',
      entity_type: 'expense',
      entity_id: d.expenseId,
      payload: { ...d.payload, note: 'Shared pizza night' },
      ts: new Date(Date.UTC(2025, 10, 20, 18, 2)).toISOString(),
    });
    tap(d, 'Ana', 3, [['Beer', 'Ana']]);
    expect(sentences(d).slice(0, 3)).toEqual([
      'Ana chose 1 item on Dinner',
      'Ana edited Dinner',
      'Ana chose 1 item on Dinner',
    ]);
  });

  it('a member who assigns for another member is named, and so are the lines', () => {
    const d = dinner();
    tap(d, 'Ana', 1, [
      ['Pizza', 'Ben'],
      ['Beer', 'Chloe'],
    ]);
    const row = model(d).entries[0];
    expect(row?.sentence).toBe('Ana assigned 2 items on Dinner');
    expect(row?.lines).toEqual(['Ben chose Pizza', 'Chloe chose Beer']);
  });

  it('removed lines and changed shares read in words', () => {
    const d = dinner();
    tap(d, 'Ana', 0, [
      ['Pizza', 'Ana'],
      ['Beer', 'Ana'],
    ]);
    tap(d, 'Ben', 20, [['Pizza', 'Ana', 0]]);
    tap(d, 'Ben', 21, [['Beer', 'Ana', 2]]);
    const rows = model(d).entries;
    expect(rows[0]?.sentence).toBe('Ben changed items on Dinner');
    expect(rows[0]?.lines).toEqual(['Ana removed from Pizza', 'Ana changed shares of Beer']);
  });

  it('a session that only removes lines says so, and taps that cancel out say "changed"', () => {
    const d = dinner();
    tap(d, 'Ana', 0, [['Pizza', 'Ana']]);
    tap(d, 'Ben', 20, [['Pizza', 'Ana', 0]]);
    expect(sentences(d)[0]).toBe('Ben removed 1 item on Dinner');
    tap(d, 'Chloe', 40, [['Salad', 'Chloe']]);
    tap(d, 'Chloe', 41, [['Salad', 'Chloe', 0]]);
    const row = model(d).entries[0];
    expect(row?.sentence).toBe('Chloe changed items on Dinner');
    expect(row?.lines).toEqual([]);
  });

  it('pending taps in the outbox join the session of the same author', () => {
    const d = dinner();
    tap(d, 'Ana', 1, [['Pizza', 'Ana']]);
    const pending = tap(d, 'Ana', 2, [['Beer', 'Ana']]);
    d.log.events.pop();
    const row: OutboxRow = {
      id: pending.id,
      group_id: d.log.groupId,
      local_order: 1,
      state: 'pending',
      error: null,
      event: pending as never,
    };
    const entries = model(d, [row]).entries;
    expect(entries[0]).toMatchObject({ sentence: 'Ana chose 2 items on Dinner', pending: true });
    expect(entries[0]?.eventIds).toHaveLength(2);
  });
});
