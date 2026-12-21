import { useId, useRef } from 'react';
import type { CommentRecord } from '@balance/core';
import { CommentText, MAX_NOTE_LENGTH } from '@balance/schema';
import { SectionLabel } from '../../components/Card';
import { ChatBubble } from '../../components/ChatBubble';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { SendIcon, TrashIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { Notice } from '../../components/Notice';
import { useTask } from '../../components/useTask';
import { formatWhen } from '../../features/activity';
import {
  addComment,
  commentsOn,
  removeComment,
  useComments,
} from '../../features/expenses/comments';
import { memberName } from '../../features/expenses/data';
import type { GroupView } from '../../features/settlements/group-view';
import { t } from '../../i18n';
import '../../styles/comments.css';

const c = t.expenses.comments;

/** The comments on an expense as a conversation, and the line that adds one. */
export function Comments({ g, expenseId }: { g: GroupView; expenseId: string }) {
  const titleId = useId();
  const field = useRef<HTMLInputElement>(null);
  const { text: typed, deleting, type, ask } = useComments();
  const save = useTask(() => c.failed);
  const ready = CommentText.safeParse(typed.trim()).success;
  const comments = commentsOn(g.state, expenseId);
  const when = (comment: CommentRecord) => (
    <time dateTime={comment.data.written_at}>
      {formatWhen(comment.data.written_at, g.timeZone)}
    </time>
  );

  return (
    <section className="card-section" aria-labelledby={titleId}>
      <SectionLabel id={titleId}>{c.title}</SectionLabel>
      {comments.length === 0 ? null : (
        <ul className="plain-list">
          {comments.map((comment) => {
            const { member_id: writer, text } = comment.data;
            const name = memberName(g.state, writer);
            return writer === g.memberId ? (
              <ChatBubble
                key={comment.id}
                mine
                meta={when(comment)}
                beside={
                  <button
                    type="button"
                    className="icon-button comments__delete"
                    aria-label={c.delete(text)}
                    aria-haspopup="dialog"
                    onClick={() => ask(comment)}
                  >
                    <TrashIcon className="icon" />
                  </button>
                }
              >
                <span className="sr-only">{c.mine} </span>
                {text}
              </ChatBubble>
            ) : (
              <ChatBubble
                key={comment.id}
                mine={false}
                beside={<MemberAvatar name={name} index={g.tones.get(writer) ?? 0} size="row" />}
                meta={
                  <>
                    {name} · {when(comment)}
                  </>
                }
              >
                {text}
              </ChatBubble>
            );
          })}
        </ul>
      )}
      <form
        className="comments__add"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || save.busy) return;
          save.run(async () => {
            await addComment(g.who, expenseId, typed);
            type('');
          });
        }}
      >
        <input
          ref={field}
          className="typed-line comments__field"
          aria-label={c.add}
          placeholder={c.add}
          autoComplete="off"
          enterKeyHint="send"
          maxLength={MAX_NOTE_LENGTH}
          value={typed}
          onChange={(event) => type(event.target.value)}
        />
        <button
          type="submit"
          className="icon-button icon-button--framed"
          aria-label={c.send}
          disabled={!ready || save.busy}
        >
          <SendIcon className="icon" />
        </button>
        <Notice tone="error" role="alert">
          {save.problem}
        </Notice>
      </form>
      {deleting === null ? null : (
        <ConfirmSheet
          title={c.confirmTitle}
          closeLabel={c.confirmClose}
          name={deleting.data.text}
          yes={t.common.delete}
          yesIcon={<TrashIcon className="icon" />}
          failed={c.deleteFailed}
          // The bin goes with its comment, so focus goes to the field that stays.
          returnRef={field}
          portal
          onYes={async () => {
            await removeComment(g.who, deleting);
            ask(null);
          }}
          onClose={() => ask(null)}
        >
          <p>{c.confirmBody}</p>
        </ConfirmSheet>
      )}
    </section>
  );
}
