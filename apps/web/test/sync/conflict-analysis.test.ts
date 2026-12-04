import { project } from '@balance/core';
import { newId, type ClientEvent, type StoredEvent } from '@balance/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { analyzeConflict, type ConflictAnalysis } from '../../src/sync/conflict-analysis';
import { anyEvent, expenseEvent, makeWorld, settlementEvent, type World } from './support';

const A = 'device-a';
const B = 'device-b';
const C = 'device-c';

let w: World;

beforeEach(() => {
  w = makeWorld();
});

/** Pushes events the way a device would; every event must be stored. */
function push(...events: ClientEvent[]): void {
  const results = w.server.pushDirect(events);
  for (const r of results) expect(r.status).toBe('inserted');
}

/** The analysis of the last stored event for each device. */
function analyzeLast(): Record<string, ConflictAnalysis | null> {
  const log = w.server.log;
  const event = log.at(-1) as StoredEvent;
  const state = project(log, w.groupId);
  const history = log.filter((e) => e.entity_id === event.entity_id);
  const out: Record<string, ConflictAnalysis | null> = {};
  for (const device of [A, B, C]) out[device] = analyzeConflict(state, history, event, device);
  return out;
}

function lostFields(a: ConflictAnalysis | null | undefined): string[] {
  return (a?.lost ?? []).map((l) => l.field).sort();
}

function dinner(device: string, author: string, base: number, amount: number, title = 'Dinner') {
  return expenseEvent(w, {
    type: 'expense.updated',
    id: w.dinner,
    author,
    device,
    base,
    payer: w.ana,
    other: w.ben,
    amount,
    title,
  });
}

function simple(
  type: string,
  entityType: string,
  entityId: string,
  device: string,
  author: string,
  base: number,
  payload: object = {},
): ClientEvent {
  return anyEvent(w, { type, entityType, entityId, author, device, base, payload });
}

