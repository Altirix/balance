import { useId, type ComponentProps } from 'react';
import { Row } from '../Card';
import { cleanAmountText } from '../money';
import '../../styles/switch.css';
import '../../styles/money-field.css';
import '../../styles/money-hero.css';

interface MoneyFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Unit shown beside the number: a currency code or "%". Empty for none. */
  unit: string;
  hint?: string;
  error?: string | null;
  id?: string;
  large?: boolean;
  /** The big centred amount of New expense (board AddExpense): label as an eyebrow, no box. */
  hero?: boolean;
  prefix?: string;
  placeholder?: string;
  /** Hide the visible label. The label stays for screen readers. */
  hideLabel?: boolean;
  disabled?: boolean;
  onFocus?: (input: HTMLInputElement) => void;
  onBlur?: () => void;
}

/**
 * Money input (docs/05 "Money input"): decimal keypad, accepts "." and ",", cleans pasted
 * symbols, always shows the currency code. Parsing happens in the screen with core `parseAmountText`.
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
    <div className={props.hero ? 'field money-hero' : 'field'}>
      <label className={props.hideLabel ? 'sr-only' : 'field__label'} htmlFor={id}>
        {props.label}
      </label>
      <div className="money-field">
        {props.prefix ? (
          <span className="money-field__prefix" aria-hidden="true">
            {props.prefix}
          </span>
        ) : null}
        <input
          id={id}
          className={`input money-field__input${props.large ? ' money-field__input--large' : ''}`}
          placeholder={props.placeholder}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          value={props.value}
          disabled={props.disabled}
          onChange={(e) => props.onChange(cleanAmountText(e.target.value))}
          onFocus={(e) => props.onFocus?.(e.currentTarget)}
          onBlur={() => props.onBlur?.()}
          aria-invalid={props.error ? true : undefined}
          aria-describedby={describedBy}
        />
        {props.unit ? (
          <span className="money-field__code" aria-hidden="true">
            {props.unit}
          </span>
        ) : null}
      </div>
      {props.hint ? (
        // The big amount (board AddExpense) keeps its hint for screen readers only: shown on focus
        // it would move the form when the field is left, under the finger that is tapping. Hidden
        // visually, it stays in the page, so `aria-describedby` always points at real text.
        <p id={hintId} className={props.hero === true ? 'sr-only' : 'field__hint'}>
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
    <Row Icon={Icon} label={<label htmlFor={id}>{label}</label>} sub={sub}>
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
