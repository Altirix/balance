import { MAX_IMPORT_BATCH_EVENTS, type StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  checkBatchCommit,
  computeBalances,
  entitiesEditedAfterBatch,
  project,
  ProjectionBuilder,
  stampEvent,
  summarize,
  type ProjectionState,
} from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  settlementPayload,
  uid,
  type EnvelopeOptions,
  type LogBuilder,
} from './builders';
import * as ref from './reference/index';

const BATCH = uid(KIND.batch, 77);
const IMPORTED = uid(KIND.member, 70);
const X1 = uid(KIND.entity, 701);
const X2 = uid(KIND.entity, 702);
const OTHER = uid(KIND.entity, 703);
const inBatch = { batchId: BATCH };

function commitBody(count: number) {
  return body('import.committed', {
    source: 'splitwise',
    file_sha256: 'c'.repeat(64),
    event_count: count,
  });
}

/** Code of the error that `run` throws, or null when it does not throw. */
function codeOf(run: () => unknown): string | null {
  try {
    run();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code !== 'string') throw error;
    return code;
  }
  return null;
}

/**
 * Stamps one event on the current log state and returns the code that both folds refuse it
 * with (null when it applies).
 */
function refusal(
  log: LogBuilder,
  entityId: string,
  b: ReturnType<typeof body>,
  o: EnvelopeOptions,
): string | null {
  const stored = log.stamp(clientEvent(log.state, entityId, b, o));
  const mine = codeOf(() => applyEvent(log.state, stored));
  expect(codeOf(() => ref.applyEvent(log.state, stored))).toBe(mine);
  return mine;
}

/** A batch of a member and two expenses, sent in three pushes with other events between. */
function multiPushBatch() {
  const { log, ana, ben } = flatGroup();
  // Push 1: the first part of the import.
  log.add(IMPORTED, body('member.added', memberPayload('Imported')), inBatch);
  log.add(
    X1,
    body(
      'expense.created',
      expensePayload(900, IMPORTED, [
        [IMPORTED, 450],
        [ana, 450],
      ]),
    ),
    inBatch,
  );
  // Another device writes between the pushes.
  log.add(
    OTHER,
    body(
      'expense.created',
      expensePayload(100, ana, [
        [ana, 50],
        [ben, 50],
      ]),
    ),
    { device: 'deviceBBBB', author: ben },
  );
  // Push 2: the rest of the batch.
  log.add(X2, body('settlement.created', settlementPayload(IMPORTED, ana, 300)), inBatch);
  const before = log.state;
  // Push 3: the commit, last.
  log.add(BATCH, commitBody(3), inBatch);
  return { log, ana, ben, before };
}

function visible(state: ProjectionState) {
  return {
    members: Object.keys(state.members).sort(),
    expenses: Object.keys(state.expenses).sort(),
    settlements: Object.keys(state.settlements).sort(),
    balances: [...computeBalances(state)].sort(),
    summary: summarize(state),
  };
}

