import type { ReactNode } from 'react';
import { t } from '../i18n';
import '../styles/form-actions.css';

interface SaveRowProps {
  /** What is about to be saved, such as the split. */
  summary: ReactNode;
  /** Fields to fix after a try, or why a save failed: in place of the summary, in red. */
  problem: string | null;
  busy: boolean;
  label: string;
  /** Save waits for something the form says at this id. */
  blockedBy?: string | undefined;
  disabled?: boolean;
}

/**
 * The end of a form that saves: the line of what is saved over the button, pinned to the bottom of
 * the screen (Shared parts "Sticky form footer"). The button says Saving… while it runs.
 */
export function SaveRow({ summary, problem, busy, label, blockedBy, disabled }: SaveRowProps) {
  return (
    <div className="form-actions">
      {problem === null ? (
        <p id="save-summary" className="text-meta form-actions__summary">
          {summary}
        </p>
      ) : (
        <p id="save-summary" role="alert" className="text-meta form-actions__problem">
          {problem}
        </p>
      )}
      <button
        type="submit"
        className="button button--block"
        disabled={busy || disabled === true || blockedBy !== undefined}
        aria-describedby={blockedBy ?? 'save-summary'}
      >
        {busy ? t.common.saving : label}
      </button>
    </div>
  );
}
