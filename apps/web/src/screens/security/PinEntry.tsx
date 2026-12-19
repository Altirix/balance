import { useState, type FormEvent } from 'react';
import { isGroupPinFormat, MAX_PIN_LENGTH } from '@balance/schema';
import { Navigate, useNavigate } from '../../app/router';
import { useTask } from '../../features/layout/task';
import { unlockStoredGroup, type SecurityOutcome } from '../../features/security';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import './pin-entry.css';

const s = t.security;

/** Plain text for an outcome that did not work. Never a status code or server text. */
const OUTCOME_TEXT: Record<Exclude<SecurityOutcome['kind'], 'done'>, string> = {
  incorrect: s.pin.errorIncorrect,
  'too-many': s.pin.errorTooMany,
  unreachable: s.pin.errorUnreachable,
  'link-invalid': s.pin.errorLink,
  'pin-required': s.pin.errorNeedsPin,
  failed: s.pin.errorFailed,
};

export const outcomeMessage = (outcome: Exclude<SecurityOutcome, { kind: 'done' }>): string =>
  OUTCOME_TEXT[outcome.kind];

/** Hidden like a password, number pad, no autofill or spell check: the browser never keeps it. */
export const PIN_INPUT = {
  type: 'password',
  inputMode: 'numeric',
  pattern: '[0-9]*',
  autoComplete: 'off',
  spellCheck: false,
  maxLength: MAX_PIN_LENGTH,
} as const;

/** Digits only, so a pasted PIN with spaces still works. */
export const pinDigits = (value: string) => value.replace(/\D/g, '');

/**
 * "Enter the group PIN" (D03): the screen before a device can open a group with a PIN. `submit`
 * sends it; `unlocked` or `done` means it was right.
 */
export function PinEntry(props: {
  body: string;
  submit: (pin: string) => Promise<SecurityOutcome | { kind: 'unlocked' }>;
  onUnlocked: () => void;
}) {
  const [pin, setPin] = useState('');
  const check = useTask<string>(() => s.pin.errorFailed);
  const error = check.problem;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (check.busy) return;
    if (!isGroupPinFormat(pin)) return check.fail(s.pin.errorFormat);
    check.run(async () => {
      const result = await props.submit(pin);
      if (result.kind === 'unlocked' || result.kind === 'done') return props.onUnlocked();
      setPin('');
      return outcomeMessage(result);
    });
  }

  return (
    <section aria-labelledby="screen-title" className="stack pin-entry">
      <div>
        <PageHeader title={s.unlock.title} />
        <p>{props.body}</p>
      </div>
      <form className="stack" onSubmit={onSubmit} noValidate>
        <div className="field">
          <label className="field__label" htmlFor="unlock-pin">
            {t.common.groupPin}
          </label>
          <input
            id="unlock-pin"
            className="input"
            {...PIN_INPUT}
            value={pin}
            onChange={(e) => setPin(pinDigits(e.currentTarget.value))}
            aria-invalid={error !== null}
            aria-describedby={
              error === null ? 'unlock-pin-hint' : 'unlock-pin-hint unlock-pin-error'
            }
            autoFocus
          />
          <p id="unlock-pin-hint" className="field__hint">
            {s.pin.format}
          </p>
        </div>
        {error === null ? null : (
          <p id="unlock-pin-error" role="alert" className="field__error">
            {error}
          </p>
        )}
        <button type="submit" className="button button--block" disabled={check.busy}>
          {check.busy ? s.unlock.checking : s.unlock.submit}
        </button>
      </form>
      <p className="field__hint">{s.unlock.noAccount}</p>
    </section>
  );
}

/**
 * `/unlock`: the PIN again for the group on this device, after a member changed it and this
 * device's grant stopped working. The outbox waits and syncs after.
 */
export function Unlock() {
  const session = useGroupSession();
  const navigate = useNavigate();
  if (session.status === 'loading') return null;
  if (session.status === 'none') return <Navigate to="/" replace />;
  const groupId = session.group.group_id;
  return (
    <PinEntry
      body={s.unlock.again}
      submit={(pin) => unlockStoredGroup(groupId, pin)}
      onUnlocked={() => {
        navigate(session.status === 'ready' ? '/group' : '/who', { replace: true }).catch(
          reportError,
        );
      }}
    />
  );
}
