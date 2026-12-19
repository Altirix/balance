import { MAX_PIN_LENGTH } from '@balance/schema';
import type { SecurityOutcome } from '../../features/security';
import { t } from '../../i18n';

const s = t.security.pin;

/** Plain text for an outcome that did not work. Never a status code or server text. */
const OUTCOME_TEXT: Record<Exclude<SecurityOutcome['kind'], 'done'>, string> = {
  incorrect: s.errorIncorrect,
  'too-many': s.errorTooMany,
  unreachable: s.errorUnreachable,
  'link-invalid': s.errorLink,
  'pin-required': s.errorNeedsPin,
  failed: s.errorFailed,
};

export function outcomeMessage(outcome: Exclude<SecurityOutcome, { kind: 'done' }>): string {
  return OUTCOME_TEXT[outcome.kind];
}

interface PinFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** ID of the error text, when the field is in error. */
  errorId?: string | undefined;
  hint?: string | undefined;
  autoFocus?: boolean;
}

/**
 * One PIN input. Hidden like a password, number pad on phones, no autofill or spell check, so
 * the PIN is not saved by the browser or shown on screen.
 */
/** The attributes every PIN input shares. */
export const PIN_INPUT = {
  type: 'password',
  inputMode: 'numeric',
  pattern: '[0-9]*',
  autoComplete: 'off',
  spellCheck: false,
  maxLength: MAX_PIN_LENGTH,
} as const;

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
        {...PIN_INPUT}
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
