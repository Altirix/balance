import { useId, useState } from 'react';
import {
  PROVIDER_ORDER,
  normalizeHandle,
  type MemberRecord,
  type ProjectionState,
} from '@balance/core';
import {
  MAX_PAYMENT_HANDLE_LABEL_LENGTH,
  MAX_PAYMENT_HANDLE_LENGTH,
  MAX_PAYMENT_HANDLES,
  type PaymentHandle,
  type PaymentProvider,
} from '@balance/schema';
import { BottomSheet } from '../../components/BottomSheet';
import { FieldRow } from '../../components/FieldRow';
import { HandleLabel } from '../../components/HandleLabel';
import { AddRow, Card, OpenRow, Row, Rows } from '../../components/Card';
import { WarningIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { saveHandles } from '../../features/settlements/actions';
import { handleKey, shownValue } from '../../features/settlements/handle-text';
import { t } from '../../i18n';
import '../../styles/details-card.css';
import {
  UkBankFields,
  checkBankForm,
  startForm,
  type BankForm,
  type BankProblem,
} from './UkBankFields';
import { UseForRows } from './UseForRows';

/** The message under the field, or null when the typed value is fine. */
function problemOf(provider: PaymentProvider, raw: string): string | null {
  const e = t.members.handles.errors;
  const result = normalizeHandle(provider, raw);
  if (result.ok) return null;
  if (result.reason === 'too_long') return e.too_long(MAX_PAYMENT_HANDLE_LENGTH);
  if (result.reason === 'empty') return e.empty;
  return provider === 'iban' ? e.iban : e.invalid;
}

/**
 * The handles after one change: `next` in place of the handle at `index` (-1: added), or that
 * handle removed when `next` is null. A pasted IBAN replaces the unnamed IBAN. Kept in provider
 * order, saved order within a kind.
 */
function changed(
  handles: readonly PaymentHandle[],
  index: number,
  next: PaymentHandle | null,
  extra?: PaymentHandle,
): PaymentHandle[] {
  const kept = handles.filter(
    (h, i) => i !== index && !(extra !== undefined && h.provider === extra.provider && !h.label),
  );
  const all = [...kept, ...(next === null ? [] : [next]), ...(extra === undefined ? [] : [extra])];
  return PROVIDER_ORDER.flatMap((p) => all.filter((h) => h.provider === p));
}

interface PaymentHandlesProps {
  state: Pick<ProjectionState, 'categories'>;
  groupId: string;
  /** The member this device is. */
  authorId: string;
  member: MemberRecord;
  /** Linked to another person's account (D52): shown, but only that person can change it. */
  locked?: boolean;
}

/** null: the sheet is closed; 'pick': it asks which kind to add; a number: that saved detail. */
type Editing = number | 'pick' | null;

/**
 * Payment details of one member (F11-A1, D22, board MemberDetail): a row per saved detail and
 * "Add a payment detail". A row or the add row opens a sheet that edits one detail. A member may
 * keep several of a kind, each with its own name.
 */
export function PaymentHandles(props: PaymentHandlesProps) {
  const { groupId, authorId, member, locked = false } = props;
  const h = t.members.handles;
  const [editing, setEditing] = useState<Editing>(null);
  const [note, setNote] = useState<'saved' | 'failed' | null>(null);
  // The public demo group takes no payment details (D36): a stranger's details are a scam risk.
  const demo = useIsDemoGroup();
  const saved = member.data.payment_handles;
  const fixed = locked || demo;
  const full = saved.length >= MAX_PAYMENT_HANDLES;
  const choices = PROVIDER_ORDER.filter(
    () => !full,
  );

  async function save(index: number, next: PaymentHandle | null, extra?: PaymentHandle) {
    setNote(null);
    try {
      await saveHandles(
        { groupId, memberId: authorId },
        member,
        changed(saved, index, next, extra),
      );
      setNote('saved');
    } catch {
      setNote('failed');
    }
    setEditing(null);
  }

  return (
    <>
      <Card id="handles-title" title={h.heading}>
        <Rows>
          {saved.map((x, i) =>
            fixed ? (
              <Row key={handleKey(x)} label={<HandleLabel handle={x} />}>
                <span className="details-card__value" translate="no">
                  {shownValue(x)}
                </span>
              </Row>
            ) : (
              <OpenRow
                key={handleKey(x)}
                label={<HandleLabel handle={x} />}
                sub={<span translate="no">{shownValue(x)}</span>}
                onClick={() => setEditing(i)}
              />
            ),
          )}
          {fixed && saved.length === 0 ? <Row label={h.noneLocked} /> : null}
          {fixed || choices.length === 0 ? null : (
            <li className="split-line">
              <AddRow label={h.add} onClick={() => setEditing('pick')} />
            </li>
          )}
        </Rows>
      </Card>
      {demo && !locked ? <DemoRefusal reason={t.demo.refused.paymentDetails} /> : null}
      <p className="field__hint">{locked ? t.account.member.other : h.hint}</p>
      {note === null ? null : (
        <p
          role={note === 'saved' ? 'status' : 'alert'}
          className={note === 'saved' ? 'notice' : 'notice notice--error'}
        >
          {note === 'saved' ? h.saved : h.saveFailed}
        </p>
      )}
      {editing === null ? null : (
        <HandleSheet
          state={props.state}
          member={member}
          other={authorId !== member.id}
          index={editing === 'pick' ? -1 : editing}
          choices={choices}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

interface HandleSheetProps {
  state: Pick<ProjectionState, 'categories'>;
  member: MemberRecord;
  /** Another member's details move money outside the app: warn, and ask once more (T2). */
  other: boolean;
  /** The saved detail to change, or -1 to choose the kind of a new one first. */
  index: number;
  choices: readonly PaymentProvider[];
  onSave: (index: number, next: PaymentHandle | null, extra?: PaymentHandle) => Promise<void>;
  onClose: () => void;
}

/** One payment detail: which kind (for a new one), then its value with an example; Remove. */
function HandleSheet(props: HandleSheetProps) {
  const { member, other, index, onSave, onClose } = props;
  const h = t.members.handles;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(onClose, false);
  const savedHandle = index < 0 ? undefined : member.data.payment_handles[index];
  const [provider, setProvider] = useState(savedHandle?.provider ?? null);
  const [value, setValue] = useState(savedHandle?.value ?? '');
  // A UK bank account is a card of boxes; an IBAN pasted with it is saved beside it.
  const [bank, setBank] = useState<BankForm>(() => startForm(savedHandle, member.data.name));
  const [bankProblem, setBankProblem] = useState<BankProblem | null>(null);
  const [pastedIban, setPastedIban] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [useFor, setUseFor] = useState<string>(savedHandle?.use_for ?? '');
  const [nick, setNick] = useState<string>(savedHandle?.label ?? '');
  const [nickTaken, setNickTaken] = useState(false);
  // Another member's details: the step waiting for "Yes, change them".
  const [confirming, setConfirming] = useState<'save' | 'remove' | null>(null);
  const [busy, setBusy] = useState(false);
  const field = `handle-${provider ?? ''}`;

  /** The detail to save, or null after pointing at what is wrong. */
  function checked(): { next: PaymentHandle; extra?: PaymentHandle } | null {
    // The names of the member's other details of this kind ('' for one with no name).
    const taken = member.data.payment_handles
      .filter((x, i) => x.provider === provider && i !== index)
      .map((x) => x.label ?? '');
    if (provider === 'uk_bank') {
      const result = checkBankForm(bank, taken, pastedIban);
      setBankProblem('field' in result ? result.field : null);
      if ('field' in result) {
        document.getElementById(`${field}-${result.field}`)?.focus();
        return null;
      }
      return { next: result.handle, extra: result.extra };
    }
    const found = problemOf(provider!, value);
    setProblem(found);
    const result = normalizeHandle(provider!, value);
    if (found !== null || !result.ok) {
      document.getElementById(field)?.focus();
      return null;
    }
    const label = nick.replace(/\s+/g, ' ').trim();
    setNickTaken(taken.includes(label));
    if (taken.includes(label)) {
      document.getElementById(`${field}-label`)?.focus();
      return null;
    }
    const next: PaymentHandle = { provider: provider!, value: result.value };
    if (label !== '') next.label = label;
    if (useFor !== '') next.use_for = useFor as PaymentHandle['use_for'];
    return { next };
  }

  async function submit(remove: boolean) {
    if (provider === null) return;
    const ready = remove ? null : checked();
    if (!remove && ready === null) return;
    if (other && confirming === null) {
      setConfirming(remove ? 'remove' : 'save');
      return;
    }
    setBusy(true);
    await onSave(index, ready?.next ?? null, ready?.extra);
  }

  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={provider === null ? h.add : h.fields[provider]}
      closeLabel={t.common.close}
      closeRef={keepRef}
      busy={busy}
      className="handle-sheet"
      onClose={onClose}
    >
      {provider === null ? (
        <>
          <p className="field__hint">{h.pickHint}</p>
          <div className="split-card">
            <Rows>
              {props.choices.map((p) => (
                <OpenRow key={p} label={h.fields[p]} onClick={() => setProvider(p)} />
              ))}
            </Rows>
          </div>
        </>
      ) : (
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          {other ? (
            <div className="notice notice--warning notice--icon">
              <WarningIcon className="notice__icon" />
              <p className="notice__body">
                <strong>{h.otherWarning(member.data.name)}</strong> {h.otherHint}
              </p>
            </div>
          ) : null}
          {provider === 'uk_bank' ? (
            <UkBankFields
              id={field}
              form={bank}
              problem={bankProblem}
              state={props.state}
              ibanToo={pastedIban !== null}
              onChange={(next) => {
                setBank(next);
                setConfirming(null);
              }}
              onIban={setPastedIban}
            />
          ) : (
            <HandleField
              id={field}
              provider={provider}
              value={value}
              problem={problem}
              onChange={(next) => {
                setValue(next);
                setConfirming(null);
              }}
            />
          )}
          {provider === 'uk_bank' ? null : (
            <div className="split-card">
              <Rows>
                <FieldRow
                  id={`${field}-label`}
                  label={h.label}
                  value={nick}
                  placeholder={h.labelHint}
                  autoComplete="off"
                  maxLength={MAX_PAYMENT_HANDLE_LABEL_LENGTH}
                  aria-invalid={nickTaken ? true : undefined}
                  aria-describedby={nickTaken ? `${field}-label-error` : undefined}
                  onChange={(e) => {
                    setNick(e.target.value);
                    setConfirming(null);
                  }}
                />
                <UseForRows
                  id={`${field}-use-for`}
                  value={useFor}
                  state={props.state}
                  onChange={(next) => {
                    setUseFor(next);
                    setConfirming(null);
                  }}
                />
              </Rows>
            </div>
          )}
          {nickTaken && provider !== 'uk_bank' ? (
            <p id={`${field}-label-error`} className="field__error">
              {h.labelTaken}
            </p>
          ) : null}
          {confirming === null ? null : <p role="alert">{h.otherQuestion(member.data.name)}</p>}
          <SheetButtons
            canRemove={savedHandle !== undefined}
            confirming={confirming}
            busy={busy}
            onRemove={() => void submit(true)}
            onConfirm={() => void submit(confirming === 'remove')}
          />
        </form>
      )}
    </BottomSheet>
  );
}

/** Remove and Save, or "Yes, change them" while a change to another member waits (T2). */
function SheetButtons(props: {
  canRemove: boolean;
  confirming: 'save' | 'remove' | null;
  busy: boolean;
  onRemove: () => void;
  onConfirm: () => void;
}) {
  const h = t.members.handles;
  return (
    <div className="button-row">
      {!props.canRemove || props.confirming !== null ? null : (
        <button
          type="button"
          className="button button--secondary"
          disabled={props.busy}
          onClick={props.onRemove}
        >
          {t.common.remove}
        </button>
      )}
      {props.confirming === null ? (
        <button type="submit" className="button" disabled={props.busy}>
          {h.save}
        </button>
      ) : (
        <button type="button" className="button" disabled={props.busy} onClick={props.onConfirm}>
          {h.otherConfirm}
        </button>
      )}
    </div>
  );
}

interface HandleFieldProps {
  id: string;
  provider: PaymentProvider;
  value: string;
  problem: string | null;
  onChange: (value: string) => void;
}

/** The one box of a detail, with its example and its error. */
function HandleField({ id, provider, value, problem, onChange }: HandleFieldProps) {
  const h = t.members.handles;
  return (
    <div className="field">
      {/* The sheet's title already names the kind. */}
      <label className="sr-only" htmlFor={id}>
        {h.fields[provider]}
      </label>
      <input
        id={id}
        className="input"
        value={value}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        autoFocus
        maxLength={MAX_PAYMENT_HANDLE_LENGTH}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={`${id}-hint${problem ? ` ${id}-error` : ''}`}
      />
      <p id={`${id}-hint`} className="field__hint">
        {h.examples[provider]}
      </p>
      {problem ? (
        <p id={`${id}-error`} className="field__error">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