describe('import batch over several pushes', () => {
  it('hides every part of a batch until import.committed, in every reader', () => {
    const { log, ana, ben, before } = multiPushBatch();
    const shown = visible(before);
    expect(shown.members).toEqual([ana, ben].sort());
    expect(shown.expenses).toEqual([OTHER]);
    expect(shown.settlements).toEqual([]);
    expect(shown.balances).toEqual(
      [
        [ana, 50],
        [ben, -50],
      ].sort(),
    );
    expect(shown.summary.count).toBe(1);
    expect(before.stagedBatches[BATCH]).toHaveLength(3);

    const after = visible(log.state);
    expect(after.members).toEqual([ana, ben, IMPORTED].sort());
    expect(after.expenses).toEqual([OTHER, X1].sort());
    expect(after.settlements).toEqual([X2]);
    expect(after.summary.count).toBe(2);
    expect(log.state.stagedBatches).toEqual({});
    expect(log.state.batches[BATCH]?.entities).toEqual([
      { type: 'member', id: IMPORTED },
      { type: 'expense', id: X1 },
      { type: 'settlement', id: X2 },
    ]);
  });

  it('folds the same state in the reference fold, at every point of the log', () => {
    const { log } = multiPushBatch();
    for (let n = 0; n <= log.events.length; n++) {
      const part = log.events.slice(0, n);
      expect(project(part)).toEqual(ref.project(part));
    }
  });

  it('refuses a commit whose event_count differs from the stored batch events', () => {
    const { log } = flatGroup();
    log.add(IMPORTED, body('member.added', memberPayload('Imported')), inBatch);
    expect(refusal(log, BATCH, commitBody(2), inBatch)).toBe('BATCH_INVALID');
    // A missing part can still arrive; then the right count commits.
    log.add(
      X2,
      body('settlement.created', settlementPayload(IMPORTED, uid(KIND.member, 1), 1)),
      inBatch,
    );
    expect(refusal(log, BATCH, commitBody(1), inBatch)).toBe('BATCH_INVALID');
  });

  it('refuses an event of a committed batch, and a second commit of the same batch ID', () => {
    const { log } = multiPushBatch();
    expect(
      refusal(log, uid(KIND.member, 71), body('member.added', memberPayload('Late')), inBatch),
    ).toBe('BATCH_INVALID');
    expect(refusal(log, BATCH, commitBody(1), {})).toBe('ENTITY_EXISTS');
  });

  it('refuses a batch event from another device or author, and a commit from another device', () => {
    const { log, ana } = flatGroup();
    log.add(IMPORTED, body('member.added', memberPayload('Imported')), inBatch);
    const expense = body(
      'expense.created',
      expensePayload(2, ana, [
        [ana, 1],
        [IMPORTED, 1],
      ]),
    );
    expect(refusal(log, X1, expense, { ...inBatch, device: 'deviceBBBB' })).toBe('BATCH_INVALID');
    expect(refusal(log, X1, expense, { ...inBatch, author: uid(KIND.member, 2) })).toBe(
      'BATCH_INVALID',
    );
    expect(refusal(log, BATCH, commitBody(1), { ...inBatch, device: 'deviceBBBB' })).toBe(
      'BATCH_INVALID',
    );
    log.add(BATCH, commitBody(1), inBatch);
    expect(log.state.batches[BATCH]?.data?.event_count).toBe(1);
  });

  it('refuses events in a batch that are not creates', () => {
    const { log, ana, ben } = flatGroup();
    log.add(
      OTHER,
      body(
        'expense.created',
        expensePayload(100, ana, [
          [ana, 50],
          [ben, 50],
        ]),
      ),
    );
    const update = body(
      'expense.updated',
      expensePayload(200, ana, [
        [ana, 100],
        [ben, 100],
      ]),
    );
    expect(refusal(log, OTHER, update, inBatch)).toBe('BATCH_INVALID');
    expect(refusal(log, OTHER, body('expense.deleted'), inBatch)).toBe('BATCH_INVALID');
  });

  it(`refuses batch event ${MAX_IMPORT_BATCH_EVENTS + 1} with BATCH_SIZE_LIMIT`, () => {
    const { log, ana } = flatGroup();
    const builder = new ProjectionBuilder(log.state);
    const add = (id: string, b: ReturnType<typeof body>, seq: number): StoredEvent => {
      const stored = stampEvent(builder.state, clientEvent(builder.state, id, b, inBatch), {
        seq,
        serverTs: '2026-01-02T00:00:00.000Z',
      });
      builder.apply(stored);
      return stored;
    };
    let seq = log.nextSeq;
    for (let i = 0; i < MAX_IMPORT_BATCH_EVENTS; i++) {
      add(
        uid(KIND.entity, 100_000 + i),
        body('settlement.created', settlementPayload(ana, uid(KIND.member, 2), 1)),
        seq++,
      );
    }
    expect(builder.state.stagedBatches[BATCH]).toHaveLength(MAX_IMPORT_BATCH_EVENTS);
    expect(() =>
      add(
        uid(KIND.entity, 99_999),
        body('settlement.created', settlementPayload(ana, uid(KIND.member, 2), 1)),
        seq,
      ),
    ).toThrow(/BATCH_SIZE_LIMIT/);
  });
});

