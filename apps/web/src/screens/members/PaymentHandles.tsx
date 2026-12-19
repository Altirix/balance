import { useId, useRef, useState } from 'react';
import { PROVIDER_ORDER, normalizeHandle, type MemberRecord } from '@balance/core';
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
import { useTask } from '../../features/layout/task';
import { notSaved } from '../../features/layout/submit';
import { saveHandles } from '../../features/settlements/actions';
import { handleKey, shownValue } from '../../features/settlements/handle-text';
import { t } from '../../i18n';
import '../../styles/details-card.css';
import {
  UkBankFields,
  checkBankForm,
  forCategory,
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

/** Focuses the box of the form with this id. */
function focusField(form: HTMLFormElement | null, id: string): void {
  const box = form?.elements.namedItem(id);
  if (box instanceof HTMLElement) box.focus();
}

interface PaymentHandlesProps {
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
  const choices = PROVIDER_ORDER.filter(() => !full);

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
  member: MemberRecord;
  /** Another member's details move money outside the app: warn, and ask once more (T2). */
  other: boolean;
  /** The saved detail to change, or -1 to choose the kind of a new one first. */
  index: number;
  choices: readonly PaymentProvider[];
  onSave: (index: number, next: PaymentHandle | null, extra?: PaymentHandle) => Promise<void>;
  onClose: () => void;
}

/** What the sheet holds while a detail is typed. */
interface Draft {
  provider: PaymentProvider | null;
  value: string;
  /** A UK bank account is a card of boxes; an IBAN pasted with it is saved beside it. */
  bank: BankForm;
  pastedIban: string | null;
  /** A category id, or '' for any payment. */
  useFor: string;
  nick: string;
}

/** The sheet of a saved detail starts with it; a new one with the member's name for a bank. */
function startDraft(saved: PaymentHandle | undefined, memberName: string): Draft {
  return {
    provider: saved?.provider ?? null,
    value: saved?.value ?? '',
    bank: startForm(saved, memberName),
    pastedIban: null,
    useFor: saved?.use_for ?? '',
    nick: saved?.label ?? '',
  };
}

/** The names of the member's other details of this kind ('' for one with no name). */
function takenNames(member: MemberRecord, provider: PaymentProvider, index: number): string[] {
  return member.data.payment_handles
    .filter((x, i) => x.provider === provider && i !== index)
    .map((x) => x.label ?? '');
}

/** What is wrong with the typed detail, by part. */
interface Problems {
  value: string | null;
  bank: BankProblem | null;
  nickTaken: boolean;
}

const NO_PROBLEMS: Problems = { value: null, bank: null, nickTaken: false };

/** A check of the typed detail: what it found wrong, the box to point at, or the detail to save. */
interface Checked {
  problems: Partial<Problems>;
  focus: string | null;
  ready: { next: PaymentHandle; extra?: PaymentHandle } | null;
}

/**
 * Checks the typed detail of `provider`. `taken`: the names of the member's other details of this
 * kind ('' for one with no name). `field` is the id of the value box; the others add to it.
 */
function checkDraft(
  draft: Draft,
  provider: PaymentProvider,
  taken: readonly string[],
  field: string,
): Checked {
  if (provider === 'uk_bank') {
    const result = checkBankForm(draft.bank, taken, draft.pastedIban);
    if ('field' in result) {
      return { problems: { bank: result.field }, focus: `${field}-${result.field}`, ready: null };
    }
    return {
      problems: { bank: null },
      focus: null,
      ready: { next: result.handle, extra: result.extra },
    };
  }
  const found = problemOf(provider, draft.value);
  const result = normalizeHandle(provider, draft.value);
  if (found !== null || !result.ok)
    return { problems: { value: found }, focus: field, ready: null };
  const label = draft.nick.replace(/\s+/g, ' ').trim();
  const nickTaken = taken.includes(label);
  if (nickTaken)
    return { problems: { value: found, nickTaken }, focus: `${field}-label`, ready: null };
  const next: PaymentHandle = { provider, value: result.value };
  if (label !== '') next.label = label;
  Object.assign(next, forCategory(draft.useFor));
  return { problems: { value: found, nickTaken }, focus: null, ready: { next } };
}

/** One payment detail: which kind (for a new one), then its value with an example; Remove. */
function HandleSheet(props: HandleSheetProps) {
  const { member, other, index, onSave, onClose } = props;
  const h = t.members.handles;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(onClose, false);
  const savedHandle = index < 0 ? undefined : member.data.payment_handles[index];
  const [draft, setDraft] = useState(() => startDraft(savedHandle, member.data.name));
  const [problems, setProblems] = useState<Problems>(NO_PROBLEMS);
  // Another member's details: the step waiting for "Yes, change them".
  const [confirming, setConfirming] = useState<'save' | 'remove' | null>(null);
  // The sheet closes once the change is saved (or failed: the card says so), so it stays busy.
  const saving = useTask(notSaved);
  const busy = saving.state.kind !== 'idle';
  const form = useRef<HTMLFormElement>(null);
  const { provider, nick } = draft;
  const { nickTaken } = problems;
  const field = `handle-${provider ?? ''}`;
  /** A typed change: a question to confirm waits for the change to be saved again. */
  const edit = (change: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...change }));
    setConfirming(null);
  };

  /** The detail to save, or null after pointing at what is wrong. */
  function checked(provider: PaymentProvider) {
    const result = checkDraft(draft, provider, takenNames(member, provider, index), field);
    setProblems((p) => ({ ...p, ...result.problems }));
    if (result.focus !== null) focusField(form.current, result.focus);
    return result.ready;
  }

  function submit(remove: boolean) {
    if (provider === null) return;
    const ready = remove ? null : checked(provider);
    if (!remove && ready === null) return;
    if (other && confirming === null) {
      setConfirming(remove ? 'remove' : 'save');
      return;
    }
    saving.run(() => onSave(index, ready?.next ?? null, ready?.extra));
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
        <KindPicker
          choices={props.choices}
          onPick={(p) => setDraft((d) => ({ ...d, provider: p }))}
        />
      ) : (
        <form
          ref={form}
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit(false);
          }}
        >
          {other ? <OtherWarning name={member.data.name} /> : null}
          {provider === 'uk_bank' ? (
            <UkBankFields
              id={field}
              form={draft.bank}
              problem={problems.bank}
              ibanToo={draft.pastedIban !== null}
              onChange={(bank) => edit({ bank })}
              onIban={(pastedIban) => setDraft((d) => ({ ...d, pastedIban }))}
            />
          ) : (
            <HandleField
              id={field}
              provider={provider}
              value={draft.value}
              problem={problems.value}
              onChange={(value) => edit({ value })}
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
                  onChange={(e) => edit({ nick: e.target.value })}
                />
                <UseForRows
                  id={`${field}-use-for`}
                  value={draft.useFor}
                  onChange={(useFor) => edit({ useFor })}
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
            onRemove={() => submit(true)}
            onConfirm={() => submit(confirming === 'remove')}
          />
        </form>
      )}
    </BottomSheet>
  );
}

/** The kinds of detail to add, one row each. */
function KindPicker(props: {
  choices: readonly PaymentProvider[];
  onPick: (provider: PaymentProvider) => void;
}) {
  const h = t.members.handles;
  return (
    <div className="split-card">
      <Rows>
        {props.choices.map((p) => (
          <OpenRow key={p} label={h.fields[p]} onClick={() => props.onPick(p)} />
        ))}
      </Rows>
    </div>
  );
}

/** Another member's details move money outside the app: the warning above the form (T2). */
function OtherWarning({ name }: { name: string }) {
  const h = t.members.handles;
  return (
    <div className="notice notice--warning notice--icon">
      <WarningIcon className="notice__icon" />
      <p className="notice__body">
        <strong>{h.otherWarning(name)}</strong> {h.otherHint}
      </p>
    </div>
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
