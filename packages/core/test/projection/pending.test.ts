import { describe, expect, it } from 'vitest';
import { applyEvent, applyPending } from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  settlementPayload,
  uid,
} from './builders';
import { IDS, richGroup } from './fixture';

describe('optimistic layer of pending client events', () => {
  it('shows pending changes without touching the confirmed state', () => {
    const { log, ana, ben } = flatGroup();
    const confirmed = log.state;
    const e = uid(KIND.entity, 1);
    const p1 = clientEvent(
      confirmed,
      e,
      body(
        'expense.created',
        expensePayload(900, ana, [
          [ana, 450],
          [ben, 450],
        ]),
      ),
    );
    const view1 = applyPending(confirmed, [p1]);
    const p2 = clientEvent(view1.state, e, body('expense.deleted'));
    const view = applyPending(confirmed, [p1, p2]);
    expect(view.applied).toEqual([p1.id, p2.id]);
    expect(view.failed).toEqual([]);
    expect(view.state.expenses[e]).toMatchObject({ version: 2, lastSeq: null, deleted: true });
    expect(view.state.pendingEventIds).toEqual([p1.id, p2.id]);
    expect(view.state.lastSeq).toBe(confirmed.lastSeq);
    expect(confirmed.expenses[e]).toBeUndefined();
  });

  it('recomputes after the server confirms: same content, now with seq', () => {
    const { log, ana, ben } = flatGroup();
    const e = uid(KIND.entity, 1);
    const p1 = clientEvent(
      log.state,
      e,
      body(
        'expense.created',
        expensePayload(900, ana, [
          [ana, 450],
          [ben, 450],
        ]),
      ),
    );
    const before = applyPending(log.state, [p1]).state.expenses[e];
    // Server accepts p1. The client moves it from the outbox to the log.
    const stored = log.stamp(p1);
    log.state = applyEvent(log.state, stored);
    const after = applyPending(log.state, [p1], new Set([p1.id]));
    expect(after.applied).toEqual([]);
    expect(after.state).toBe(log.state);
    expect(after.state.expenses[e]).toEqual({ ...before, lastSeq: stored.seq });
  });

  it('marks a pending edit on a stale base version as a conflict', () => {
    const { log, ana, ben } = richGroup();
    const mine = clientEvent(
      log.state,
      IDS.expense,
      body(
        'expense.updated',
        expensePayload(800, ana, [
          [ana, 400],
          [ben, 400],
        ]),
      ),
    );
    log.add(
      IDS.expense,
      body(
        'expense.updated',
        expensePayload(700, ben, [
          [ana, 350],
          [ben, 350],
        ]),
      ),
    );
    const view = applyPending(log.state, [mine]);
    expect(view.state.expenses[IDS.expense]).toMatchObject({
      version: 3,
      conflict: true,
      data: { amount: 800 },
    });
    expect(view.state.conflicts.at(-1)).toMatchObject({ eventId: mine.id, seq: null });
  });

  it('reports pending events that no longer apply and keeps going', () => {
    const { log, ana, ben } = richGroup();
    const edit = clientEvent(
      log.state,
      IDS.settlement,
      body('settlement.updated', settlementPayload(ben, ana, 50)),
    );
    const other = clientEvent(log.state, IDS.preset, body('preset.deleted'));
    log.add(IDS.settlement, body('settlement.deleted'));
    const view = applyPending(log.state, [edit, other]);
    expect(view.failed.map((f) => [f.event.id, f.error.code])).toEqual([
      [edit.id, 'ENTITY_DELETED'],
    ]);
    expect(view.applied).toEqual([other.id]);
    expect(view.state.presets[IDS.preset]?.deleted).toBe(true);
  });

  it('stages a pending import until its pending commit', () => {
    const { log } = flatGroup();
    const m = uid(KIND.member, 70);
    const add = clientEvent(log.state, m, body('member.added', memberPayload('Imp')), {
      batchId: IDS.batch,
    });
    const commit = clientEvent(
      log.state,
      IDS.batch,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'e'.repeat(64),
        event_count: 1,
      }),
      { batchId: IDS.batch },
    );
    expect(applyPending(log.state, [add]).state.members[m]).toBeUndefined();
    expect(applyPending(log.state, [add, commit]).state.members[m]?.lastSeq).toBeNull();
  });
});
