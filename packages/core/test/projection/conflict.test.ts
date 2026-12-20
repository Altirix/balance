import { describe, expect, it } from 'vitest';
import { applyEvents, emptyState, recordContent } from '../../src/index';
import { entityHistory } from '../support/entity-history';
import { body, expensePayload, flatGroup, KIND, rollbackBody, uid } from './builders';

describe('conflict: two devices edit the same expense offline (02 section 5d, D07)', () => {
  /** Ana and Ben both edit version 1 of one expense while offline: Ana pushes 64.00, then Ben 62.00. */
  function twoOfflineEdits() {
    const { log, ana, ben } = flatGroup();
    const e = uid(KIND.entity, 1);
    log.add(
      e,
      body(
        'expense.created',
        expensePayload(6000, ana, [
          [ana, 3000],
          [ben, 3000],
        ]),
      ),
    );
    // Both devices saw version 1.
    const a = log.add(
      e,
      body(
        'expense.updated',
        expensePayload(6400, ana, [
          [ana, 3200],
          [ben, 3200],
        ]),
      ),
      { baseVersion: 1, author: ana },
    );
    const b = log.add(
      e,
      body(
        'expense.updated',
        expensePayload(6200, ben, [
          [ana, 3100],
          [ben, 3100],
        ]),
      ),
      { baseVersion: 1, author: ben },
    );
    return { log, ana, a, b, e };
  }

  it('stores A as version 2 and B as version 3 with the conflict flag', () => {
    const { a, b } = twoOfflineEdits();

    expect([a.entity_version, a.conflict]).toEqual([2, false]);
    expect([b.entity_version, b.conflict]).toEqual([3, true]);
  });

  it('lets B win as last writer by seq and records a conflict notice', () => {
    const { log, b, e } = twoOfflineEdits();

    expect(log.state.expenses[e]).toMatchObject({
      version: 3,
      conflict: true,
      data: { amount: 6200 },
    });
    expect(log.state.conflicts).toEqual([
      { eventId: b.id, seq: b.seq, entityType: 'expense', entityId: e, version: 3 },
    ]);
  });

  it('keeps both versions reachable through the log', () => {
    const { log, e } = twoOfflineEdits();

    const amounts = entityHistory(log.events, e).map(
      (r) => (recordContent(r.record) as { data: { amount: number } }).data.amount,
    );

    expect(amounts).toEqual([6000, 6400, 6200]);
  });

  it('orders by seq, not by input order or client time', () => {
    const { log } = twoOfflineEdits();

    const replayed = applyEvents(emptyState(), [...log.events].reverse());

    expect(replayed).toEqual(log.state);
  });

  it('lets a member restore version 2 with a rollback to event seq 40', () => {
    const { log, ana, a, e } = twoOfflineEdits();

    log.add(e, rollbackBody('expense', a.id), { author: ana });

    expect(log.state.expenses[e]).toMatchObject({
      version: 4,
      conflict: false,
      data: { amount: 6400 },
    });
  });
});
