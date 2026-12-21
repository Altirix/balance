import { describe, expect, it } from 'vitest';
import { applyEvent, ProjectionError, rollbackBlockReason } from '../../src/index';
import {
  body,
  clientEvent,
  KIND,
  uid,
  type Body,
  type EnvelopeOptions,
  type LogBuilder,
} from './builders';
import { commentPayload, IDS, richGroup } from './fixture';

/* Comments on an expense: only the writer adds or removes one (I30), and a removal is final. */

const COMMENT = uid(KIND.entity, 401);

/** The invariant or error code that refuses the event, or null when the fold takes it. */
function refusal(log: LogBuilder, b: Body, options: EnvelopeOptions = {}): string | null {
  const event = log.stamp(clientEvent(log.state, COMMENT, b, options));
  try {
    applyEvent(log.state, event);
    return null;
  } catch (error) {
    if (!(error instanceof ProjectionError)) throw error;
    return error.violations[0]?.invariant ?? error.code;
  }
}

describe('comments on an expense', () => {
  it('refuses a comment written in the name of another member', () => {
    const { log, ana, ben } = richGroup();

    const result = refusal(log, body('comment.added', commentPayload(IDS.expense, ben)), {
      author: ana,
    });

    expect(result).toBe('I30');
  });

  it("refuses to delete another member's comment", () => {
    const { log, ana, ben } = richGroup();
    log.add(COMMENT, body('comment.added', commentPayload(IDS.expense, ben)), { author: ben });

    expect(refusal(log, body('comment.removed'), { author: ana })).toBe('I30');
  });

  it('refuses a comment on an expense that is not in the group', () => {
    const { log, ana } = richGroup();
    const nowhere = commentPayload(uid(KIND.entity, 999), ana);

    expect(refusal(log, body('comment.added', nowhere), { author: ana })).toBe('UNKNOWN_REFERENCE');
  });

  it('takes a comment on an expense that someone deleted meanwhile', () => {
    const { log, ben } = richGroup();
    log.add(IDS.expense, body('expense.deleted'));

    const result = refusal(log, body('comment.added', commentPayload(IDS.expense, ben)), {
      author: ben,
    });

    expect(result).toBeNull();
  });

  it('keeps the writers of a restored backup, and its undo removes the comments', () => {
    const { log, ana, ben } = richGroup();
    const inBatch = { author: ana, batchId: IDS.batch };
    log.add(COMMENT, body('comment.added', commentPayload(IDS.expense, ben)), inBatch);
    log.add(
      IDS.batch,
      body('import.committed', { source: 'backup', file_sha256: 'd'.repeat(64), event_count: 1 }),
      inBatch,
    );
    const restored = log.state.comments[COMMENT];

    log.add(IDS.batch, body('batch.rolled_back', { target_batch_id: IDS.batch }));

    expect(restored).toMatchObject({ data: { member_id: ben }, removed: false });
    expect(log.state.comments[COMMENT]?.removed).toBe(true);
  });

  it('cannot bring back a deleted comment', () => {
    const { log, ben } = richGroup();
    const added = log.add(COMMENT, body('comment.added', commentPayload(IDS.expense, ben)), {
      author: ben,
    });
    log.add(COMMENT, body('comment.removed'), { author: ben });

    const reason = rollbackBlockReason(log.state, {
      id: added.id,
      entity_type: 'comment',
      entity_id: COMMENT,
    });

    expect(reason).not.toBeNull();
  });
});
