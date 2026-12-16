import type { InputHTMLAttributes, ReactNode } from 'react';

interface FieldRowProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: ReactNode;
  /** A unit after the value, such as a currency code or "%". */
  unit?: string;
  /**
   * What is wrong, inside the row (Shared parts, 16 Dec): the label turns red and the error sits on
   * its own line under the value, wrapping when long. An empty field shows its ask as the
   * placeholder instead, in red.
   */
  error?: string | null;
}

/**
 * A card row typed in place (Details card): the label on the left, the input on the right, an
 * optional unit after it, and its error inside the row.
 */
export function FieldRow({ id, label, unit, error, ...input }: FieldRowProps) {
  const invalid = error !== undefined && error !== null && error !== '';
  const empty = input.value === undefined || input.value === '';
  const errorId = `${id}-error`;
  return (
    <li
      className={
        invalid
          ? 'split-line details-card__row details-card__row--error'
          : 'split-line details-card__row'
      }
    >
      <label className="split-line__name" htmlFor={id}>
        {label}
      </label>
      <span className="details-card__field">
        <input
          id={id}
          className="details-card__input"
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? errorId : undefined}
          {...input}
          placeholder={invalid && empty ? error : input.placeholder}
        />
        {unit === undefined ? null : (
          <span className="details-card__unit" aria-hidden="true">
            {unit}
          </span>
        )}
      </span>
      {invalid ? (
        <span
          id={errorId}
          className={empty ? 'details-card__error sr-only' : 'details-card__error'}
        >
          {error}
        </span>
      ) : null}
    </li>
  );
}
