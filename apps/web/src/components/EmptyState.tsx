import type { ReactNode } from 'react';

interface EmptyStateProps {
  /** A line icon from components/icons, shown on a soft accent tile. */
  icon: ReactNode;
  title: string;
  /** One line under the title: what is missing or what is wrong. */
  text?: string;
  /** One action, drawn as a secondary button (sweep 03). */
  action?: ReactNode;
  /**
   * `done`: good news in place of a list (board SettleUpSettled, everyone settled): a round tint
   * tile, a larger title, and the whole state read out as one status.
   */
  look?: 'done';
}

/**
 * A whole page with nothing to show (sweep 03, board ExpensesNoResults): tile, title, one
 * line and one action. Inside a card, use a muted `.empty-line` instead.
 */
export function EmptyState({ icon, title, text, action, look }: EmptyStateProps) {
  const done = look === 'done';
  // One status for the state: the whole of good news, else the line that says why it is empty.
  const status = (here: boolean) => (!done && here ? 'status' : undefined);
  return (
    <div
      className={done ? 'empty-state empty-state--done' : 'empty-state'}
      role={done ? 'status' : undefined}
    >
      <span className="empty-state__tile" aria-hidden="true">
        {icon}
      </span>
      {/* Screen readers hear the line that says why the page is empty. */}
      <p className="empty-state__title" role={status(text === undefined)}>
        {title}
      </p>
      {text === undefined ? null : (
        <p className="empty-state__text" role={status(true)}>
          {text}
        </p>
      )}
      {action}
    </div>
  );
}
