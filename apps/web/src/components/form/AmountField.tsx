import type { Ref } from 'react';
import { currencySymbol } from '../money';
import { t } from '../../i18n';

interface AmountFieldProps {
  id: string;
  label: string;
  value: string;
  currency: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
  inputRef?: Ref<HTMLInputElement>;
}

/** Money input of Pay and a payment: currency symbol before the value, "edit" after it. */
export function AmountField({ id, error, hint, ...props }: AmountFieldProps) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {props.label}
      </label>
      <div className="amount-field">
        <span className="amount-field__symbol" aria-hidden="true">
          {currencySymbol(props.currency)}
        </span>
        <input
          id={id}
          ref={props.inputRef}
          className="input amount-field__input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={props.value}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          onChange={(e) => props.onChange(e.target.value)}
        />
        <span className="amount-field__edit" aria-hidden="true">
          {t.balances.settle.amountEdit}
        </span>
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
