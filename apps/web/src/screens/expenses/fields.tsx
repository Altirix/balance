import { useId, useState, type ReactNode } from 'react';
import { Row } from '../../components/Card';
import { cleanAmountText } from '../../features/expenses/money-input';
import '../../styles/money-hero.css';

/**
 * Helper text that shows while its field has focus. Out of focus it stays in the page for screen
 * readers (hidden visually), so `aria-describedby` always points at real text.
 */
function useFocusHint() {
  const [focused, setFocused] = useState(false);
  return {
    focused,
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
  };
}

function HintText({
  id,
  visible,
  children,
}: {
  id: string;
  visible: boolean;
  children: ReactNode;
}) {
  return (
    <p id={id} className={visible ? 'field__hint' : 'sr-only'}>
      {children}
    </p>
  );
}

interface MoneyFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Unit shown beside the number: a currency code or "%". Empty for none. */
  unit: string;
  hint?: string;
  /** `focus`: the hint shows only while the field has focus (it stays readable by screen readers). */
  hintWhen?: 'always' | 'focus';
  /** Error text. When set, the field is marked invalid and the text is linked to the input. */
  error?: string | null;
  /** Id for the input, so a screen can move focus to it. */
  id?: string;
  /** Large number style for the main amount. */
  large?: boolean;
  /** The big centred amount of New expense (board AddExpense): label as an eyebrow, no box. */
  hero?: boolean;
  /** Text before the number, such as the currency symbol. */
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
 * symbols, always shows the currency code. Parsing happens in the screen with core `parseMoney`.
 */
export function MoneyField(props: MoneyFieldProps) {
  const auto = useId();
  const id = props.id ?? auto;
  const hintId = `${id}-hint`;
  const focus = useFocusHint();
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
          onFocus={(e) => {
            if (props.hintWhen === 'focus') focus.onFocus();
            props.onFocus?.(e.currentTarget);
          }}
          onBlur={() => {
            focus.onBlur();
            props.onBlur?.();
          }}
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
        // it would move the form when the field is left, under the finger that is tapping.
        <HintText
          id={hintId}
          visible={props.hero !== true && (props.hintWhen !== 'focus' || focus.focused)}
        >
          {props.hint}
        </HintText>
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
  /** `focus`: the hint shows only while the switch has focus. */
  hintWhen?: 'always' | 'focus';
}

/** On and off switch. A native checkbox with role="switch", so the keyboard works. */
export function Switch({ label, checked, onChange, hint, hintWhen }: SwitchProps) {
  const id = useId();
  const focus = useFocusHint();
  return (
    <div className="switch">
      <input
        id={id}
        className="switch__input"
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        onFocus={hintWhen === 'focus' ? focus.onFocus : undefined}
        onBlur={focus.onBlur}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      <label className="switch__label" htmlFor={id}>
        <span className="switch__track" aria-hidden="true" />
        <span>{label}</span>
      </label>
      {hint ? (
        <p
          id={`${id}-hint`}
          className={hintWhen !== 'focus' || focus.focused ? 'field__hint switch__hint' : 'sr-only'}
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}

interface SwitchRowProps {
  id: string;
  label: string;
  /** The short muted line under the label. */
  sub: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** A card row with a switch on the right (Pro-rata in the Repeats card). */
export function SwitchRow({ id, label, sub, checked, onChange }: SwitchRowProps) {
  return (
    <Row label={<label htmlFor={id}>{label}</label>} sub={sub}>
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
