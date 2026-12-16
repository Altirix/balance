import { useEffect, useState, type FormEvent } from 'react';
import { isGroupPinFormat } from '@balance/schema';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { refreshPinState, removePin, setPin, type SecurityOutcome } from '../../group/security';
import { t } from '../../i18n';
import { outcomeMessage, PinField } from './PinField';

const s = t.security.pin;

type Mode = 'set' | 'change' | 'remove';
type Field = 'current' | 'next' | 'again';

/** The fields, button and done text of each form, and the call it makes. */
const MODES: Record<
  Mode,
  {
    fields: Field[];
    label: string;
    done: string;
    send: (groupId: string, pins: Record<Field, string>) => Promise<SecurityOutcome>;
  }
> = {
  set: {
    fields: ['next', 'again'],
    label: s.set,
    done: s.doneSet,
    send: (groupId, pins) => setPin(groupId, null, pins.next),
  },
  change: {
    fields: ['current', 'next', 'again'],
    label: s.change,
    done: s.doneChanged,
    send: (groupId, pins) => setPin(groupId, pins.current, pins.next),
  },
  remove: {
    fields: ['current'],
    label: s.remove,
    done: s.doneRemoved,
    send: (groupId, pins) => removePin(groupId, pins.current),
  },
};

const FIELDS: Record<Field, { label: string; hint?: string }> = {
  current: { label: s.current },
  next: { label: s.new, hint: s.format },
  again: { label: s.again },
};

const EMPTY: Record<Field, string> = { current: '', next: '', again: '' };

/** The first problem of a filled form, or null. */
function formProblem(fields: Field[], pins: Record<Field, string>): string | null {
  const used = fields.filter((f) => f !== 'again');
  if (used.some((f) => !isGroupPinFormat(pins[f]))) return s.errorFormat;
  if (fields.includes('again') && pins.next !== pins.again) return s.errorMatch;
  return null;
}

/** Settings section "Group PIN" (D03): set, change, or remove the PIN of the group. */
export function GroupPinSection({ groupId }: { groupId: string }) {
  const pinSet = useLiveQuery(async () => (await getDb().groups.get(groupId))?.pin_set, [groupId]);
  const [mode, setMode] = useState<Mode | null>(null);
  const [pins, setPins] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    void refreshPinState(groupId);
  }, [groupId]);

  function open(next: Mode | null) {
    setMode(next);
    setPins(EMPTY);
    setError(null);
    setDone(null);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || mode === null) return;
    const { fields, send, done: doneText } = MODES[mode];
    const problem = formProblem(fields, pins);
    if (problem !== null) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const result = await send(groupId, pins);
      if (result.kind !== 'done') return setError(outcomeMessage(result));
      open(null);
      setDone(doneText);
    } catch {
      setError(s.errorFailed);
    } finally {
      setBusy(false);
    }
  }

  const errorId = error === null ? undefined : 'pin-error';
  const state = pinSet === true ? s.stateOn : pinSet === false ? s.stateOff : s.stateUnknown;
  const offered: Mode[] = pinSet === true ? ['change', 'remove'] : ['set'];

  return (
    <section aria-labelledby="group-pin-title" className="stack">
      <h2 id="group-pin-title">{t.common.groupPin}</h2>
      <p className="field__hint">{s.about}</p>
      <p>{state}</p>
      {done === null ? null : (
        <p role="status" className="notice notice--success">
          {done}
        </p>
      )}
      {mode === null ? (
        <div className="button-row">
          {offered.map((m) => (
            <button
              key={m}
              type="button"
              className="button button--secondary"
              onClick={() => open(m)}
            >
              {MODES[m].label}
            </button>
          ))}
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => void onSubmit(e)}
          noValidate
          aria-label={MODES[mode].label}
        >
          {MODES[mode].fields.map((field, i) => (
            <PinField
              key={field}
              id={`pin-${field === 'next' ? 'new' : field}`}
              label={FIELDS[field].label}
              hint={FIELDS[field].hint}
              value={pins[field]}
              onChange={(value) => setPins((p) => ({ ...p, [field]: value }))}
              errorId={errorId}
              autoFocus={i === 0}
            />
          ))}
          {error === null ? null : (
            <p id="pin-error" role="alert" className="field__error">
              {error}
            </p>
          )}
          <div className="button-row">
            <button type="submit" className="button" disabled={busy}>
              {busy ? t.common.saving : MODES[mode].label}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => open(null)}
              disabled={busy}
            >
              {t.common.cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
