import type { ReactNode } from 'react';

interface HintedFieldProps {
  id: string;
  label: string;
  hint: string;
  error: string | null;
  /** The input, given its `aria-invalid` and `aria-describedby`. */
  children: (aria: { 'aria-invalid': true | undefined; 'aria-describedby': string }) => ReactNode;
}

/** A field with a hint below it, and its error under the hint. */
export function HintedField({ id, label, hint, error, children }: HintedFieldProps) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {children({
        'aria-invalid': error ? true : undefined,
        'aria-describedby': `${id}-hint${error ? ` ${id}-error` : ''}`,
      })}
      <p id={`${id}-hint`} className="field__hint">
        {hint}
      </p>
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
