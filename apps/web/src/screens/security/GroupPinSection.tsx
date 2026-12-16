import { useEffect, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { isGroupPinFormat } from '@balance/schema';
import { getDb } from '../../db/schema';
import { refreshPinState, removePin, setPin, type SecurityOutcome } from '../../group/security';
import { t } from '../../i18n';
import { outcomeMessage } from './messages';
import { PinField } from './PinField';

const s = t.security.pin;

type Mode = 'view' | 'set' | 'change' | 'remove';

/** Whether the group has a PIN: on, off, or not known yet. */
function pinStateText(pinSet: boolean | null | undefined): string {
  if (pinSet === true) return s.stateOn;
  return pinSet === false ? s.stateOff : s.stateUnknown;
}

/** Settings section "Group PIN" (D03): set, change, or remove the PIN of the group. */
export function GroupPinSection({ groupId }: { groupId: string }) {
  const pinSet = useLiveQuery(async () => (await getDb().groups.get(groupId))?.pin_set, [groupId]);
  const [mode, setMode] = useState<Mode>('view');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    void refreshPinState(groupId);
  }, [groupId]);

  function open(m: Mode) {
    setMode(m);
    setCurrent('');
    setNext('');
    setAgain('');
    setError(null);
    setDone(null);
  }

  async function run(action: () => Promise<SecurityOutcome>, doneText: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result.kind === 'done') {
        open('view');
        setDone(doneText);
      } else {
        setError(outcomeMessage(result));
      }
    } catch {
      setError(s.errorFailed);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (mode === 'remove') {
      if (!isGroupPinFormat(current)) return setError(s.errorFormat);
      void run(() => removePin(groupId, current), s.doneRemoved);
      return;
    }
    if (mode === 'change' && !isGroupPinFormat(current)) return setError(s.errorFormat);
    if (!isGroupPinFormat(next)) return setError(s.errorFormat);
    if (next !== again) return setError(s.errorMatch);
    const currentPin = mode === 'change' ? current : null;
    void run(
      () => setPin(groupId, currentPin, next),
      mode === 'change' ? s.doneChanged : s.doneSet,
    );
  }

  const errorId = error === null ? undefined : 'pin-error';
  const state = pinStateText(pinSet);

  return (
    <section aria-labelledby="group-pin-title" className="stack">
      <h2 id="group-pin-title">{s.title}</h2>
      <p className="field__hint">{s.about}</p>
      <p>{state}</p>
      {done === null ? null : (
        <p role="status" className="notice notice--success">
          {done}
        </p>
      )}
      {mode === 'view' ? (
        <div className="button-row">
          {pinSet === true ? (
            <>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => open('change')}
              >
                {s.change}
              </button>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => open('remove')}
              >
                {s.remove}
              </button>
            </>
          ) : (
            <button type="button" className="button button--secondary" onClick={() => open('set')}>
              {s.set}
            </button>
          )}
        </div>
      ) : (
        <form className="stack" onSubmit={onSubmit} noValidate aria-label={formLabel(mode)}>
          {mode === 'change' || mode === 'remove' ? (
            <PinField
              id="pin-current"
              label={s.current}
              value={current}
              onChange={setCurrent}
              errorId={errorId}
              autoFocus
            />
          ) : null}
          {mode === 'set' || mode === 'change' ? (
            <>
              <PinField
                id="pin-new"
                label={s.new}
                value={next}
                onChange={setNext}
                hint={s.format}
                errorId={errorId}
                autoFocus={mode === 'set'}
              />
              <PinField
                id="pin-again"
                label={s.again}
                value={again}
                onChange={setAgain}
                errorId={errorId}
              />
            </>
          ) : null}
          {error === null ? null : (
            <p id="pin-error" role="alert" className="field__error">
              {error}
            </p>
          )}
          <div className="button-row">
            <button type="submit" className="button" disabled={busy}>
              {busy ? s.saving : formLabel(mode)}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => open('view')}
              disabled={busy}
            >
              {s.cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function formLabel(mode: Mode): string {
  if (mode === 'change') return s.change;
  if (mode === 'remove') return s.remove;
  return s.set;
}
