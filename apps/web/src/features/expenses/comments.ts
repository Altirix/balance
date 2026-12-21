import type { CommentRecord, ProjectionState } from '@balance/core';
import { CommentText, MemberId, newId, UuidV7 } from '@balance/schema';
import { queueChange, type Who } from '../../group/queue';
import { useOwned, useView, ViewStore } from '../../state/store';

/** The comments on an expense, oldest first, without the deleted ones. */
export function commentsOn(state: ProjectionState, expenseId: string): CommentRecord[] {
  return Object.values(state.comments)
    .filter((c) => !c.removed && c.data.expense_id === expenseId)
    .sort((a, b) => Date.parse(a.data.written_at) - Date.parse(b.data.written_at));
}

/** How many comments each expense has; an expense without any is not in it. */
export function commentCounts(state: ProjectionState): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { removed, data } of Object.values(state.comments)) {
    if (!removed) counts.set(data.expense_id, (counts.get(data.expense_id) ?? 0) + 1);
  }
  return counts;
}

/** Adds a comment by this device's member. */
export const addComment = (who: Who, expenseId: string, text: string): Promise<void> =>
  queueChange(
    who,
    'comment',
    'added',
    { id: newId(), version: 0 },
    {
      expense_id: UuidV7.parse(expenseId),
      member_id: MemberId.parse(who.memberId),
      written_at: new Date().toISOString(),
      text: CommentText.parse(text.trim()),
    },
  );

/** Deletes a comment, for good. Only its writer can (I30). */
export const removeComment = (who: Who, comment: CommentRecord): Promise<void> =>
  queueChange(who, 'comment', 'removed', comment);

interface CommentsView {
  /** The comment being typed. */
  text: string;
  /** My comment that the delete sheet asks about. */
  deleting: CommentRecord | null;
}

/** The comments section of one visit to an expense: what is typed, and what is being deleted. */
class CommentsStore extends ViewStore<CommentsView> {
  constructor() {
    super({ text: '', deleting: null });
  }

  readonly type = (text: string) => this.show({ text });
  readonly ask = (deleting: CommentRecord | null) => this.show({ deleting });
}

export function useComments() {
  const store = useOwned(() => new CommentsStore());
  return { ...useView(store), type: store.type, ask: store.ask };
}
