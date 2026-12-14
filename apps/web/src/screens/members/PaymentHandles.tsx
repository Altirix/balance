import { useState } from 'react';
import { PROVIDER_ORDER, type MemberRecord } from '@balance/core';
import type { PaymentProvider } from '@balance/schema';
import { MAX_PAYMENT_HANDLE_LENGTH } from '@balance/schema';
import {
  checkHandles,
  handleValues,
  saveHandles,
  type HandleProblem,
} from '../../features/pay/handles';
import { WarningIcon } from '../../components/icons';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { t } from '../../i18n';

interface PaymentHandlesProps {
  groupId: string;
  /** The member this device is. */
  authorId: string;
  member: MemberRecord;
  /** Linked to another person's account (D52): shown, but only that person can change it. */
  locked?: boolean;
}

function problemText(problem: HandleProblem): string {
  const e = t.pay.handles.errors;
  switch (problem) {
    case 'too_long':
      return e.too_long(MAX_PAYMENT_HANDLE_LENGTH);
    case 'iban':
      return e.iban;
    case 'empty':
      return e.empty;
    default:
      return e.invalid;
  }
}

/** Payment details of one member (F11-A1, D22): one field for each provider. */
export function PaymentHandles({ groupId, authorId, member, locked = false }: PaymentHandlesProps) {
  const h = t.pay.handles;
  const [values, setValues] = useState(() => handleValues(member.data.payment_handles));
  const [problems, setProblems] = useState<Partial<Record<PaymentProvider, HandleProblem>>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const other = authorId !== member.id;
  // The warning about someone else's details shows when a field has been changed, not before.
  const saved = handleValues(member.data.payment_handles);
  const changed = PROVIDER_ORDER.some((p) => values[p] !== saved[p]);
  // The public demo group takes no payment details (D36): a stranger's details are a scam risk.
  const demo = useIsDemoGroup();

  async function submit(event: { preventDefault(): void }, confirmed = false) {
    event.preventDefault();
    setDone(false);
    setFailed(false);
    const checked = checkHandles(values);
    if (!checked.ok) {
      setProblems(checked.problems);
      const first = PROVIDER_ORDER.find((p) => checked.problems[p] !== undefined);
      if (first) document.getElementById(`handle-${first}`)?.focus();
      return;
    }
    setProblems({});
    // Another member's details move money outside the app: ask once more (security review T2).
    if (other && !confirmed) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setBusy(true);
    try {
      await saveHandles({ groupId, memberId: authorId }, member, checked.handles);
      setValues(handleValues(checked.handles));
      setDone(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (locked) return <LockedHandles member={member} />;

  if (demo) {
    return (
      <section className="member-card" aria-labelledby="handles-title">
        <h2 id="handles-title">{h.heading}</h2>
        <DemoRefusal reason={t.demo.refused.paymentDetails} />
      </section>
    );
  }

  return (
    <form
      className="member-card"
      noValidate
      aria-labelledby="handles-title"
      onSubmit={(e) => void submit(e)}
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
      {PROVIDER_ORDER.map((provider) => {
        const problem = problems[provider];
        const id = `handle-${provider}`;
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
                setDone(false);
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
                {problemText(problem)}
              </p>
            ) : null}
          </div>
        );
      })}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {h.saveFailed}
        </p>
      ) : null}
      {done ? (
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
              onClick={(e) => void submit(e, true)}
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

/** Payment details of a member linked to another account (D52): read only. */
function LockedHandles({ member }: { member: MemberRecord }) {
  const h = t.pay.handles;
  const values = handleValues(member.data.payment_handles);
  const set = PROVIDER_ORDER.filter((p) => values[p] !== '');
  return (
    <section className="member-card" aria-labelledby="handles-title">
      <h2 id="handles-title">{h.heading}</h2>
      <p className="field__hint">{t.account.member.other}</p>
      {set.length === 0 ? (
        <p className="field__hint">{h.noneLocked}</p>
      ) : (
        <dl className="card__rows">
          {set.map((p) => (
            <div key={p} className="card__row">
              <dt>{h.fields[p]}</dt>
              <dd translate="no">{values[p]}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
