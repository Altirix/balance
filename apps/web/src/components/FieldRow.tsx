import type { InputHTMLAttributes, ReactNode } from 'react';

interface FieldRowProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: ReactNode;
  /** A unit after the value, such as a currency code or "%". */
  unit?: string;
  /**
   * What is wrong, inside the row (Shared parts, 16 Dec): only the input turns red; an empty field shows
   * it as its placeholder, in red; a typed value gets it on a line under the value.
   */
  error?: string | null;
}

/**
 * A card row typed in place (Details card): the label on the left, the input on the right, an
 * optional unit after it, and its error inside the row.
 */
export function FieldRow({ id, label, unit, error, ...input }: FieldRowProps) {
  const empty = !input.value;
  return (
    <li className={`split-line details-card__row${error ? ' details-card__row--error' : ''}`}>
      <label className="split-line__name" htmlFor={id}>
        {label}
      </label>
      <span className="details-card__field">
        <input
          id={id}
          className="details-card__input"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          {...input}
          placeholder={error && empty ? error : input.placeholder}
        />
        {unit && <span className="details-card__unit">{unit}</span>}
      </span>
      {error && (
        <span id={`${id}-error`} className={`details-card__error${empty ? ' sr-only' : ''}`}>
          {error}
        </span>
      )}
    </li>
  );
}

interface FieldProblem {
  /** The FieldRow's id: the message gets `<id>-error`, which the input points to. */
  id: string;
  label: string;
  error: string;
}

/**
 * What is wrong with typed values, in one red centred line under their card (Shared parts, 16
 * Dec): "Tip: enter an amount like 12.50." Empty fields are left out; they show their ask in place.
 */
export function FieldProblems({ problems }: { problems: readonly FieldProblem[] }) {
  if (problems.length === 0) return null;
  return (
    <p role="alert" className="details-card__problems">
      {problems.map((p) => (
        <span key={p.id} id={`${p.id}-error`}>
          {p.label}: {p.error}
        </span>
      ))}
    </p>
  );
}
