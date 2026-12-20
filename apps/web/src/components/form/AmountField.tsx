import type { Ref } from 'react';
import { currencySymbol } from '../money';
import { t } from '../../i18n';
import { FieldBlock } from '../FieldBlock';
import '../../styles/money-hero.css';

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
  return (
    <FieldBlock id={id} label={props.label} hint={hint} error={error}>
      {(aria) => (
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
            {...aria}
            onChange={(e) => props.onChange(e.target.value)}
          />
          <span className="amount-field__edit" aria-hidden="true">
            {t.balances.settle.amountEdit}
          </span>
        </div>
      )}
    </FieldBlock>
  );
}
