import { currencySymbol } from '../money';
import { t } from '../../i18n';
import { FieldBlock } from '../FieldBlock';
import { SumField } from './SumField';
import '../../styles/money-hero.css';

interface AmountFieldProps {
  id: string;
  label: string;
  value: string;
  currency: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
}

/** Money input of Pay and a payment: currency symbol before the value, "edit" after it. */
export function AmountField({ id, error, hint, ...props }: AmountFieldProps) {
  return (
    <FieldBlock id={id} label={props.label} hint={hint} error={error}>
      {(aria) => (
        <SumField
          className="amount-field"
          value={props.value}
          currency={props.currency}
          onChange={props.onChange}
        >
          {(input, ref) => (
            <>
              <span className="amount-field__symbol" aria-hidden="true">
                {currencySymbol(props.currency)}
              </span>
              <input
                {...input}
                id={id}
                ref={ref}
                className="input amount-field__input"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                {...aria}
              />
              <span className="amount-field__edit" aria-hidden="true">
                {t.balances.settle.amountEdit}
              </span>
            </>
          )}
        </SumField>
      )}
    </FieldBlock>
  );
}
