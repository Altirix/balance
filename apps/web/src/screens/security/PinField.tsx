import { MAX_PIN_LENGTH } from '@balance/schema';

interface PinFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** ID of the error text, when the field is in error. */
  errorId?: string | undefined;
  hint?: string;
  autoFocus?: boolean;
}

/**
 * One PIN input. Hidden like a password, number pad on phones, no autofill or spell check, so
 * the PIN is not saved by the browser or shown on screen.
 */
export function PinField({ id, label, value, onChange, errorId, hint, autoFocus }: PinFieldProps) {
  const hintId = hint === undefined ? undefined : `${id}-hint`;
  const describedBy = [hintId, errorId].filter((v) => v !== undefined).join(' ') || undefined;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="input"
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        spellCheck={false}
        maxLength={MAX_PIN_LENGTH}
        value={value}
        // Keep digits only, so a pasted PIN with spaces still works.
        onChange={(e) => onChange(e.currentTarget.value.replace(/\D/g, ''))}
        aria-invalid={errorId !== undefined}
        aria-describedby={describedBy}
        autoFocus={autoFocus}
      />
      {hint === undefined ? null : (
        <p id={hintId} className="field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}
