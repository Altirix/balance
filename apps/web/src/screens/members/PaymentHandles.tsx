import { useId, useRef, useState, type ClipboardEvent } from 'react';
import {
  PROVIDER_ORDER,
  normalizeHandle,
  parseBankDetails,
  readUkBank,
  ukBankValue,
  type MemberRecord,
  type UkBankDetails,
} from '@balance/core';
import {
  CategoryId,
  MAX_PAYMENT_HANDLE_LABEL_LENGTH,
  MAX_PAYMENT_HANDLE_LENGTH,
  MAX_PAYMENT_HANDLES,
  type PaymentHandle,
  type PaymentProvider,
} from '@balance/schema';
import { BottomSheet } from '../../components/BottomSheet';
import { FieldRow } from '../../components/FieldRow';
import { HandleLabel, HandleTile } from '../../components/HandleLabel';
import { AddRow, List, OpenRow, PlainRows, Row, Rows } from '../../components/Card';
import { Icon, WarningIcon, type IconProps } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { useTask } from '../../components/useTask';
import { notSaved } from '../../components/useSubmit';
import { saveHandles } from '../../features/settlements/actions';
import { handleKey, shownValue } from '../../features/settlements/handle-text';
import { t } from '../../i18n';
import '../../styles/details-card.css';
import { UseForRows } from './UseForRows';

const h = t.members.handles;
const u = t.members.ukBank;

/**
 * The handles after one change: `next` in place of the handle at `index` (-1: added), or none.
 * A pasted IBAN replaces the unnamed IBAN. Kept in provider order, saved order within a kind.
 */
function changed(
  handles: readonly PaymentHandle[],
  index: number,
  next: PaymentHandle | null,
  extra?: PaymentHandle,
): PaymentHandle[] {
  const kept = handles.filter(
    (x, i) => i !== index && !(extra !== undefined && x.provider === extra.provider && !x.label),
  );
  const all = [...kept, ...(next === null ? [] : [next]), ...(extra === undefined ? [] : [extra])];
  return PROVIDER_ORDER.flatMap((p) => all.filter((x) => x.provider === p));
}

/** Its own name, and the category it is for ('' for any payment). The picker offers only ids. */
function named(handle: PaymentHandle, label: string, useFor: string): PaymentHandle {
  if (label !== '') handle.label = label;
  const id = CategoryId.safeParse(useFor);
  return id.success ? { ...handle, use_for: id.data } : handle;
}

const cleanLabel = (label: string) => label.replace(/\s+/g, ' ').trim();

type BankProblem = 'label' | 'name' | 'sortCode' | 'account';

interface Draft {
  provider: PaymentProvider | null;
  value: string;
  /** A UK bank account is a card of boxes; an IBAN pasted with it is saved beside it. */
  bank: UkBankDetails & { label: string; useFor: string };
  pastedIban: string | null;
  /** A category id, or '' for any payment. */
  useFor: string;
  nick: string;
}

interface Problems {
  value: string | null;
  bank: BankProblem | null;
  nickTaken: boolean;
}

const NO_PROBLEMS: Problems = { value: null, bank: null, nickTaken: false };

/** Checks the typed detail of `member`'s handle `index`. `focus`: the id suffix of the box to point at. */
function checkDraft(
  draft: Draft,
  provider: PaymentProvider,
  member: MemberRecord,
  index: number,
): {
  problems: Problems;
  focus: string | null;
  ready: { next: PaymentHandle; extra?: PaymentHandle } | null;
} {
  // The names of the member's other details of this kind ('' for none).
  const taken = member.data.payment_handles
    .filter((x, i) => x.provider === provider && i !== index)
    .map((x) => x.label ?? '');
  if (provider === 'uk_bank') {
    const { bank } = draft;
    const label = cleanLabel(bank.label);
    const result = ukBankValue(bank);
    const field: BankProblem | null = taken.includes(label)
      ? 'label'
      : result.ok
        ? null
        : result.field;
    if (field !== null || !result.ok) {
      return { problems: { ...NO_PROBLEMS, bank: field }, focus: `-${field}`, ready: null };
    }
    const iban = draft.pastedIban === null ? null : normalizeHandle('iban', draft.pastedIban);
    const next = named({ provider: 'uk_bank', value: result.value }, label, bank.useFor);
    const extra: PaymentHandle | undefined =
      iban?.ok === true ? { provider: 'iban', value: iban.value } : undefined;
    return { problems: NO_PROBLEMS, focus: null, ready: { next, extra } };
  }
  const result = normalizeHandle(provider, draft.value);
  if (!result.ok) {
    const e = h.errors;
    let value: string = provider === 'iban' ? e.iban : e.invalid;
    if (result.reason === 'too_long') value = e.too_long(MAX_PAYMENT_HANDLE_LENGTH);
    if (result.reason === 'empty') value = e.empty;
    return { problems: { ...NO_PROBLEMS, value }, focus: '', ready: null };
  }
  const label = cleanLabel(draft.nick);
  if (taken.includes(label)) {
    return { problems: { ...NO_PROBLEMS, nickTaken: true }, focus: '-label', ready: null };
  }
  const next = named({ provider, value: result.value }, label, draft.useFor);
  return { problems: NO_PROBLEMS, focus: null, ready: { next } };
}

