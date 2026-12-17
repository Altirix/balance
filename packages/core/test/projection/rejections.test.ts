import { categoryById, type StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  applyPending,
  emptyState,
  ProjectionError,
  type ProjectionErrorCode,
  type ProjectionState,
} from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  KIND,
  LogBuilder,
  memberPayload,
  OTHER_GROUP_ID,
  rollbackBody,
  settlementPayload,
  uid,
  type Body,
  type EnvelopeOptions,
} from './builders';
import { attachmentPayload, IDS, presetPayload, recurringPayload, richGroup } from './fixture';

function expectCode(fn: () => unknown, code: ProjectionErrorCode): ProjectionError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectionError);
    expect((error as ProjectionError).code).toBe(code);
    return error as ProjectionError;
  }
  throw new Error(`expected ${code}`);
}

/** Stamps an event on the log state and expects `applyEvent` to reject it, state unchanged. */
function expectRejected(
  log: LogBuilder,
  entityId: string,
  b: Body,
  code: ProjectionErrorCode,
  options: EnvelopeOptions = {},
): ProjectionError {
  const before: ProjectionState = structuredClone(log.state);
  const stored = log.stamp(clientEvent(log.state, entityId, b, options));
  const error = expectCode(() => applyEvent(log.state, stored), code);
  expect(log.state).toEqual(before);
  return error;
}

