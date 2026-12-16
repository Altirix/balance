import type { ReactNode } from 'react';
import { classes, fieldAsk } from './field-ask';

interface FieldProps {
  id: string;
  label: string;
  hint?: string | null;
  error?: string | null;
  /** The control's text and what it asks when empty with an error, shown in place (field-ask). */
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
  const asking = fieldAsk(ask?.value ?? '', error, ask?.text);
  return (
    <div className={classes('field', asking.input && 'field--ask')}>
      <label className={classes('field__label', asking.label)} htmlFor={id}>
        {label}
      </label>
      {children({
        'aria-invalid': error ? true : undefined,
        'aria-describedby': described.length > 0 ? described.join(' ') : undefined,
        ...(asking.placeholder === null ? {} : { placeholder: asking.placeholder }),
      })}
      {hint ? (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className={asking.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
