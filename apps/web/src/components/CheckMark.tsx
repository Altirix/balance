import type { ReactNode } from 'react';
import { WarningIcon } from './icons';
import '../styles/check-mark.css';

/**
 * `ok`: the check passed; `bad`: it failed; `warn`: worth a look, but it does not stop anything;
 * `idle`: nothing to check yet (no printed total).
 */
export type CheckState = 'ok' | 'bad' | 'warn' | 'idle';

const GLYPHS: Record<Exclude<CheckState, 'warn'>, string> = { ok: '✓', bad: '✗', idle: '•' };

function Mark({ state }: { state: CheckState }) {
  return (
    <span className="check-mark" data-state={state} aria-hidden="true">
      {state === 'warn' ? <WarningIcon className="check-mark__icon" /> : GLYPHS[state]}
    </span>
  );
}

/**
 * The mark before a check's result or a warning: ✓ passed, ✗ failed, ⚠ a warning, • nothing to
 * check. It takes the colour of its line, which says the state in words for screen readers. With
 * `children` it lays out the whole line, so wrapped lines start under the text, not the mark.
 */
export function CheckMark({ state, children }: { state: CheckState; children?: ReactNode }) {
  if (children === undefined) return <Mark state={state} />;
  return (
    <span className="check-line">
      <Mark state={state} />
      <span>{children}</span>
    </span>
  );
}
