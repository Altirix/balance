import { useState, type FormEvent } from 'react';
import { isGroupPinFormat } from '@balance/schema';
import type { SecurityOutcome } from '../../group/security';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { outcomeMessage } from './messages';
import { PinField } from './PinField';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!isGroupPinFormat(pin)) {
      setError(s.pin.errorFormat);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await submit(pin);
      if (result.kind === 'unlocked' || result.kind === 'done') {
        onUnlocked();
        return;
      }
      setError(outcomeMessage(result));
      setPin('');
    } catch {
      setError(s.pin.errorFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="screen-title" className="stack pin-entry">
      <div>
        <PageHeader title={s.unlock.title} />
        <p>{body}</p>
      </div>
      <form className="stack" onSubmit={(e) => void onSubmit(e)} noValidate>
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
        <button type="submit" className="button button--block" disabled={busy}>
          {busy ? s.unlock.checking : s.unlock.submit}
        </button>
      </form>
      <p className="field__hint">{s.unlock.noAccount}</p>
    </section>
  );
}
