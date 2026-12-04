import type { Ref } from 'react';
import { currencySymbol } from '../../features/settlements/money';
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

/** Money input: numeric keypad, currency symbol beside the value, message beside the field. */
export function AmountField({
  id,
  label,
  value,
  currency,
  onChange,
  error = null,
  hint,
  inputRef,
}: AmountFieldProps) {
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') ||
    undefined;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="amount-field">
        <span className="amount-field__symbol" aria-hidden="true">
          {currencySymbol(currency)}
        </span>
        <input
          id={id}
          ref={inputRef}
          className="input amount-field__input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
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
