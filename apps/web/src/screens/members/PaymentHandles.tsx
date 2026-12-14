import { useState } from 'react';
import { PROVIDER_ORDER, normalizeHandle, type MemberRecord } from '@balance/core';
import {
  MAX_PAYMENT_HANDLE_LENGTH,
  type PaymentHandle,
  type PaymentProvider,
} from '@balance/schema';
import { WarningIcon } from '../../components/icons';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { saveHandles } from '../../features/settlements/actions';
import { t } from '../../i18n';

type Values = Record<PaymentProvider, string>;

/** Saved handles as one value per provider; a missing one is empty. */
function valuesOf(handles: readonly PaymentHandle[]): Values {
  const out = Object.fromEntries(PROVIDER_ORDER.map((p) => [p, ''])) as Values;
  for (const h of handles) out[h.provider] = h.value;
  return out;
}

/** The message under a field, or null when the typed value is fine or empty (removes it). */
function problemOf(provider: PaymentProvider, raw: string): string | null {
  const e = t.pay.handles.errors;
  const result = raw.trim() === '' ? null : normalizeHandle(provider, raw);
  if (result === null || result.ok) return null;
  if (result.reason === 'too_long') return e.too_long(MAX_PAYMENT_HANDLE_LENGTH);
  if (result.reason === 'empty') return e.empty;
  return provider === 'iban' ? e.iban : e.invalid;
}

interface PaymentHandlesProps {
  groupId: string;
  /** The member this device is. */
  authorId: string;
  member: MemberRecord;
  /** Linked to another person's account (D52): shown, but only that person can change it. */
  locked?: boolean;
}

/** Payment details of one member (F11-A1, D22): one field for each provider. */
export function PaymentHandles({ groupId, authorId, member, locked = false }: PaymentHandlesProps) {
  const h = t.pay.handles;
  const [values, setValues] = useState(() => valuesOf(member.data.payment_handles));
  const [problems, setProblems] = useState<(string | null)[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'saved' | 'failed' | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The public demo group takes no payment details (D36): a stranger's details are a scam risk.
  const demo = useIsDemoGroup();
  const other = authorId !== member.id;
  const saved = valuesOf(member.data.payment_handles);
  const changed = PROVIDER_ORDER.some((p) => values[p] !== saved[p]);

  async function submit(confirmed: boolean) {
    setNote(null);
    const found = PROVIDER_ORDER.map((p) => problemOf(p, values[p]));
    setProblems(found);
    const first = PROVIDER_ORDER.find((_, i) => found[i] !== null);
    if (first) {
      document.getElementById(`handle-${first}`)?.focus();
      return;
    }
    // Another member's details move money outside the app: ask once more (security review T2).
    if (other && !confirmed) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setBusy(true);
    const handles = PROVIDER_ORDER.flatMap((provider) => {
      const result =
        values[provider].trim() === '' ? null : normalizeHandle(provider, values[provider]);
      return result?.ok ? [{ provider, value: result.value }] : [];
    });
    try {
      await saveHandles({ groupId, memberId: authorId }, member, handles);
      setValues(valuesOf(handles));
      setNote('saved');
    } catch {
      setNote('failed');
    }
    setBusy(false);
  }

  if (locked || demo) {
    const set = PROVIDER_ORDER.filter((p) => saved[p] !== '');
    return (
      <section className="member-card" aria-labelledby="handles-title">
        <h2 id="handles-title">{h.heading}</h2>
        {demo && !locked ? (
          <DemoRefusal reason={t.demo.refused.paymentDetails} />
        ) : (
          <>
            <p className="field__hint">{t.account.member.other}</p>
            {set.length === 0 ? (
              <p className="field__hint">{h.noneLocked}</p>
            ) : (
              <dl className="card__rows">
                {set.map((p) => (
                  <div key={p} className="card__row">
                    <dt>{h.fields[p]}</dt>
                    <dd translate="no">{saved[p]}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )}
      </section>
    );
  }

  return (
    <form
      className="member-card"
      noValidate
      aria-labelledby="handles-title"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <h2 id="handles-title">{h.heading}</h2>
      <p className="field__hint">{h.hint}</p>
      {other && (changed || confirming) ? (
        <div className="notice notice--warning notice--icon">
          <WarningIcon className="notice__icon" />
          <p className="notice__body">
            <strong>{h.otherWarning(member.data.name)}</strong> {h.otherHint}
          </p>
        </div>
      ) : null}
      {PROVIDER_ORDER.map((provider, i) => {
        const id = `handle-${provider}`;
        const problem = problems[i];
        return (
          <div className="field" key={provider}>
            <label className="field__label" htmlFor={id}>
              {h.fields[provider]}
            </label>
            <input
              id={id}
              className="input"
              value={values[provider]}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={MAX_PAYMENT_HANDLE_LENGTH}
              onChange={(e) => {
                setValues({ ...values, [provider]: e.target.value });
                setNote(null);
                setConfirming(false);
              }}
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
      })}
      {note === 'failed' ? (
        <p role="alert" className="notice notice--error">
          {h.saveFailed}
        </p>
      ) : null}
      {note === 'saved' ? (
        <p role="status" className="notice">
          {h.saved}
        </p>
      ) : null}
      {confirming ? (
        <div role="alert" className="stack">
          <p>{h.otherQuestion(member.data.name)}</p>
          <div className="button-row">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setConfirming(false)}
            >
              {t.common.cancel}
            </button>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void submit(true)}
            >
              {h.otherConfirm}
            </button>
          </div>
        </div>
      ) : (
        <button type="submit" className="button" disabled={busy}>
          {h.save}
        </button>
      )}
    </form>
  );
}
