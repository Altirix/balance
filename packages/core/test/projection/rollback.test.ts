import { describe, expect, it } from 'vitest';
import { entitiesEditedAfterBatch, recordContent } from '../../src/index';
import { entityAtVersion, entityHistory } from '../support/entity-history';
import { validateStateInvariants } from '../support/state-invariants';
import {
  body,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  rollbackBody,
  uid,
} from './builders';
import { IDS } from './fixture';

describe('rollback of one entity (03 section 5a)', () => {
  it('rolls back an edit', () => {
    const { log, ana, ben } = flatGroup();
    const e = uid(KIND.entity, 1);
    const created = log.add(
      e,
      body(
        'expense.created',
        expensePayload(2000, ana, [
          [ana, 1000],
          [ben, 1000],
        ]),
      ),
    );
    log.add(
      e,
      body(
        'expense.updated',
        expensePayload(2500, ana, [
          [ana, 1250],
          [ben, 1250],
        ]),
      ),
    );
    log.add(e, rollbackBody('expense', created.id));
    const record = log.state.expenses[e];
    expect(record?.data.amount).toBe(2000);
    expect(record?.version).toBe(3);
    expect(recordContent(record!)).toEqual(recordContent(entityAtVersion(log.events, e, 1)!));
  });

  it('rolls back a delete: replays E up to the target, new version, deleted false', () => {
    const { log, ana, ben } = flatGroup();
    const e = uid(KIND.entity, 1);
    log.add(
      e,
      body(
        'expense.created',
        expensePayload(2000, ana, [
          [ana, 1000],
          [ben, 1000],
        ]),
      ),
    );
    const v2 = log.add(
      e,
      body(
        'expense.updated',
        expensePayload(2500, ana, [
          [ana, 1250],
          [ben, 1250],
        ]),
      ),
    );
    log.add(e, body('expense.deleted'));
    const rb = log.add(e, rollbackBody('expense', v2.id));
    expect(rb.entity_version).toBe(4);
    expect(log.state.expenses[e]).toMatchObject({
      version: 4,
      deleted: false,
      data: { amount: 2500 },
    });
  });

  it('rolls back a rollback, and keeps every version in the history', () => {
    const { log, ana, ben } = flatGroup();
    const e = uid(KIND.entity, 1);
    const v1 = log.add(
      e,
      body(
        'expense.created',
        expensePayload(2000, ana, [
          [ana, 1000],
          [ben, 1000],
        ]),
      ),
    );
    log.add(
      e,
      body(
        'expense.updated',
        expensePayload(2500, ana, [
          [ana, 1250],
          [ben, 1250],
        ]),
      ),
    );
    const rb1 = log.add(e, rollbackBody('expense', v1.id));
    log.add(e, body('expense.updated', expensePayload(10, ben, [[ana, 10]])));
    log.add(e, rollbackBody('expense', rb1.id));
    expect(log.state.expenses[e]?.data.amount).toBe(2000);
    const history = entityHistory(log.events, e);
    expect(history.map((r) => [r.record.version, r.eventType])).toEqual([
      [1, 'expense.created'],
      [2, 'expense.updated'],
      [3, 'entity.rolled_back'],
      [4, 'expense.updated'],
      [5, 'entity.rolled_back'],
    ]);
    expect(entityAtVersion(log.events, e, 9)).toBeUndefined();
  });

  it('restores an archived member', () => {
    const { log, ben } = flatGroup();
    const added = log.events.find((ev) => ev.entity_id === ben);
    log.add(ben, body('member.archived', { reason: 'manual' }));
    log.add(ben, rollbackBody('member', added?.id ?? ''));
    expect(log.state.members[ben]).toMatchObject({
      archived: false,
      archiveReason: null,
      version: 3,
    });
  });
});

describe('rollback of an import batch (03 section 5b, D30)', () => {
  it('deletes batch entities, archives batch members, also when edited after the batch', () => {
    const { log, ana } = flatGroup();
    const m1 = uid(KIND.member, 31);
    const m2 = uid(KIND.member, 32);
    const xs = [1, 2, 3].map((n) => uid(KIND.entity, 600 + n));
    const opts = { batchId: IDS.batch };
    log.add(m1, body('member.added', memberPayload('M1')), opts);
    log.add(m2, body('member.added', memberPayload('M2')), opts);
    for (const x of xs) {
      log.add(
        x,
        body(
          'expense.created',
          expensePayload(100, m1, [
            [m2, 50],
            [ana, 50],
          ]),
        ),
        opts,
      );
    }
    log.add(
      IDS.batch,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'd'.repeat(64),
        event_count: 5,
      }),
      opts,
    );
    const x7 = xs[1] ?? '';
    log.add(
      x7,
      body(
        'expense.updated',
        expensePayload(120, ana, [
          [m2, 60],
          [ana, 60],
        ]),
      ),
    );
    expect(entitiesEditedAfterBatch(log.state, IDS.batch)).toEqual([{ type: 'expense', id: x7 }]);

    log.add(IDS.batch, body('batch.rolled_back', { target_batch_id: IDS.batch }));
    const s = log.state;
    for (const x of xs) expect(s.expenses[x]?.deleted).toBe(true);
    expect(s.expenses[x7]).toMatchObject({ version: 3, data: { amount: 120 } });
    for (const m of [m1, m2]) {
      expect(s.members[m]).toMatchObject({
        archived: true,
        archiveReason: 'import_rollback',
        version: 2,
      });
    }
    expect(Object.keys(s.members)).toHaveLength(4);
    expect(validateStateInvariants(s)).toEqual([]);
  });
});
