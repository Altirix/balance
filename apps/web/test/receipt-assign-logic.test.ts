import { receiptAssignView } from '@balance/core';
import { newId, type ItemAssignmentChange, type ItemId, type MemberId } from '@balance/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveAssignments, ReceiptAssignError } from '../src/features/receipt-assign/actions';
import {
  applyRowsToInputs,
  effectiveRows,
  openReceiptIds,
  readReceipt,
  receiptLines,
  receiptStatus,
  safeAssignView,
  statusText,
  whoText,
} from '../src/features/receipt-assign/model';
import { TapQueue, type QueueClock } from '../src/features/receipt-assign/tap-queue';
import { deleteExpense } from '../src/features/expenses/actions';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { receiptPayload, seedReceipt } from './receipt-support';
import { resetAll } from './helpers';

afterEach(resetAll);

const s = en.receipt.assign;
const ANA = newId();
const BEN = newId();

/** Inputs of a small receipt: Pizza 12.00, Beer 9.00, Salad 6.00. */
function inputsOf(assigned: Record<string, readonly (readonly [string, number])[]> = {}) {
  const built = receiptPayload({
    payer: ANA,
    assigned,
    scan: {
      currency: 'GBP',
      items: [
        { name: 'Pizza', line_minor: 1200 },
        { name: 'Beer', line_minor: 900, quantity: 3 },
        { name: 'Salad', line_minor: 600 },
      ],
    },
  });
  if (built.payload.split.method !== 'item') throw new Error('item split expected');
  return { inputs: built.payload.split.inputs, ids: built.lineIds };
}

const row = (item: string, member: string, weight: number): ItemAssignmentChange => ({
  item_id: item as ItemId,
  member_id: member as MemberId,
  weight,
});

describe('applying taps to the lines', () => {
  it('adds, reweighs, and removes members like the fold does, and skips unknown lines', () => {
    const { inputs, ids } = inputsOf();
    const pizza = ids.Pizza as string;
    const next = applyRowsToInputs(inputs, [
      row(pizza, ANA, 1),
      row(pizza, BEN, 2),
      row(pizza, ANA, 0),
      row(pizza, BEN, 3),
      row('no-such-line', ANA, 1),
    ]);
    expect(next.items[0]?.assignees).toEqual([{ member_id: BEN, weight: 3 }]);
    expect(next.items[1]?.assignees).toEqual([]);
    // The input stays as it was.
    expect(inputs.items[0]?.assignees).toEqual([]);
  });

  it('drops rows that change nothing', () => {
    const { inputs, ids } = inputsOf({ Pizza: [[ANA, 1]] });
    const pizza = ids.Pizza as string;
    expect(
      effectiveRows(inputs, [
        row(pizza, ANA, 1),
        row(pizza, BEN, 0),
        row(pizza, BEN, 1),
        row('gone', ANA, 1),
      ]),
    ).toEqual([row(pizza, BEN, 1)]);
  });
});