describe('typed rejections', () => {
  it('rejects an event of another group', () => {
    const { log, ana } = richGroup();
    expectRejected(
      log,
      ana,
      body('member.updated', { name: 'A', payment_handles: [] }),
      'WRONG_GROUP',
      {
        groupId: OTHER_GROUP_ID,
      },
    );
  });

  it('rejects an event before group.created', () => {
    const log = new LogBuilder(emptyState());
    expectRejected(
      log,
      uid(KIND.member, 1),
      body('member.added', memberPayload('A')),
      'GROUP_NOT_CREATED',
    );
  });

  it('rejects a seq gap and ignores a duplicate seq', () => {
    const { log } = richGroup();
    const ev = log.stamp(clientEvent(log.state, IDS.expense, body('expense.deleted')));
    const gap = { ...ev, seq: ev.seq + 1 } as StoredEvent;
    expectCode(() => applyEvent(log.state, gap), 'SEQ_GAP');
    const dup = log.events[3] as StoredEvent;
    expect(applyEvent(log.state, dup)).toBe(log.state);
  });

  it('rejects an event for an unknown entity', () => {
    const { log } = richGroup();
    expectRejected(log, uid(KIND.entity, 777), body('expense.deleted'), 'UNKNOWN_ENTITY');
    expectRejected(
      log,
      uid(KIND.entity, 777),
      rollbackBody('expense', log.events[3]?.id ?? ''),
      'UNKNOWN_ENTITY',
    );
  });

  it('rejects a create with an ID in use, also across entity types', () => {
    const { log, ana, ben } = richGroup();
    expectRejected(
      log,
      ana,
      body('expense.created', expensePayload(10, ana, [[ben, 10]])),
      'ENTITY_EXISTS',
    );
  });

  it('rejects a custom category with the ID of a default category (I25)', () => {
    const { log } = richGroup();
    const food = categoryById('food').entityId;
    const err = expectRejected(
      log,
      food,
      body('category.created', { name: 'My food', icon: 'paw' }),
      'INVARIANT_VIOLATION',
    );
    expect(err.violations.map((v) => v.invariant)).toEqual(['I25']);
    expect(log.state.categories[food]).toBeUndefined();
  });

  it('rejects a wrong entity_version', () => {
    const { log } = richGroup();
    const ev = log.stamp(clientEvent(log.state, IDS.expense, body('expense.deleted')));
    expectCode(
      () => applyEvent(log.state, { ...ev, entity_version: 5 } as StoredEvent),
      'VERSION_MISMATCH',
    );
  });

  it('rejects updates to deleted settlements, presets, recurring bills', () => {
    const { log, ana, ben } = richGroup();
    log.add(IDS.settlement, body('settlement.deleted'));
    log.add(IDS.preset, body('preset.deleted'));
    log.add(IDS.recurring, body('recurring.deleted'));
    expectRejected(
      log,
      IDS.settlement,
      body('settlement.updated', settlementPayload(ana, ben, 5)),
      'ENTITY_DELETED',
    );
    expectRejected(
      log,
      IDS.preset,
      body('preset.updated', presetPayload(ana, ben)),
      'ENTITY_DELETED',
    );
    expectRejected(log, IDS.recurring, body('recurring.paused'), 'ENTITY_DELETED');
  });

  it('applies expense.updated on a deleted expense: fields change, deleted stays, conflict set', () => {
    const { log, ana, ben } = richGroup();
    log.add(IDS.expense, body('expense.deleted'));
    const ev = log.add(IDS.expense, body('expense.updated', expensePayload(70, ana, [[ben, 70]])));
    expect(ev.conflict).toBe(true);
    expect(log.state.expenses[IDS.expense]).toMatchObject({
      deleted: true,
      conflict: true,
      data: { amount: 70 },
    });
  });

  it('rejects unknown member and owner references', () => {
    const { log, ana } = richGroup();
    const ghost = uid(KIND.member, 99);
    expectRejected(
      log,
      uid(KIND.entity, 900),
      body('expense.created', expensePayload(10, ana, [[ghost, 10]])),
      'UNKNOWN_REFERENCE',
    );
    expectRejected(
      log,
      uid(KIND.entity, 901),
      body('attachment.added', attachmentPayload('settlement', IDS.expense)),
      'UNKNOWN_REFERENCE',
    );
  });

  it('checks the preset and split of every amount step of a recurring bill', () => {
    const { log, ana, ben } = richGroup();
    const base = recurringPayload(ben, ana, 6000);
    const step = { from: '2099-01-01', amount: 7000, payer_member_id: ana };
    const update = (steps: object[]) => body('recurring.updated', { ...base, steps });
    // A step on a preset names no split of its own, and the preset must exist.
    log.add(IDS.recurring, update([{ ...step, preset_id: IDS.preset, split: null }]));
    expect(log.state.recurring[IDS.recurring]?.data.steps?.[0]?.preset_id).toBe(IDS.preset);
    const ghost = uid(KIND.entity, 950);
    expectRejected(
      log,
      IDS.recurring,
      update([{ ...step, preset_id: ghost, split: null }]),
      'UNKNOWN_REFERENCE',
    );
    const percent = presetPayload(ana, ben).split;
    const short = {
      ...percent,
      inputs: {
        participants: [
          { ...percent.inputs.participants[0], basis_points: 3000 },
          percent.inputs.participants[1],
        ],
      },
    };
    const err = expectRejected(
      log,
      IDS.recurring,
      update([{ ...step, preset_id: null, split: short }]),
      'INVARIANT_VIOLATION',
    );
    expect(err.violations.map((v) => v.invariant)).toContain('I15');
  });

  it('rejects money and roster invariant failures with the invariant ID', () => {
    const { log, ana, ben } = richGroup();
    const err = expectRejected(
      log,
      uid(KIND.entity, 900),
      body(
        'expense.created',
        expensePayload(10, ana, [
          [ana, 5],
          [ben, 4],
        ]),
      ),
      'INVARIANT_VIOLATION',
    );
    expect(err.violations.map((v) => v.invariant)).toContain('I04');
    const overlap = [
      { join_date: '2026-01-01', leave_date: '2026-05-01' },
      { join_date: '2026-04-01', leave_date: null },
    ];
    const err2 = expectRejected(
      log,
      ben,
      body('member.period_changed', { periods: overlap }),
      'INVARIANT_VIOLATION',
    );
    expect(err2.violations.map((v) => v.invariant)).toEqual(['I10']);
  });

  it('rejects a base-currency settlement whose base amount is not its amount (I12)', () => {
    const { log, ana, ben } = richGroup();
    const payload = { ...settlementPayload(ana, ben, 500), base_amount: 400 };
    const err = expectRejected(
      log,
      uid(KIND.entity, 900),
      body('settlement.created', payload),
      'INVARIANT_VIOLATION',
    );
    expect(err.violations.map((v) => v.invariant)).toContain('I12');
  });

  it('rejects a settlement of 0 even when it skipped the schema (I08)', () => {
    const { log, ana, ben } = richGroup();
    const ev = log.stamp(
      clientEvent(
        log.state,
        uid(KIND.entity, 900),
        body('settlement.created', settlementPayload(ana, ben, 5)),
      ),
    );
    const zero = { ...ev, payload: { ...ev.payload, amount: 0, base_amount: 0 } } as StoredEvent;
    expectCode(() => applyEvent(log.state, zero), 'INVARIANT_VIOLATION');
  });

  it('rejects a rate confirmation whose lines are not the expense lines', () => {
    const { log, ana, ben } = richGroup();
    const id = uid(KIND.entity, 900);
    log.add(
      id,
      body('expense.created', {
        ...expensePayload(10000, ana, []),
        currency: 'USD',
        rate: '0.86',
        rate_source: 'provisional',
        base_amount: 8600,
        payers: [{ member_id: ana, amount: 10000, base_amount: 8600 }],
        split: {
          method: 'exact',
          inputs: {
            participants: [
              { member_id: ana, amount: 10000 },
              { member_id: ben, amount: 0 },
            ],
          },
        },
        shares: [
          { member_id: ana, amount: 10000, base_amount: 8600 },
          { member_id: ben, amount: 0, base_amount: 0 },
        ],
      }),
    );
    const line = (memberId: string, base: number) => ({ member_id: memberId, base_amount: base });
    const confirm = (payers: object[], shares: object[]) =>
      body('expense.rate_confirmed', { rate: '0.8571', base_amount: 8571, payers, shares });
    // Each confirmation would give valid base values; only the line check refuses it.
    const extraPayer = confirm([line(ana, 8571), line(ben, 0)], [line(ana, 8571), line(ben, 0)]);
    expectRejected(log, id, extraPayer, 'INVARIANT_VIOLATION');
    const missingShare = confirm([line(ana, 8571)], [line(ana, 8571)]);
    expectRejected(log, id, missingShare, 'INVARIANT_VIOLATION');
    log.add(id, confirm([line(ana, 8571)], [line(ana, 8571), line(ben, 0)]));
    expect(log.state.expenses[id]?.data).toMatchObject({ rate: '0.8571', base_amount: 8571 });
  });

  it('rejects rollback targets of another entity, unknown, or indirect', () => {
    const { log } = richGroup();
    const settlementCreate = log.events.find((e) => e.entity_id === IDS.settlement)?.id ?? '';
    expectRejected(
      log,
      IDS.expense,
      rollbackBody('expense', settlementCreate),
      'ROLLBACK_TARGET_INVALID',
    );
    expectRejected(
      log,
      IDS.expense,
      rollbackBody('expense', uid(KIND.event, 999_999)),
      'ROLLBACK_TARGET_INVALID',
    );
    const m = uid(KIND.member, 50);
    log.add(m, body('member.added', memberPayload('Imp')), { batchId: IDS.batch });
    log.add(
      IDS.batch,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'c'.repeat(64),
        event_count: 1,
      }),
    );
    const rb = log.add(IDS.batch, body('batch.rolled_back', { target_batch_id: IDS.batch }));
    expectRejected(log, m, rollbackBody('member', rb.id), 'ROLLBACK_TARGET_INVALID');
  });

  it('rejects a wrong event_count and events added to a committed batch', () => {
    const { log } = richGroup();
    const m = uid(KIND.member, 50);
    log.add(m, body('member.added', memberPayload('Imp')), { batchId: IDS.batch });
    expectRejected(
      log,
      IDS.batch,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'c'.repeat(64),
        event_count: 2,
      }),
      'BATCH_INVALID',
    );
    log.add(
      IDS.batch,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'c'.repeat(64),
        event_count: 1,
      }),
    );
    expectRejected(
      log,
      uid(KIND.member, 51),
      body('member.added', memberPayload('Late')),
      'BATCH_INVALID',
      { batchId: IDS.batch },
    );
  });

  it('ignores a batch without import.committed', () => {
    const { log } = richGroup();
    const before = log.state;
    log.add(uid(KIND.member, 50), body('member.added', memberPayload('Imp')), {
      batchId: IDS.batch,
    });
    expect(log.state.members).toBe(before.members);
    expect(log.state.lastSeq).toBe(before.lastSeq + 1);
  });

  it('rejects confirmed events on an optimistic state', () => {
    const { log } = richGroup();
    const pending = clientEvent(log.state, IDS.expense, body('expense.deleted'));
    const view = applyPending(log.state, [pending]);
    const stored = log.stamp(clientEvent(log.state, IDS.settlement, body('settlement.deleted')));
    expectCode(() => applyEvent(view.state, stored), 'OPTIMISTIC_STATE');
  });
});
