import type { ReactNode } from 'react';
import { Notice } from './Notice';

interface FieldBlockProps {
  id: string;
  label: string;
  hint?: string | null;
  error?: string | null;
  /**
   * The control's text and the short ask it shows in red as its placeholder when it is empty with an
   * error ("Enter a name"); the error itself is then for screen readers only, as in FieldRow.
   */
  ask?: { value: string; text: string };
  /** A muted label of normal weight, a little further from its control (Settle up From / To). */
  quiet?: boolean;
  /** A warning under the field that the control points to, such as a name that looks like another. */
  notice?: { id: string; text: ReactNode } | null;
  /** The control, given its `aria-invalid` and `aria-describedby`, and the ask as its placeholder. */
  children: (aria: {
    'aria-invalid': true | undefined;
    'aria-describedby': string | undefined;
    placeholder?: string;
  }) => ReactNode;
}

/** A labelled control with an optional hint under it, its error under the hint, then a warning. */
export function FieldBlock(props: FieldBlockProps) {
  const { id, label, hint, error, ask, notice, quiet, children } = props;
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null, notice?.id];
  const describedBy = described.filter(Boolean).join(' ');
  const asking = Boolean(error) && ask !== undefined && ask.value.trim() === '';
  return (
    <>
      <div
        className={['field', asking ? 'field--ask' : '', quiet === true ? 'field--quiet' : '']
          .filter(Boolean)
          .join(' ')}
      >
        <label className="field__label" htmlFor={id}>
          {label}
        </label>
        {children({
          'aria-invalid': error ? true : undefined,
          'aria-describedby': describedBy === '' ? undefined : describedBy,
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
      {notice ? (
        <Notice tone="warning" id={notice.id} role="status">
          {notice.text}
        </Notice>
      ) : null}
    </>
  );
}
