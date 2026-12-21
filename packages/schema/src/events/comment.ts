import { z } from 'zod/mini';
import { MemberId, UuidV7 } from '../ids';
import { CommentText, Timestamp } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/**
 * Payload of `comment.added`: a member's comment on an expense. It names its writer and the time
 * itself, so a backup restore, whose events all come from one member, keeps both (I30).
 */
export const CommentAddedPayload = z.strictObject({
  expense_id: UuidV7,
  member_id: MemberId,
  written_at: Timestamp,
  text: CommentText,
});
export type CommentAddedPayload = z.infer<typeof CommentAddedPayload>;

const entity = z.literal('comment');

/** Event bodies for the comment entity. A comment never changes: it is added, then removed. */
export const commentEventBodies = [
  eventBody('comment.added', entity, CommentAddedPayload),
  eventBody('comment.removed', entity, EmptyPayload),
] as const;