describe('words for a line and the receipt', () => {
  it('says who is on a line, spelling out uneven weights', async () => {
    const g = await seedReceipt({});
    const state = await loadState(g.groupId);
    const source = readReceipt(state, g.expenseId);
    if (source.kind !== 'ready') throw new Error('ready expected');
    const lines = receiptLines(state, source.record, source.inputs);
    expect(lines.map((l) => l.label)).toEqual(['Pizza', 'Beer', 'Salad', 'Water']);
    expect(lines[1]?.quantity).toBe(3);
    expect(whoText(lines[0] as never)).toBe(s.whoNone);

    const beer = lines[1];
    if (beer === undefined) throw new Error('line expected');
    const text = (assignees: { name: string; weight: number }[]) =>
      whoText({
        ...beer,
        assignees: assignees.map((a) => ({ ...a, memberId: a.name })),
        totalWeight: assignees.reduce((n, a) => n + a.weight, 0),
      });
    expect(text([{ name: 'Ana', weight: 1 }])).toBe('Ana');
    expect(
      text([
        { name: 'Ana', weight: 1 },
        { name: 'Ben', weight: 1 },
      ]),
    ).toBe('Ana and Ben');
    expect(
      text([
        { name: 'Ana', weight: 2 },
        { name: 'Ben', weight: 1 },
      ]),
    ).toBe('Ana 2 of 3 and Ben 1 of 3');
  });

  it('tells open from counted, with the amount of items left', () => {
    const open = safeAssignView(inputsOf({ Pizza: [[ANA, 1]] }).inputs, [ANA]);
    expect(open).not.toBeNull();
    const status = receiptStatus(open as never);
    expect(status).toEqual({ kind: 'open', unassigned: 2 });
    expect(statusText(status)).toBe(
      'Open: 2 items have no one yet. This receipt does not count in balances yet.',
    );
    const one = receiptStatus(
      receiptAssignView(inputsOf({ Pizza: [[ANA, 1]], Beer: [[ANA, 1]] }).inputs, []),
    );
    expect(statusText(one)).toBe(
      'Open: 1 item has no one yet. This receipt does not count in balances yet.',
    );
    const done = receiptStatus(
      receiptAssignView(
        inputsOf({
          Pizza: [[ANA, 1]],
          Beer: [
            [ANA, 1],
            [BEN, 2],
          ],
          Salad: [[BEN, 1]],
        }).inputs,
        [],
      ),
    );
    expect(done).toEqual({ kind: 'counted' });
    // Every line counted: no banner, the bar says all are assigned.
    expect(statusText(done)).toBeNull();
  });

  it('a member with only a discount line is an open receipt with its own words', () => {
    const built = receiptPayload({
      payer: ANA,
      negativeLines: 'lines',
      assigned: { Pizza: [[ANA, 1]], Coupon: [[BEN, 1]] },
      scan: {
        currency: 'GBP',
        items: [
          { name: 'Pizza', line_minor: 1200 },
          { name: 'Coupon', line_minor: -200 },
        ],
      },
    });
    if (built.payload.split.method !== 'item') throw new Error('item split expected');
    const status = receiptStatus(receiptAssignView(built.payload.split.inputs, []));
    expect(status).toEqual({ kind: 'open_subtotal' });
    expect(statusText(status)).toBe(s.openSubtotal);
  });
});