describe('batch.rolled_back', () => {
  it('rolls back a batch that came in several pushes, and lists entities edited after it', () => {
    const { log, ana } = multiPushBatch();
    log.add(
      X1,
      body(
        'expense.updated',
        expensePayload(1000, IMPORTED, [
          [IMPORTED, 500],
          [ana, 500],
        ]),
      ),
    );
    expect(entitiesEditedAfterBatch(log.state, BATCH)).toEqual([{ type: 'expense', id: X1 }]);
    log.add(BATCH, body('batch.rolled_back', { target_batch_id: BATCH }));
    expect(log.state.expenses[X1]?.deleted).toBe(true);
    expect(log.state.settlements[X2]?.deleted).toBe(true);
    expect(log.state.members[IMPORTED]).toMatchObject({
      archived: true,
      archiveReason: 'import_rollback',
    });
    expect(log.state.expenses[OTHER]?.deleted).toBe(false);
    expect(log.state.batches[BATCH]?.rolledBack).toBe(true);
    expect(project(log.events)).toEqual(ref.project(log.events));
  });

  it('closes an open batch for good: its events never apply, and the ID cannot be used again', () => {
    const { log } = flatGroup();
    log.add(IMPORTED, body('member.added', memberPayload('Imported')), inBatch);
    const before = visible(log.state);
    log.add(BATCH, body('batch.rolled_back', { target_batch_id: BATCH }));
    expect(log.state.stagedBatches).toEqual({});
    expect(log.state.batches[BATCH]).toMatchObject({
      version: 1,
      data: null,
      committedSeq: null,
      entities: [],
      rolledBack: true,
    });
    expect(visible(log.state)).toEqual(before);
    expect(
      refusal(
        log,
        X1,
        body('settlement.created', settlementPayload(IMPORTED, uid(KIND.member, 1), 1)),
        inBatch,
      ),
    ).toBe('BATCH_INVALID');
    expect(refusal(log, BATCH, commitBody(1), inBatch)).toBe('ENTITY_EXISTS');
    // A second rollback is allowed and changes nothing but the version.
    log.add(BATCH, body('batch.rolled_back', { target_batch_id: BATCH }));
    expect(log.state.batches[BATCH]?.version).toBe(2);
    expect(project(log.events)).toEqual(ref.project(log.events));
  });

  it('lets any member on any device close an open batch of another member (M4 review, T3)', () => {
    const { log, ben } = flatGroup();
    log.add(IMPORTED, body('member.added', memberPayload('Imported')), inBatch);
    // Ben on another device closes the import of Ana: trust model, any member can roll back.
    expect(
      refusal(log, BATCH, body('batch.rolled_back', { target_batch_id: BATCH }), {
        device: 'deviceBBBB',
        author: ben,
      }),
    ).toBeNull();
    log.add(BATCH, body('batch.rolled_back', { target_batch_id: BATCH }), {
      device: 'deviceBBBB',
      author: ben,
    });
    expect(log.state.stagedBatches).toEqual({});
    expect(log.state.batches[BATCH]).toMatchObject({ data: null, rolledBack: true });
    expect(project(log.events)).toEqual(ref.project(log.events));
  });

  it('runs the cheap commit checks alone, before any staged event applies (M4 review, T1)', () => {
    const { log } = flatGroup();
    // A staged event that names a member nobody added: staging takes it, the commit fails on it.
    log.add(
      X2,
      body('settlement.created', settlementPayload(uid(KIND.member, 99), uid(KIND.member, 1), 1)),
      inBatch,
    );
    const commit = (count: number, o: EnvelopeOptions = inBatch) =>
      log.stamp(clientEvent(log.state, BATCH, commitBody(count), o)) as Parameters<
        typeof checkBatchCommit
      >[1];
    expect(codeOf(() => checkBatchCommit(log.state, commit(2)))).toBe('BATCH_INVALID');
    expect(
      codeOf(() => checkBatchCommit(log.state, commit(1, { ...inBatch, device: 'deviceBBBB' }))),
    ).toBe('BATCH_INVALID');
    // The checks pass; the work of the commit then fails on the staged event, with its ID.
    expect(codeOf(() => checkBatchCommit(log.state, commit(1)))).toBeNull();
    const full = commit(1) as unknown as StoredEvent;
    let failedOn: string | null = null;
    try {
      applyEvent(log.state, full);
    } catch (error) {
      failedOn = (error as { eventId?: string }).eventId ?? null;
    }
    expect(failedOn).not.toBeNull();
    expect(failedOn).not.toBe(full.id);
  });

  it('refuses a rollback of a batch that has no event at all', () => {
    const { log } = flatGroup();
    expect(refusal(log, BATCH, body('batch.rolled_back', { target_batch_id: BATCH }), {})).toBe(
      'UNKNOWN_ENTITY',
    );
  });
});