describe('conflict analysis: expense (D07, whole-entity last writer wins)', () => {
  it('same field: the earlier device lost, the later device won, a third device gets no notice', () => {
    push(dinner(A, w.ana, 1, 6400), dinner(B, w.ben, 1, 6200));
    expect(w.server.log.at(-1)).toMatchObject({ conflict: true, entity_version: 3 });
    const r = analyzeLast();
    expect(r[A]?.role).toBe('lost');
    expect(r[B]?.role).toBe('won');
    expect(r[C]).toBeNull();
    // Both versions of each lost field: now (6200) and the other version (6400).
    const amount = r[A]?.lost.find((l) => l.field === 'amount');
    expect(amount).toEqual({ field: 'amount', before: 6200, after: 6400 });
    expect(r[A]?.restoreTarget?.id).toBe(w.server.log.at(-2)?.id);
    expect(r[A]?.loserMemberId).toBe(w.ana);
    expect(r[A]?.winnerMemberId).toBe(w.ben);
  });

  it('different fields: the whole entity wins, and only the field the loser changed is lost', () => {
    // A changes the title only; B changes the amount only. B's event carries the old title.
    push(dinner(A, w.ana, 1, 6000, 'Supper'), dinner(B, w.ben, 1, 7000, 'Dinner'));
    const r = analyzeLast();
    expect(lostFields(r[A])).toEqual(['title']);
    expect(r[A]?.lost[0]).toEqual({ field: 'title', before: 'Dinner', after: 'Supper' });
    expect(lostFields(r[B])).toEqual(['title']);
  });

  it('identical content on both devices: no notice anywhere', () => {
    push(dinner(A, w.ana, 1, 6400), dinner(B, w.ben, 1, 6400));
    expect(w.server.log.at(-1)?.conflict).toBe(true);
    expect(analyzeLast()).toEqual({ [A]: null, [B]: null, [C]: null });
  });

  it('delete then edit: the edit is stored on the deleted expense; only its author is told', () => {
    push(simple('expense.deleted', 'expense', w.dinner, A, w.ana, 1), dinner(B, w.ben, 1, 6200));
    const r = analyzeLast();
    expect(r[B]?.role).toBe('hidden');
    expect(r[B]?.restoreTarget).toBeNull();
    expect(r[A]).toBeNull();
    expect(r[C]).toBeNull();
    expect(project(w.server.log, w.groupId).expenses[w.dinner]).toMatchObject({ deleted: true });
  });

  it('edit then delete: the editor lost (the delete hides its change) and can restore it', () => {
    push(dinner(A, w.ana, 1, 6400), simple('expense.deleted', 'expense', w.dinner, B, w.ben, 1));
    const r = analyzeLast();
    expect(r[A]?.role).toBe('lost');
    expect(r[A]?.lost).toEqual([{ field: 'deleted', before: true, after: false }]);
    expect(r[A]?.restoreTarget?.id).toBe(w.server.log.at(-2)?.id);
    expect(r[B]?.role).toBe('won');
  });

  it('delete and delete: no notice', () => {
    push(
      simple('expense.deleted', 'expense', w.dinner, A, w.ana, 1),
      simple('expense.deleted', 'expense', w.dinner, B, w.ben, 1),
    );
    expect(analyzeLast()).toEqual({ [A]: null, [B]: null, [C]: null });
  });

  it('rollback against an edit: the rollback that lost is reported to its device', () => {
    const v2 = dinner(A, w.ana, 1, 7000);
    push(v2);
    const created = w.server.log.find((e) => e.entity_id === w.dinner) as StoredEvent;
    push(
      simple('entity.rolled_back', 'expense', w.dinner, A, w.ana, 2, {
        target_event_id: created.id,
      }),
      dinner(B, w.ben, 2, 7000, 'Team dinner'),
    );
    const r = analyzeLast();
    expect(r[A]?.role).toBe('lost');
    expect(lostFields(r[A])).toEqual(['amount', 'payers', 'shares', 'split', 'base_amount'].sort());
    expect(r[B]?.role).toBe('won');
  });

  it("two own edits after another device's edit: one notice, not two", () => {
    push(dinner(B, w.ben, 1, 6200));
    // A was offline: its two edits are based on version 1 and on its own version 2.
    push(dinner(A, w.ana, 1, 6400), dinner(A, w.ana, 2, 6600));
    const log = w.server.log;
    expect(log.slice(-2).map((e) => e.conflict)).toEqual([true, true]);
    const state = project(log, w.groupId);
    const history = log.filter((e) => e.entity_id === w.dinner);
    const first = analyzeConflict(state, history, log.at(-2) as StoredEvent, B);
    const second = analyzeConflict(state, history, log.at(-1) as StoredEvent, B);
    expect(first?.role).toBe('lost');
    expect(second).toBeNull();
    expect(analyzeConflict(state, history, log.at(-1) as StoredEvent, A)).toBeNull();
  });

  it('a rate confirmation that lost to an edit makes no notice (D13)', () => {
    const fx = newId();
    const created = expenseEvent(w, {
      type: 'expense.created',
      id: fx,
      author: w.ana,
      device: A,
      base: 0,
      payer: w.ana,
      other: w.ben,
      amount: 1000,
      title: 'Taxi',
    });
    const provisional = {
      ...created,
      payload: { ...created.payload, rate_source: 'provisional' },
    } as ClientEvent;
    push(provisional);
    const confirm = simple('expense.rate_confirmed', 'expense', fx, A, w.ana, 1, {
      rate: '1',
      base_amount: 1000,
      payers: [{ member_id: w.ana, base_amount: 1000 }],
      shares: [
        { member_id: w.ana, base_amount: 500 },
        { member_id: w.ben, base_amount: 500 },
      ],
    });
    const edit = {
      ...provisional,
      id: newId(),
      type: 'expense.updated',
      device_id: B,
      author_member_id: w.ben,
      base_version: 1,
      payload: { ...provisional.payload, title: 'Cab' },
    } as ClientEvent;
    push(confirm, edit);
    expect(w.server.log.at(-1)?.conflict).toBe(true);
    expect(analyzeLast()).toEqual({ [A]: null, [B]: null, [C]: null });
    // The edit kept the provisional rate: the rate hook confirms it again.
    expect(project(w.server.log, w.groupId).expenses[fx]?.data.rate_source).toBe('provisional');
  });
});

