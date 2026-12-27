import { CheckIcon, CopyIcon } from './icons';
import { notSaved } from './useSubmit';
import { useTask } from './useTask';

/** `copied` once it worked, `failed` when the browser refused. */
export function useCopy() {
  const copying = useTask(notSaved);
  const state =
    copying.state.kind === 'done' ? 'copied' : copying.problem === null ? 'idle' : 'failed';
  const copy = (text: string) => copying.run(() => navigator.clipboard.writeText(text));
  return { state, copy };
}

interface CopyButtonProps {
  text: string;
  /** Accessible name, such as "Copy name". */
  label: string;
  copied: string;
  copyFailed: string;
}

/**
 * A bare copy icon beside a value that is typed in place, so no pill fits round it. It turns into
 * a check once the text is copied; key it by the text to take the check back when that changes.
 */
export function CopyButton({ text, label, copied, copyFailed }: CopyButtonProps) {
  const { state, copy } = useCopy();
  const Icon = state === 'copied' ? CheckIcon : CopyIcon;
  return (
    <>
      <button
        type="button"
        className="icon-button copy-button"
        aria-label={label}
        title={label}
        onClick={() => copy(text)}
      >
        <Icon className="icon" />
      </button>
      <span role="status" className={state === 'failed' ? 'field__error' : 'sr-only'}>
        {state === 'copied' ? copied : state === 'failed' ? copyFailed : null}
      </span>
    </>
  );
}
