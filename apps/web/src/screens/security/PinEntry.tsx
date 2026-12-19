import { useState, type FormEvent } from 'react';
import { isGroupPinFormat } from '@balance/schema';
import { useTask } from '../../features/layout/task';
import type { SecurityOutcome } from '../../features/security';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { outcomeMessage, PinField } from './PinField';
import './pin-entry.css';

const s = t.security;

interface PinEntryProps {
  /** Text under the title. */
  body: string;
  /** Sends the PIN. `unlocked` or `done` means the PIN was right. */
  submit: (pin: string) => Promise<SecurityOutcome | { kind: 'unlocked' }>;
  onUnlocked: () => void;
}

/** "Enter the group PIN" (D03): the screen a device sees before it can open a group with a PIN. */
export function PinEntry({ body, submit, onUnlocked }: PinEntryProps) {
  const [pin, setPin] = useState('');
  const check = useTask<string>(() => s.pin.errorFailed);
  const error = check.problem;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (check.busy) return;
    if (!isGroupPinFormat(pin)) {
      check.fail(s.pin.errorFormat);
      return;
    }
    check.run(async () => {
      const result = await submit(pin);
      if (result.kind === 'unlocked' || result.kind === 'done') {
        onUnlocked();
        return;
      }
      setPin('');
      return outcomeMessage(result);
    });
  }

  return (
    <section aria-labelledby="screen-title" className="stack pin-entry">
      <div>
        <PageHeader title={s.unlock.title} />
        <p>{body}</p>
      </div>
      <form className="stack" onSubmit={onSubmit} noValidate>
        <PinField
          id="unlock-pin"
          label={t.common.groupPin}
          value={pin}
          onChange={setPin}
          hint={s.pin.format}
          errorId={error === null ? undefined : 'unlock-pin-error'}
          autoFocus
        />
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
