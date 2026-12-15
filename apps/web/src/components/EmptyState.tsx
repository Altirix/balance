import type { ReactNode } from 'react';

interface EmptyStateProps {
  /** A line icon from components/icons, shown on a soft accent tile. */
  icon: ReactNode;
  title: string;
  /** One line under the title: what is missing or what is wrong. */
  text?: string;
  /** One action, drawn as a secondary button (sweep 03). */
  action?: ReactNode;
}

/**
 * A whole page with nothing to show (sweep 03, board ExpensesNoResults): tile, title, one
 * line and one action. Inside a card, use a muted `.empty-line` instead.
 */
export function EmptyState({ icon, title, text, action }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <span className="empty-state__tile" aria-hidden="true">
        {icon}
      </span>
      {/* Screen readers hear the line that says why the page is empty. */}
      <p className="empty-state__title" role={text === undefined ? 'status' : undefined}>
        {title}
      </p>
      {text === undefined ? null : (
        <p className="empty-state__text" role="status">
          {text}
        </p>
      )}
      {action}
    </div>
  );
}