describe('conflict analysis: other entity types', () => {
  it('settlement edit against edit', () => {
    const id = newId();
    const s = (device: string, author: string, base: number, amount: number) =>
      settlementEvent(w, {
        type: base === 0 ? 'settlement.created' : 'settlement.updated',
        id,
        author,
        device,
        base,
        from: w.ben,
        to: w.ana,
        amount,
      });
    push(s(A, w.ana, 0, 1000));
    push(s(A, w.ana, 1, 1500), s(B, w.ben, 1, 2000));
    const r = analyzeLast();
    expect(r[A]?.role).toBe('lost');
    expect(lostFields(r[A])).toEqual(['amount', 'base_amount']);
  });

  it('settlement delete then edit: the edit is refused, not a conflict', () => {
    const id = newId();
    push(
      settlementEvent(w, {
        type: 'settlement.created',
        id,
        author: w.ana,
        device: A,
        base: 0,
        from: w.ben,
        to: w.ana,
        amount: 1000,
      }),
    );
    push(simple('settlement.deleted', 'settlement', id, A, w.ana, 1));
    const [result] = w.server.pushDirect([
      settlementEvent(w, {
        type: 'settlement.updated',
        id,
        author: w.ben,
        device: B,
        base: 1,
        from: w.ben,
        to: w.ana,
        amount: 2000,
      }),
    ]);
    expect(result).toMatchObject({ status: 'invalid', code: 'ENTITY_DELETED' });
  });

  it('member name against name, and archive against an edit', () => {
    const name = (device: string, author: string, base: number, n: string) =>
      simple('member.updated', 'member', w.chloe, device, author, base, {
        name: n,
        payment_handles: [],
      });
    push(name(A, w.ana, 1, 'Chloé'), name(B, w.ben, 1, 'Chloe B'));
    expect(lostFields(analyzeLast()[A])).toEqual(['name']);
    push(
      name(A, w.ana, 3, 'Chlo'),
      simple('member.archived', 'member', w.chloe, B, w.ben, 3, { reason: 'manual' }),
    );
    const r = analyzeLast();
    // The archive keeps the new name but hides the member.
    expect(lostFields(r[A])).toEqual(['archived']);
  });

  it('preset delete then update: the update is refused', () => {
    const id = newId();
    const payload = {
      name: 'Rent',
      split: {
        method: 'weight',
        inputs: {
          participants: [
            { member_id: w.ana, thousandths: 1000 },
            { member_id: w.ben, thousandths: 1000 },
          ],
        },
      },
    };
    push(simple('preset.created', 'preset', id, A, w.ana, 0, payload));
    push(simple('preset.deleted', 'preset', id, A, w.ana, 1));
    const [result] = w.server.pushDirect([
      simple('preset.updated', 'preset', id, B, w.ben, 1, { ...payload, name: 'Flat rent' }),
    ]);
    expect(result).toMatchObject({ status: 'invalid', code: 'ENTITY_DELETED' });
  });

  describe('recurring bill', () => {
    const bill = newId();
    const billPayload = () => ({
      title: 'Internet',
      amount: 3000,
      currency: 'GBP',
      payer_member_id: w.ana,
      preset_id: null,
      split: {
        method: 'equal',
        inputs: { participants: [{ member_id: w.ana }, { member_id: w.ben }] },
      },
      category_id: newId(),
      frequency: 'monthly',
      anchor_date: '2026-01-15',
      day_of_month: 15,
      end_date: null,
      pro_rata: false,
    });

    beforeEach(() => {
      push(simple('recurring.created', 'recurring', bill, A, w.ana, 0, billPayload()));
    });

    it('pause and pause: no notice', () => {
      push(
        simple('recurring.paused', 'recurring', bill, A, w.ana, 1),
        simple('recurring.paused', 'recurring', bill, B, w.ben, 1),
      );
      expect(analyzeLast()).toEqual({ [A]: null, [B]: null, [C]: null });
    });

    it('resume and resume from other dates: the earlier resume lost its date', () => {
      push(simple('recurring.paused', 'recurring', bill, A, w.ana, 1));
      push(
        simple('recurring.resumed', 'recurring', bill, A, w.ana, 2, { resume_from: '2026-03-01' }),
        simple('recurring.resumed', 'recurring', bill, B, w.ben, 2, { resume_from: '2026-04-01' }),
      );
      const r = analyzeLast();
      expect(lostFields(r[A])).toEqual(['resumeFrom']);
      expect(r[B]?.role).toBe('won');
    });

    it('pause against an edit: the pause stays, nothing is lost', () => {
      push(
        simple('recurring.paused', 'recurring', bill, A, w.ana, 1),
        simple('recurring.updated', 'recurring', bill, B, w.ben, 1, {
          ...billPayload(),
          title: 'Fibre',
        }),
      );
      expect(analyzeLast()).toEqual({ [A]: null, [B]: null, [C]: null });
    });
  });

  it('category rename against archive', () => {
    const id = newId();
    push(simple('category.created', 'category', id, A, w.ana, 0, { name: 'Food', icon: 'F' }));
    push(
      simple('category.updated', 'category', id, A, w.ana, 1, { name: 'Groceries', icon: 'F' }),
      simple('category.archived', 'category', id, B, w.ben, 1),
    );
    expect(lostFields(analyzeLast()[A])).toEqual(['archived']);
  });

  it('group settings: a rename lost to a time zone change that carried the old name', () => {
    push(
      simple('group.updated', 'group', w.groupId, A, w.ana, 1, {
        name: 'Flat 13',
        time_zone: 'Europe/London',
      }),
      simple('group.updated', 'group', w.groupId, B, w.ben, 1, {
        name: 'Flat 12',
        time_zone: 'Europe/Paris',
      }),
    );
    const r = analyzeLast();
    expect(lostFields(r[A])).toEqual(['name']);
    expect(lostFields(r[B])).toEqual(['name']);
  });

  it('attachment removed twice: no notice', () => {
    const id = newId();
    push(
      simple('attachment.added', 'attachment', id, A, w.ana, 0, {
        owner_type: 'expense',
        owner_id: w.dinner,
        mime: 'image/webp',
        bytes: 1000,
        width: 800,
        height: 600,
        sha256: 'a'.repeat(64),
      }),
    );
    push(
      simple('attachment.removed', 'attachment', id, A, w.ana, 1),
      simple('attachment.removed', 'attachment', id, B, w.ben, 1),
    );
    expect(analyzeLast()).toEqual({ [A]: null, [B]: null, [C]: null });
  });
});
