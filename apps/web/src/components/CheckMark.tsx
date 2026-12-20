import '../styles/check-mark.css';

/** `ok`: the check passed; `bad`: it failed; `idle`: nothing to check yet (no printed total). */
export type CheckState = 'ok' | 'bad' | 'idle';

const GLYPHS: Record<CheckState, string> = { ok: '✓', bad: '✗', idle: '•' };

/**
 * The mark before a check's result: ✓ when it passes, ✗ when it fails, • when there is nothing
 * to check. It takes the colour of its line, which says the state in words for screen readers.
 * A warning with no passing state (Readers differ) keeps its own "!".
 */
export function CheckMark({ state }: { state: CheckState }) {
  return (
    <span className="check-mark" data-state={state} aria-hidden="true">
      {GLYPHS[state]}
    </span>
  );
}
