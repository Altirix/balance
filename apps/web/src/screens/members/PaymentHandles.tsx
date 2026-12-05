import { useState, type FormEvent } from 'react';
import { PROVIDER_ORDER, type MemberRecord } from '@balance/core';
import type { PaymentProvider } from '@balance/schema';
import { MAX_PAYMENT_HANDLE_LENGTH } from '@balance/schema';
import {
  checkHandles,
  handleValues,
  saveHandles,
  type HandleProblem,
} from '../../features/pay/handles';
import { t } from '../../i18n';

interface PaymentHandlesProps {
  groupId: string;
  /** The member this device is. */
  authorId: string;
  member: MemberRecord;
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
export function PaymentHandles({ groupId, authorId, member }: PaymentHandlesProps) {
  const h = t.pay.handles;
  const [values, setValues] = useState(() => handleValues(member.data.payment_handles));
  const [problems, setProblems] = useState<Partial<Record<PaymentProvider, HandleProblem>>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent) {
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

  return (
    <form
      className="stack"
      noValidate
      aria-labelledby="handles-title"
      onSubmit={(e) => void submit(e)}
    >
      <h2 id="handles-title">{h.heading}</h2>
      <p className="field__hint">{h.hint}</p>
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
      <button type="submit" className="button button--secondary" disabled={busy}>
        {h.save}
      </button>
    </form>
  );
}
