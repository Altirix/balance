import { Notice } from './Notice';
import { t } from '../i18n';

interface SaveRowProps {
  /** "Fix the fields" after a save attempt, or null. */
  fixErrors: string | null;
  /** Why the last save failed, or null. */
  problem: string | null;
  busy: boolean;
  label: string;
}

/**
 * The end of the preset and bill editors: "fix the fields" after a save attempt, why a save
 * failed, and the save button, which says Saving… while it runs.
 */
export function SaveRow({ fixErrors, problem, busy, label }: SaveRowProps) {
  return (
    <>
      <Notice tone="error" role="alert">
        {fixErrors}
      </Notice>
      <Notice tone="error" role="alert">
        {problem}
      </Notice>

      <button type="submit" className="button button--block" disabled={busy}>
        {busy ? t.common.saving : label}
      </button>
    </>
  );
}
