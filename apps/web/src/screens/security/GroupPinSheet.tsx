import { useEffect, useId, useState, type FormEvent, type RefObject } from 'react';
import { Notice } from '../../components/Notice';
import { BottomSheet } from '../../components/BottomSheet';
import { useModal } from '../../components/useModal';
import { isGroupPinFormat } from '@balance/schema';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { refreshPinState, removePin, setPin, type SecurityOutcome } from '../../group/security';
import { t } from '../../i18n';
import { Card, Rows } from '../../components/Card';
import { FieldRow } from '../../components/FieldRow';
import { TrashIcon } from '../../components/icons';
import { outcomeMessage, PIN_INPUT } from './PinField';

const s = t.security.pin;

type Mode = 'set' | 'change' | 'remove';
type Field = 'current' | 'next' | 'again';

/** The fields, hint, button and done text of each form, and the call it makes. */
const MODES: Record<
  Mode,
  {
    fields: Field[];
    label: string;
    about: string;
    done: string;
    send: (groupId: string, pins: Record<Field, string>) => Promise<SecurityOutcome>;
  }
> = {
  set: {
    fields: ['next', 'again'],
    label: s.set,
    about: s.about,
    done: s.doneSet,
    send: (groupId, pins) => setPin(groupId, null, pins.next),
  },
  change: {
    fields: ['current', 'next', 'again'],
    label: s.change,
    about: s.aboutSet,
    done: s.doneChanged,
    send: (groupId, pins) => setPin(groupId, pins.current, pins.next),
  },
  remove: {
    fields: ['current'],
    label: s.remove,
    about: s.aboutRemove,
    done: s.doneRemoved,
    send: (groupId, pins) => removePin(groupId, pins.current),
  },
};

const FIELDS: Record<Field, { label: string; placeholder?: string }> = {
  current: { label: s.current },
  next: { label: s.new, placeholder: s.digits },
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

interface SheetProps {
  groupId: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

/** The PIN of the group, true or false, or undefined while it loads. */
export function usePinSet(groupId: string): boolean | undefined {
  return useLiveQuery(async () => (await getDb().groups.get(groupId))?.pin_set, [groupId]);
}

/**
 * The "Group PIN" sheet of Settings (D03, board SettingsPin): set a PIN, or change or remove it.
 * The PIN rows sit in one card, the button under it.
 */
export function GroupPinSheet({ groupId, returnRef, onClose }: SheetProps) {
  const uid = useId();
  const pinSet = usePinSet(groupId);
  const [chosen, setChosen] = useState<Mode>('change');
  const [pins, setPins] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { rootRef, onKeyDown } = useModal<HTMLDivElement>(onClose, busy, returnRef);

  useEffect(() => {
    void refreshPinState(groupId);
  }, [groupId]);

  // With no PIN there is only Set; with one, Change, and Remove one tap away.
  const mode: Mode = pinSet === true ? chosen : 'set';
  const other: Mode = chosen === 'change' ? 'remove' : 'change';

  function choose(next: Mode) {
    setChosen(next);
    setPins(EMPTY);
    setError(null);
    setDone(null);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const { fields, send, done: doneText } = MODES[mode];
    const problem = formProblem(fields, pins);
    if (problem !== null) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const result = await send(groupId, pins);
      if (result.kind !== 'done') return setError(outcomeMessage(result));
      choose('change');
      setDone(doneText);
    } catch {
      setError(s.errorFailed);
    } finally {
      setBusy(false);
    }
  }

  const errorId = error === null ? undefined : 'pin-error';
  const { fields, label } = MODES[mode];

  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={t.common.groupPin}
      closeLabel={t.common.close}
      className="stack"
      busy={busy}
      onClose={onClose}
    >
      <p className="field__hint">{pinSet === undefined ? s.about : MODES[mode].about}</p>
      {done === null ? null : (
        <Notice tone="success" role="status">
          {done}
        </Notice>
      )}
      {pinSet === undefined ? (
        <p>{s.stateUnknown}</p>
      ) : (
        <form className="stack" onSubmit={(e) => void onSubmit(e)} noValidate aria-label={label}>
          <Card id={`${uid}-form`} title={mode === 'set' ? s.setHeading : label}>
            <Rows>
              {fields.map((field, i) => (
                <FieldRow
                  key={field}
                  id={`pin-${field === 'next' ? 'new' : field}`}
                  label={FIELDS[field].label}
                  placeholder={FIELDS[field].placeholder}
                  {...PIN_INPUT}
                  value={pins[field]}
                  // Keep digits only, so a pasted PIN with spaces still works.
                  onChange={(e) => {
                    const value = e.currentTarget.value.replace(/\D/g, '');
                    setPins((p) => ({ ...p, [field]: value }));
                  }}
                  aria-invalid={errorId !== undefined}
                  aria-describedby={errorId}
                  autoFocus={i === 0}
                />
              ))}
            </Rows>
          </Card>
          {error === null ? null : (
            <p id="pin-error" role="alert" className="field__error">
              {error}
            </p>
          )}
          <button
            type="submit"
            className={
              mode === 'remove' ? 'button button--block button--danger' : 'button button--block'
            }
            disabled={busy}
          >
            {mode === 'remove' && !busy ? <TrashIcon className="icon" /> : null}
            {busy ? t.common.saving : label}
          </button>
          {mode === 'set' ? null : (
            <button
              type="button"
              className="button button--block button--secondary"
              disabled={busy}
              onClick={() => choose(other)}
            >
              {MODES[other].label}
            </button>
          )}
        </form>
      )}
    </BottomSheet>
  );
}