/** A saved detail's sheet starts with it; a new bank account with the member's name. */
function startDraft(saved: PaymentHandle | undefined, memberName: string): Draft {
  return {
    provider: saved?.provider ?? null,
    value: saved?.value ?? '',
    bank: {
      ...((saved && readUkBank(saved.value)) ?? {
        name: memberName,
        sortCode: '',
        account: '',
      }),
      label: saved?.label ?? '',
      useFor: saved?.use_for ?? '',
    },
    pastedIban: null,
    useFor: saved?.use_for ?? '',
    nick: saved?.label ?? '',
  };
}

/** null: closed; 'pick': it asks which kind to add; a number: that saved detail. */
type Editing = number | 'pick' | null;

/**
 * Payment details of one member (F11-A1, D22, board MemberDetail): a row per saved detail and
 * "Add a payment detail", each opening a sheet. A member may keep several of a kind, each named.
 * `locked`: linked to another person's account (D52), shown but only that person can change it.
 */
export function PaymentHandles(props: {
  groupId: string;
  /** The member this device is. */
  authorId: string;
  member: MemberRecord;
  locked?: boolean;
}) {
  const { groupId, authorId, member, locked = false } = props;
  const [editing, setEditing] = useState<Editing>(null);
  const [note, setNote] = useState<'saved' | 'failed' | null>(null);
  // The public demo group takes no payment details (D36): a stranger's details are a scam risk.
  const demo = useIsDemoGroup();
  const saved = member.data.payment_handles;
  const fixed = locked || demo;
  const choices = saved.length >= MAX_PAYMENT_HANDLES ? [] : PROVIDER_ORDER;

  async function save(index: number, next: PaymentHandle | null, extra?: PaymentHandle) {
    setNote(null);
    try {
      const all = changed(saved, index, next, extra);
      await saveHandles({ groupId, memberId: authorId }, member, all);
      setNote('saved');
    } catch {
      setNote('failed');
    }
    setEditing(null);
  }

  return (
    <>
      <List id="handles-title" title={h.heading}>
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
                lead={<HandleTile provider={x.provider} />}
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
      </List>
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

/** One payment detail: which kind (for a new one), then its value with an example; Remove. */
function HandleSheet({ member, other, index, choices, onSave, onClose }: HandleSheetProps) {
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(onClose, false);
  const saved = index < 0 ? undefined : member.data.payment_handles[index];
  const [draft, setDraft] = useState(() => startDraft(saved, member.data.name));
  const [problems, setProblems] = useState<Problems>(NO_PROBLEMS);
  // Another member's details: the step waiting for "Yes, change them".
  const [confirming, setConfirming] = useState<'save' | 'remove' | null>(null);
  // The sheet closes once the change is saved (or failed: the card says so), so it stays busy.
  const saving = useTask(notSaved);
  const busy = saving.state.kind !== 'idle';
  const form = useRef<HTMLFormElement>(null);
  const { provider } = draft;
  const field = `handle-${provider ?? ''}`;
  /** A typed change: a question to confirm waits for the change to be saved again. */
  const edit = (change: Partial<Draft>) => {
    setDraft((x) => ({ ...x, ...change }));
    setConfirming(null);
  };

  function submit(remove: boolean) {
    if (provider === null) return;
    const result = remove ? null : checkDraft(draft, provider, member, index);
    if (result !== null) {
      setProblems(result.problems);
      const box =
        result.focus === null ? null : form.current?.elements.namedItem(field + result.focus);
      if (box instanceof HTMLElement) box.focus();
      if (result.ready === null) return;
    }
    if (other && confirming === null) return setConfirming(remove ? 'remove' : 'save');
    saving.run(() => onSave(index, result?.ready?.next ?? null, result?.ready?.extra));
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
        <PlainRows>
          {choices.map((p) => (
            <OpenRow
              key={p}
              lead={<HandleTile provider={p} />}
              label={h.fields[p]}
              onClick={() => setDraft((x) => ({ ...x, provider: p }))}
            />
          ))}
        </PlainRows>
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
              draft={draft}
              problem={problems.bank}
              onEdit={edit}
              onIban={(pastedIban) => setDraft((x) => ({ ...x, pastedIban }))}
            />
          ) : (
            <ValueFields
              id={field}
              provider={provider}
              draft={draft}
              problems={problems}
              onEdit={edit}
            />
          )}
          {confirming === null ? null : <p role="alert">{h.otherQuestion(member.data.name)}</p>}
          <div className="button-row">
            {saved === undefined || confirming !== null ? null : (
              <button
                type="button"
                className="button button--secondary"
                disabled={busy}
                onClick={() => submit(true)}
              >
                {t.common.remove}
              </button>
            )}
            {confirming === null ? (
              <button type="submit" className="button" disabled={busy}>
                {h.save}
              </button>
            ) : (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => submit(confirming === 'remove')}
              >
                {h.otherConfirm}
              </button>
            )}
          </div>
        </form>
      )}
    </BottomSheet>
  );
}

