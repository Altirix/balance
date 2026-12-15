import { useId, useState } from 'react';
import { PROVIDER_ORDER, normalizeHandle, type MemberRecord } from '@balance/core';
import {
  MAX_PAYMENT_HANDLE_LENGTH,
  type PaymentHandle,
  type PaymentProvider,
} from '@balance/schema';
import { BottomSheet } from '../../components/BottomSheet';
import { AddRow, Card, OpenRow, Row, Rows } from '../../components/Card';
import { WarningIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { saveHandles } from '../../features/settlements/actions';
import { t } from '../../i18n';
import '../../styles/details-card.css';

/** The message under the field, or null when the typed value is fine. */
function problemOf(provider: PaymentProvider, raw: string): string | null {
  const e = t.pay.handles.errors;
  const result = normalizeHandle(provider, raw);
  if (result.ok) return null;
  if (result.reason === 'too_long') return e.too_long(MAX_PAYMENT_HANDLE_LENGTH);
  if (result.reason === 'empty') return e.empty;
  return provider === 'iban' ? e.iban : e.invalid;
}

/** The handles with `provider` set to `value`, or removed when `value` is null, in provider order. */
function withHandle(
  handles: readonly PaymentHandle[],
  provider: PaymentProvider,
  value: string | null,
): PaymentHandle[] {
  const others = handles.filter((h) => h.provider !== provider);
  const next = value === null ? others : [...others, { provider, value }];
  return PROVIDER_ORDER.flatMap((p) => next.filter((h) => h.provider === p));
}

interface PaymentHandlesProps {
  groupId: string;
  /** The member this device is. */
  authorId: string;
  member: MemberRecord;
  /** Linked to another person's account (D52): shown, but only that person can change it. */
  locked?: boolean;
}

/**
 * Payment details of one member (F11-A1, D22, board MemberDetail): a row per saved detail and
 * "Add a payment detail". A row or the add row opens a sheet that edits one detail.
 */
export function PaymentHandles({ groupId, authorId, member, locked = false }: PaymentHandlesProps) {
  const h = t.pay.handles;
  // null: the sheet is closed; 'pick': it asks which kind to add.
  const [editing, setEditing] = useState<PaymentProvider | 'pick' | null>(null);
  const [note, setNote] = useState<'saved' | 'failed' | null>(null);
  // The public demo group takes no payment details (D36): a stranger's details are a scam risk.
  const demo = useIsDemoGroup();
  const saved = member.data.payment_handles;
  const fixed = locked || demo;
  const unused = PROVIDER_ORDER.filter((p) => !saved.some((x) => x.provider === p));

  async function save(provider: PaymentProvider, value: string | null) {
    setNote(null);
    try {
      await saveHandles(
        { groupId, memberId: authorId },
        member,
        withHandle(saved, provider, value),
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
          {saved.map((x) =>
            fixed ? (
              <Row key={x.provider} label={h.fields[x.provider]}>
                <span className="details-card__value" translate="no">
                  {x.value}
                </span>
              </Row>
            ) : (
              <OpenRow
                key={x.provider}
                label={h.fields[x.provider]}
                sub={<span translate="no">{x.value}</span>}
                onClick={() => setEditing(x.provider)}
              />
            ),
          )}
          {fixed && saved.length === 0 ? <Row label={h.noneLocked} /> : null}
          {fixed || unused.length === 0 ? null : (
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
          start={editing}
          choices={unused}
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
  /** The saved detail to change, or 'pick' to choose the kind of a new one first. */
  start: PaymentProvider | 'pick';
  choices: readonly PaymentProvider[];
  onSave: (provider: PaymentProvider, value: string | null) => Promise<void>;
  onClose: () => void;
}

/** One payment detail: which kind (for a new one), then its value with an example; Remove. */
function HandleSheet({ member, other, start, choices, onSave, onClose }: HandleSheetProps) {
  const h = t.pay.handles;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLButtonElement>(onClose, false);
  const [provider, setProvider] = useState(start === 'pick' ? null : start);
  const savedValue = member.data.payment_handles.find((x) => x.provider === provider)?.value;
  const [value, setValue] = useState(savedValue ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  // Another member's details: the step waiting for "Yes, change them".
  const [confirming, setConfirming] = useState<'save' | 'remove' | null>(null);
  const [busy, setBusy] = useState(false);
  const field = `handle-${provider ?? ''}`;

  async function submit(remove: boolean) {
    if (provider === null) return;
    const result = remove ? null : normalizeHandle(provider, value);
    const found = remove ? null : problemOf(provider, value);
    setProblem(found);
    if (found !== null) {
      document.getElementById(field)?.focus();
      return;
    }
    if (other && confirming === null) {
      setConfirming(remove ? 'remove' : 'save');
      return;
    }
    setBusy(true);
    await onSave(provider, result?.ok === true ? result.value : null);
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
              {choices.map((p) => (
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
          <div className="field">
            {/* The sheet's title already names the kind. */}
            <label className="sr-only" htmlFor={field}>
              {h.fields[provider]}
            </label>
            <input
              id={field}
              className="input"
              value={value}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              maxLength={MAX_PAYMENT_HANDLE_LENGTH}
              onChange={(e) => {
                setValue(e.target.value);
                setConfirming(null);
              }}
              aria-invalid={problem ? true : undefined}
              aria-describedby={`${field}-hint${problem ? ` ${field}-error` : ''}`}
            />
            <p id={`${field}-hint`} className="field__hint">
              {h.examples[provider]}
            </p>
            {problem ? (
              <p id={`${field}-error`} className="field__error">
                {problem}
              </p>
            ) : null}
          </div>
          {confirming === null ? null : <p role="alert">{h.otherQuestion(member.data.name)}</p>}
          <div className="button-row">
            {savedValue === undefined || confirming !== null ? null : (
              <button
                type="button"
                className="button button--secondary"
                disabled={busy}
                onClick={() => void submit(true)}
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
                onClick={() => void submit(confirming === 'remove')}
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
