import type { ReactNode } from 'react';
import '../styles/form-actions.css';

interface FormFooterProps {
  /** One muted line over the buttons: what the action does. */
  summary?: ReactNode;
  /** What to fix, or why the action failed: in place of the summary, in red. */
  problem?: ReactNode;
  /** An id for the line, when a button is described by it. */
  lineId?: string;
  /** One block button, or two in a `button-row--fill` with the main one last. */
  children: ReactNode;
}

/**
 * The buttons that end a screen, pinned to the bottom of the window while the screen scrolls
 * (Shared parts "Sticky form footer"). It is the last thing in its screen or form.
 */
export function FormFooter({ summary, problem, lineId, children }: FormFooterProps) {
  return (
    <div className="form-actions">
      {problem ? (
        <p id={lineId} role="alert" className="text-meta form-actions__problem">
          {problem}
        </p>
      ) : summary === undefined ? null : (
        <p id={lineId} className="text-meta form-actions__summary">
          {summary}
        </p>
      )}
      {children}
    </div>
  );
}
