import type { InputHTMLAttributes, ReactNode } from 'react';
import { SumInput } from './form/SumField';

interface FieldRowProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: ReactNode;
  /** A unit after the value, such as a currency code or "%". */
  unit?: string;
  /**
   * What is wrong (Shared parts, 16 Dec): only the input turns red, never the label. An empty
   * field shows it as its placeholder; a typed value's error is listed by FieldProblems under the
   * card, which this input points to.
   */
  error?: string | null;
  /** The short ask an empty field shows in place of `error` ("Enter a description"). */
  ask?: string;
  /** A money row: it takes a sum in this currency, and `onText` gets what was typed or its total. */
  sum?: { currency: string; onText: (value: string) => void };
}

/**
 * A card row typed in place (Details card): the label on the left, the input on the right and an
 * optional unit after it.
 */
export function FieldRow({ id, label, unit, error, ask, sum, ...input }: FieldRowProps) {
  const empty = !input.value;
  const asking = Boolean(error) && empty;
  const field = {
    id,
    className: 'details-card__input',
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${id}-error` : undefined,
    ...input,
    placeholder: asking ? (ask ?? error ?? undefined) : input.placeholder,
  };
  return (
    <li className={`split-line details-card__row${error ? ' details-card__row--error' : ''}`}>
      <label className="split-line__name" htmlFor={id}>
        {label}
      </label>
      <span className="details-card__field">
        {sum === undefined ? (
          <input {...field} />
        ) : (
          <SumInput
            {...field}
            currency={sum.currency}
            value={String(input.value ?? '')}
            onChange={sum.onText}
          />
        )}
        {unit && <span className="details-card__unit">{unit}</span>}
      </span>
      {asking ? (
        // The ask is short; screen readers still hear the whole error.
        <span id={`${id}-error`} className="sr-only">
          {error}
        </span>
      ) : null}
    </li>
  );
}

export interface FieldProblem {
  /** The FieldRow's id: the message gets `<id>-error`, which the input points to. */
  id: string;
  /** Left out when the message already names its field ("Description: use 80 characters…"). */
  label?: string;
  error: string;
}

/**
 * The problems a card lists under it: rows with an error, less typed rows left empty, which ask in
 * place. A row with no `value` (a date button) always lists its error.
 */
export function problemsOf(
  rows: readonly {
    id: string;
    label?: string;
    value?: string;
    error: string | null | undefined;
  }[],
): FieldProblem[] {
  return rows.flatMap(({ id, label, value, error }) =>
    error && value !== '' ? [{ id, label, error }] : [],
  );
}

/**
 * What is wrong with typed values, in one red centred line under their card (Shared parts, 16
 * Dec): "Tip: enter an amount like 12.50." Empty fields are left out; they show their ask in place.
 */
export function FieldProblems({ problems }: { problems: readonly FieldProblem[] }) {
  if (problems.length === 0) return null;
  return (
    <p role="alert" className="text-meta details-card__problems">
      {problems.map((p) => (
        <span key={p.id} id={`${p.id}-error`}>
          {p.label === undefined ? p.error : `${p.label}: ${p.error}`}
        </span>
      ))}
    </p>
  );
}
