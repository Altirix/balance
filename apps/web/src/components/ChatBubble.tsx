import type { ReactNode } from 'react';
import '../styles/chat-bubble.css';

interface ChatBubbleProps {
  /** Mine sits on the right in the accent tint; anyone else's on the left in white. */
  mine: boolean;
  /** Beside the bubble, at its foot: the writer's avatar, or what I can do with my own. */
  beside?: ReactNode;
  /** The small line under the text: who and when. */
  meta: ReactNode;
  children: ReactNode;
}

/** One message of a conversation (board ExpenseDetailComments). Put them in a `<ul>`. */
export function ChatBubble({ mine, beside, meta, children }: ChatBubbleProps) {
  return (
    <li className="chat-bubble" data-mine={mine}>
      {beside}
      <div className="chat-bubble__box">
        <p className="chat-bubble__text">{children}</p>
        <p className="text-meta chat-bubble__meta">{meta}</p>
      </div>
    </li>
  );
}
