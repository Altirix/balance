import type { ReactNode } from 'react';

interface FieldProps {
  id: string;
  label: string;
  hint?: string | null;
  error?: string | null;
  /**
   * The control's text and the short ask it shows in red as its placeholder when it is empty with an
   * error ("Enter a name"); the error itself is then for screen readers only, as in FieldRow.
   */
  ask?: { value: string; text: string };
  /** The control, given its `aria-invalid` and `aria-describedby`, and the ask as its placeholder. */
  children: (aria: {
    'aria-invalid': true | undefined;
    'aria-describedby': string | undefined;
    placeholder?: string;
  }) => ReactNode;
}

/** A labelled control with an optional hint under it and its error under the hint. */
export function Field({ id, label, hint, error, ask, children }: FieldProps) {
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean);
  const asking = Boolean(error) && ask !== undefined && ask.value.trim() === '';
  return (
    <div className={asking ? 'field field--ask' : 'field'}>
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {children({
        'aria-invalid': error ? true : undefined,
        'aria-describedby': described.length > 0 ? described.join(' ') : undefined,
        ...(asking ? { placeholder: ask.text } : {}),
      })}
      {hint ? (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className={asking ? 'sr-only' : 'field__error'}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