/** A clock that only moves when the test says so. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: QueueClock = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (handle) => void timers.delete(handle as number),
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...timers]) {
      if (t.at <= now) {
        timers.delete(id);
        t.fn();
      }
    }
  };
  return { clock, advance };
}

describe('TapQueue', () => {
  it('shows a tap at once and writes taps of one pause as one batch', async () => {
    const { clock, advance } = fakeClock();
    const write = vi.fn(async (rows: readonly ItemAssignmentChange[]) => [`e${rows.length}`]);
    const queue = new TapQueue({ write, clock, windowMs: 300 });
    queue.tap([row('i1', ANA, 1)]);
    expect(queue.rows()).toEqual([row('i1', ANA, 1)]);
    advance(200);
    queue.tap([row('i2', ANA, 1)]);
    advance(200);
    expect(write).not.toHaveBeenCalled();
    advance(150);
    await queue.flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[0]).toEqual([row('i1', ANA, 1), row('i2', ANA, 1)]);
    // The written batch stays on top until the state holds its event.
    expect(queue.rows()).toHaveLength(2);
    queue.prune(new Set(['e2']));
    expect(queue.rows()).toEqual([]);
  });

  it('keeps taps in order across two batches and never writes two at once', async () => {
    const { clock, advance } = fakeClock();
    const order: string[] = [];
    let running = 0;
    const write = vi.fn(async (rows: readonly ItemAssignmentChange[]) => {
      running += 1;
      expect(running).toBe(1);
      await Promise.resolve();
      order.push(rows.map((r) => r.item_id).join(','));
      running -= 1;
      return [`e-${order.length}`];
    });
    const queue = new TapQueue({ write, clock, windowMs: 100 });
    queue.tap([row('i1', ANA, 1)]);
    advance(100);
    queue.tap([row('i2', ANA, 1)]);
    advance(100);
    await queue.flush();
    expect(order).toEqual(['i1', 'i2']);
  });

  it('a pending event is not lost when the state brings only other changes', async () => {
    const { clock, advance } = fakeClock();
    const queue = new TapQueue({ write: async () => ['mine'], clock, windowMs: 10 });
    queue.tap([row('i1', ANA, 1)]);
    advance(10);
    await queue.flush();
    queue.prune(new Set(['someone-else']));
    expect(queue.rows()).toEqual([row('i1', ANA, 1)]);
    queue.prune(new Set(['someone-else', 'mine']));
    expect(queue.rows()).toEqual([]);
  });

  it('a batch written as several events stays until the state holds all of them', async () => {
    const { clock, advance } = fakeClock();
    const queue = new TapQueue({ write: async () => ['e1', 'e2'], clock, windowMs: 10 });
    queue.tap([row('i1', ANA, 1)]);
    advance(10);
    await queue.flush();
    queue.prune(new Set(['e1']));
    expect(queue.rows()).toEqual([row('i1', ANA, 1)]);
    queue.prune(new Set(['e1', 'e2']));
    expect(queue.rows()).toEqual([]);
  });

  it('a written batch leaves after the echo time, so a lost event cannot hide the state', async () => {
    const { clock, advance } = fakeClock();
    const queue = new TapQueue({ write: async () => ['mine'], clock, windowMs: 10, echoMs: 1000 });
    queue.tap([row('i1', ANA, 1)]);
    advance(10);
    await queue.flush();
    advance(999);
    queue.prune(new Set());
    expect(queue.rows()).toHaveLength(1);
    advance(5);
    queue.prune(new Set());
    expect(queue.rows()).toEqual([]);
  });

  it('a failed write removes its rows and reports', async () => {
    const { clock, advance } = fakeClock();
    const onError = vi.fn();
    const queue = new TapQueue({
      write: async () => {
        throw new Error('no');
      },
      onError,
      clock,
      windowMs: 10,
    });
    queue.tap([row('i1', ANA, 1)]);
    advance(10);
    await queue.flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(queue.rows()).toEqual([]);
  });

  it('a batch with no changed row leaves at once, and discard drops the unwritten taps', async () => {
    const { clock, advance } = fakeClock();
    const queue = new TapQueue({ write: async () => [], clock, windowMs: 10 });
    queue.tap([row('i1', ANA, 1)]);
    advance(10);
    await queue.flush();
    expect(queue.rows()).toEqual([]);
    queue.tap([row('i2', ANA, 1)]);
    queue.discard();
    expect(queue.rows()).toEqual([]);
    expect(queue.busy()).toBe(false);
  });

  it('flush writes at once without waiting for the pause', async () => {
    const { clock } = fakeClock();
    const write = vi.fn(async () => ['e']);
    const queue = new TapQueue({ write, clock, windowMs: 10_000 });
    queue.tap([row('i1', ANA, 1)]);
    await queue.flush();
    expect(write).toHaveBeenCalledTimes(1);
  });
});

describe('saveAssignments', () => {
  it('queues one items_assigned event with the current version and the rows', async () => {
    const g = await seedReceipt({});
    const who = { groupId: g.groupId, memberId: g.ana };
    const pizza = g.lineIds.Pizza as string;
    const salad = g.lineIds.Salad as string;
    const ids = await saveAssignments(who, g.expenseId, [
      row(pizza, g.ana, 1),
      row(salad, g.ana, 1),
    ]);
    expect(ids).toHaveLength(1);
    const events = await outboxEvents();
    const last = events[events.length - 1];
    expect(last).toMatchObject({
      type: 'expense.items_assigned',
      entity_id: g.expenseId,
      base_version: 1,
      author_member_id: g.ana,
    });
    expect((last?.payload as { assignments: unknown[] }).assignments).toHaveLength(2);
    // The next tap sees the pending one: the version moved.
    await saveAssignments(who, g.expenseId, [row(pizza, g.ben, 1)]);
    expect((await outboxEvents()).at(-1)?.base_version).toBe(2);
  });

  it('writes nothing for rows that change nothing', async () => {
    const g = await seedReceipt({});
    const who = { groupId: g.groupId, memberId: g.ana };
    const before = (await outboxEvents()).length;
    expect(
      await saveAssignments(who, g.expenseId, [row(g.lineIds.Pizza as string, g.ana, 0)]),
    ).toEqual([]);
    expect(await outboxEvents()).toHaveLength(before);
  });

  it('refuses taps for a deleted or unknown expense', async () => {
    const g = await seedReceipt({});
    const who = { groupId: g.groupId, memberId: g.ana };
    await deleteExpense(who, g.expenseId, 1);
    const before = (await outboxEvents()).length;
    await expect(
      saveAssignments(who, g.expenseId, [row(g.lineIds.Pizza as string, g.ana, 1)]),
    ).rejects.toMatchObject({ code: 'gone' });
    await expect(saveAssignments(who, 'unknown', [])).rejects.toBeInstanceOf(ReceiptAssignError);
    expect(await outboxEvents()).toHaveLength(before);
  });

  it('an assigned receipt that is complete counts, and the open list follows', async () => {
    const g = await seedReceipt({});
    const who = { groupId: g.groupId, memberId: g.ana };
    expect(openReceiptIds(await loadState(g.groupId))).toEqual([g.expenseId]);
    await saveAssignments(
      who,
      g.expenseId,
      Object.values(g.lineIds).map((id) => row(id, g.ana, 1)),
    );
    expect(openReceiptIds(await loadState(g.groupId))).toEqual([]);
  });
});
