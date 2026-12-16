import { useId, type ReactNode } from 'react';
import { cleanAmountText } from '../../features/expenses/money-input';

interface MoneyFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Unit shown beside the number: a currency code or "%". Empty for none. */
  unit: string;
  hint?: string;
  /** Error text. When set, the field is marked invalid and the text is linked to the input. */
  error?: string | null;
  /** Id for the input, so a screen can move focus to it. */
  id?: string;
  /** Large number style for the main amount. */
  large?: boolean;
  /** Hide the visible label. The label stays for screen readers. */
  hideLabel?: boolean;
  disabled?: boolean;
  onBlur?: () => void;
}

/**
 * Money input (docs/05 "Money input"): decimal keypad, accepts "." and ",", cleans pasted
 * symbols, always shows the currency code. Parsing happens in the screen with core `parseMoney`.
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
    <div className="field">
      <label className={props.hideLabel ? 'sr-only' : 'field__label'} htmlFor={id}>
        {props.label}
      </label>
      <div className="money-field">
        <input
          id={id}
          className={`input money-field__input${props.large ? ' money-field__input--large' : ''}`}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          value={props.value}
          disabled={props.disabled}
          onChange={(e) => props.onChange(cleanAmountText(e.target.value))}
          onBlur={props.onBlur}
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
        <p id={hintId} className="field__hint">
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

interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
  disabled?: boolean;
}

/** On and off switch. A native checkbox with role="switch", so the keyboard works. */
export function Switch({ label, checked, onChange, hint, disabled }: SwitchProps) {
  const id = useId();
  return (
    <div className="switch">
      <input
        id={id}
        className="switch__input"
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      <label className="switch__label" htmlFor={id}>
        <span className="switch__track" aria-hidden="true" />
        <span>{label}</span>
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="field__hint switch__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Round letter for a member. Decorative: the name is always next to it. */
export function Avatar({ letter }: { letter: string }) {
  return (
    <span className="avatar" aria-hidden="true">
      {letter}
    </span>
  );
}

export function Notice({
  children,
  tone = 'info',
  role,
  id,
}: {
  children: ReactNode;
  tone?: 'info' | 'error';
  role?: 'alert' | 'status';
  id?: string;
}) {
  return (
    <p id={id} role={role} className={`notice${tone === 'error' ? ' notice--error' : ''}`}>
      {children}
    </p>
  );
}
