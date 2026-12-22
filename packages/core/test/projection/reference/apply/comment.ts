import { ProjectionError } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, CommentRecord, ProjectionState } from '../state';
import { current, requireEntity, requireMembers } from './common';

type CommentEvent = AppliedEventOf<'comment.added' | 'comment.removed'>;

/** I30: outside an import batch only the writer adds or removes a comment. */
function requireWriter(writerId: string, event: CommentEvent): void {
  if (event.batch_id !== null || event.author_member_id === writerId) return;
  const message = 'only its writer changes a comment';
  throw new ProjectionError('INVARIANT_VIOLATION', `I30 ${message}`, event.id, [
    { invariant: 'I30', message },
  ]);
}

/** Applies comment events. The expense, deleted or not, and the writer must exist. */
export function applyCommentEvent(state: ProjectionState, event: CommentEvent): ProjectionState {
  if (event.type === 'comment.added') {
    requireEntity(state, 'expense', event.payload.expense_id, event);
    requireMembers(state, [event.payload.member_id], event);
    requireWriter(event.payload.member_id, event);
    const record: CommentRecord = { ...createdMeta(event), data: event.payload, removed: false };
    return putRecord(state, 'comment', record, event.type);
  }
  const prev = current(state, 'comment', event);
  requireWriter(prev.data.member_id, event);
  return putRecord(state, 'comment', { ...prev, ...touchedMeta(event), removed: true }, event.type);
}
