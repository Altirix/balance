import { useId, useState, type FormEvent, type RefObject } from 'react';
import { Notice } from '../../components/Notice';
import { BottomSheet } from '../../components/BottomSheet';
import { useModal } from '../../components/useModal';
import { isGroupPinFormat } from '@balance/schema';
import { useAsyncEffect, useTask } from '../../features/layout/task';
import {
  refreshPinState,
  removePin,
  setPin,
  usePinSet,
  type SecurityOutcome,
} from '../../features/security';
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

/**
 * The "Group PIN" sheet of Settings (D03, board SettingsPin): set a PIN, or change or remove it.
 * The PIN rows sit in one card, the button under it.
 */
export function GroupPinSheet({ groupId, returnRef, onClose }: SheetProps) {
  const uid = useId();
  const pinSet = usePinSet(groupId);
  // The form picked, what is typed, and what the last change did.
  const [form, setForm] = useState<{
    chosen: Mode;
    pins: Record<Field, string>;
    done: string | null;
  }>({ chosen: 'change', pins: EMPTY, done: null });
  const save = useTask<string>(() => s.errorFailed);
  const { chosen, pins, done } = form;
  const busy = save.busy;
  const error = save.problem;
  const { rootRef, onKeyDown } = useModal<HTMLDivElement>(onClose, busy, returnRef);

  useAsyncEffect(async () => {
    await refreshPinState(groupId);
  }, [groupId]);

  // With no PIN there is only Set; with one, Change, and Remove one tap away.
  const mode: Mode = pinSet === true ? chosen : 'set';
  const other: Mode = chosen === 'change' ? 'remove' : 'change';

  function choose(next: Mode) {
    setForm({ chosen: next, pins: EMPTY, done: null });
    save.reset();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const { fields, send, done: doneText } = MODES[mode];
    const problem = formProblem(fields, pins);
    if (problem !== null) return save.fail(problem);
    save.run(async () => {
      const result = await send(groupId, pins);
      if (result.kind !== 'done') return outcomeMessage(result);
      setForm({ chosen: 'change', pins: EMPTY, done: doneText });
    });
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
        <form className="stack" onSubmit={onSubmit} noValidate aria-label={label}>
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
                    setForm((f) => ({ ...f, pins: { ...f.pins, [field]: value } }));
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