/** The one box of a detail, with its example and error, then its name and category. */
function ValueFields(props: {
  id: string;
  provider: Exclude<PaymentProvider, 'uk_bank'>;
  draft: Draft;
  problems: Problems;
  onEdit: (change: Partial<Draft>) => void;
}) {
  const { id: field, provider, draft, problems, onEdit: edit } = props;
  const { nickTaken } = problems;
  return (
    <>
      <div className="field">
        {/* The sheet's title already names the kind. */}
        <label className="sr-only" htmlFor={field}>
          {h.fields[provider]}
        </label>
        <input
          id={field}
          className="input"
          value={draft.value}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          maxLength={MAX_PAYMENT_HANDLE_LENGTH}
          onChange={(e) => edit({ value: e.target.value })}
          aria-invalid={problems.value ? true : undefined}
          aria-describedby={`${field}-hint${problems.value ? ` ${field}-error` : ''}`}
        />
        <p id={`${field}-hint`} className="field__hint">
          {h.examples[provider]}
        </p>
        {problems.value ? (
          <p id={`${field}-error`} className="field__error">
            {problems.value}
          </p>
        ) : null}
      </div>
      <div className="split-card">
        <Rows>
          <FieldRow
            id={`${field}-label`}
            label={h.label}
            value={draft.nick}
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
      {nickTaken ? (
        <p id={`${field}-label-error`} className="field__error">
          {h.labelTaken}
        </p>
      ) : null}
    </>
  );
}

/** Paste bank details: a clipboard (Lucide "clipboard-paste", ISC). */
function PasteIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M15 2H9a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1Z" />
      <path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M16 4h2a2 2 0 0 1 2 2v2M11 14h10" />
      <path d="m17 10 4 4-4 4" />
    </Icon>
  );
}

const BANK_PARTS = ['name', 'sortCode', 'account'] as const;
const BANK_PLACEHOLDERS = { name: '', sortCode: '00-00-00', account: '00000000' };

/**
 * One UK bank account in one card: its own name (Energy), account name, sort code, number, and
 * the category it is for. "Paste details from your bank app", or pasting into any box, fills
 * every box the shared text names.
 */
function UkBankFields(props: {
  id: string;
  draft: Draft;
  problem: BankProblem | null;
  onEdit: (change: Partial<Draft>) => void;
  /** An IBAN found in pasted details, to save beside the account. */
  onIban: (iban: string) => void;
}) {
  const { id, problem } = props;
  const form = props.draft.bank;
  const onChange = (bank: Draft['bank']) => props.onEdit({ bank });
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  /** Fills every box the pasted text names; false when it named none. */
  function fill(text: string): boolean {
    const found = parseBankDetails(text);
    if (found === null) return false;
    onChange({
      ...form,
      name: found.name ?? form.name,
      sortCode: found.sortCode ?? form.sortCode,
      account: found.account ?? form.account,
    });
    if (found.iban !== undefined) props.onIban(found.iban);
    setPasteNote(null);
    return true;
  }
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (fill(e.clipboardData.getData('text'))) e.preventDefault();
  };
  const pasteButton = () => {
    navigator.clipboard
      .readText()
      .then((text) => {
        if (!fill(text)) setPasteNote(u.pasteNone);
      })
      .catch(() => setPasteNote(u.pasteDenied));
  };
  const describe = (key: BankProblem) => `${id}-hint${problem === key ? ` ${id}-error` : ''}`;
  return (
    <>
      <div className="split-card">
        <Rows>
          <FieldRow
            id={`${id}-label`}
            label={h.label}
            value={form.label}
            placeholder={h.labelHint}
            autoComplete="off"
            aria-invalid={problem === 'label' ? true : undefined}
            aria-describedby={describe('label')}
            onChange={(e) => onChange({ ...form, label: e.target.value })}
          />
          {BANK_PARTS.map((key) => (
            <FieldRow
              key={key}
              id={`${id}-${key}`}
              label={u[key]}
              value={form[key]}
              autoComplete="off"
              spellCheck={false}
              autoFocus={key === 'sortCode' && form.sortCode === ''}
              inputMode={key === 'name' ? 'text' : 'numeric'}
              placeholder={BANK_PLACEHOLDERS[key]}
              aria-invalid={problem === key ? true : undefined}
              aria-describedby={describe(key)}
              onPaste={paste}
              onChange={(e) => onChange({ ...form, [key]: e.target.value })}
            />
          ))}
          <UseForRows
            id={`${id}-use-for`}
            value={form.useFor}
            onChange={(useFor) => onChange({ ...form, useFor })}
          />
          <li className="split-line">
            <AddRow Icon={PasteIcon} label={u.paste} onClick={pasteButton} />
          </li>
        </Rows>
      </div>
      <p id={`${id}-hint`} className="field__hint" role="status">
        {pasteNote ?? u.pasteHint}
      </p>
      {problem === null ? null : (
        <p id={`${id}-error`} className="field__error">
          {problem === 'label' ? h.labelTaken : u.errors[problem]}
        </p>
      )}
      {props.draft.pastedIban === null ? null : <p className="field__hint">{u.ibanToo}</p>}
    </>
  );
}
