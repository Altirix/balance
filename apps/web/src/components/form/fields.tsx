import { useId, type ComponentProps } from 'react';
import { Row } from '../Card';
import { currencySymbol } from '../money';
import { SumField } from './SumField';
import '../../styles/switch.css';
import '../../styles/money-field.css';
import '../../styles/money-hero.css';

interface MoneyFieldProps {
  id?: string;
  label: string;
  value: string;
  currency: string;
  onChange: (value: string) => void;
  /** For screen readers: shown on focus it would move the form under the finger that is tapping. */
  hint?: string;
  error?: string | null;
  /** Hide the visible label. The label stays for screen readers. */
  hideLabel?: boolean;
  onBlur?: () => void;
}

/**
 * The big centred amount of a form (docs/05 "Money input", board AddExpense): decimal keypad,
 * accepts "." and ",", cleans pasted symbols, takes a sum (SumField). Parsing happens in the
 * screen with core `parseAmountText`.
 */
export function MoneyField(props: MoneyFieldProps) {
  const auto = useId();
  const id = props.id ?? auto;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [props.hint ? hintId : null, props.error ? errorId : null].filter(Boolean).join(' ') ||
    undefined;
  return (
    <div className="field money-hero">
      <label className={props.hideLabel ? 'sr-only' : 'field__label'} htmlFor={id}>
        {props.label}
      </label>
      <SumField
        className="money-field"
        value={props.value}
        currency={props.currency}
        onChange={props.onChange}
        onBlur={props.onBlur}
      >
        {(input, ref) => (
          <>
            <span className="money-field__prefix" aria-hidden="true">
              {currencySymbol(props.currency)}
            </span>
            <input
              {...input}
              id={id}
              ref={ref}
              className="input money-field__input"
              placeholder="0.00"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              aria-invalid={props.error ? true : undefined}
              aria-describedby={describedBy}
            />
          </>
        )}
      </SumField>
      {props.hint ? (
        <p id={hintId} className="sr-only">
          {props.hint}
        </p>
      ) : null}
      {props.error ? (
        <p id={errorId} className="field__error">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

interface SwitchRowProps extends Pick<ComponentProps<typeof Row>, 'Icon'> {
  id: string;
  label: string;
  sub?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** A row with a switch on the right: in a card (Pro-rata), or led by its icon in a plain list. */
export function SwitchRow({ id, Icon, label, sub, checked, onChange }: SwitchRowProps) {
  return (
    <Row
      Icon={Icon}
      className="split-line--wrap"
      label={<label htmlFor={id}>{label}</label>}
      sub={sub}
    >
      <span className="switch switch--row">
        <input
          id={id}
          className="switch__input"
          type="checkbox"
          role="switch"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <label className="switch__label" htmlFor={id}>
          <span className="switch__track" aria-hidden="true" />
        </label>
      </span>
    </Row>
  );
}
