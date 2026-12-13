import { useState, type FormEvent } from 'react';
import { MAX_PASSKEY_LABEL_LENGTH } from '@balance/schema';
import {
  accountProblem,
  claimPair,
  createAccount,
  recover,
  signIn,
  type AccountProblem,
} from '../../features/account/flows';
import { clearPair, pendingPair } from '../../features/account/pending';
import { t } from '../../i18n';
import { problemText } from './problem';

interface SignedOutProps {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
}

/** The account screen of a device that is not signed in: pair, create, sign in, or recover. */
export function SignedOut({ onCode }: SignedOutProps) {
  const a = t.account;
  const pair = pendingPair.use();
  const [label, setLabel] = useState<string>(a.create.labelDefault);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AccountProblem | null>(null);

  async function run(step: () => Promise<void>) {
    setBusy(true);
    setProblem(null);
    try {
      await step();
    } catch (error) {
      setProblem(accountProblem(error));
    } finally {
      setBusy(false);
    }
  }

  const create = (event: FormEvent) => {
    event.preventDefault();
    const name = label.trim() || a.create.labelDefault;
    void run(async () => onCode((await createAccount(name)).recoveryCode));
  };

  const usePair = (value: string) =>
    run(async () => {
      try {
        await claimPair(value);
      } finally {
        // A pairing code works once: used or refused, it is gone.
        await clearPair();
      }
    });

  return (
    <>
      <p>{a.intro}</p>
      <p className="field__hint">{a.noEmail}</p>
      {problem === null ? null : (
        <p role="alert" className="notice notice--error">
          {problem === 'code' && pair !== null ? a.pair.expired : problemText(problem)}
        </p>
      )}

      {pair === null ? null : (
        <section className="member-card" aria-labelledby="pair-title">
          <h2 id="pair-title">{a.pair.heading}</h2>
          <p className="field__hint">{a.pair.hint}</p>
          <div className="button-row">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void usePair(pair)}
            >
              {a.pair.submit}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void clearPair()}
            >
              {a.pair.dismiss}
            </button>
          </div>
        </section>
      )}

      <section className="member-card" aria-labelledby="sign-in-title">
        <h2 id="sign-in-title">{a.signIn.heading}</h2>
        <p className="field__hint">{a.signIn.hint}</p>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => void run(async () => void (await signIn()))}
        >
          {busy ? a.working : a.signIn.submit}
        </button>
      </section>

      <form className="member-card" onSubmit={create} noValidate aria-labelledby="create-title">
        <h2 id="create-title">{a.create.heading}</h2>
        <div className="field">
          <label className="field__label" htmlFor="passkey-label">
            {a.create.label}
          </label>
          <input
            id="passkey-label"
            className="input"
            value={label}
            maxLength={MAX_PASSKEY_LABEL_LENGTH}
            autoComplete="off"
            onChange={(e) => setLabel(e.target.value)}
            aria-describedby="passkey-label-hint"
          />
          <p id="passkey-label-hint" className="field__hint">
            {a.create.labelHint}
          </p>
        </div>
        <button type="submit" className="button button--secondary" disabled={busy}>
          {a.create.submit}
        </button>
      </form>

      <RecoverForm
        busy={busy}
        onSubmit={(code) => void run(async () => onCode((await recover(code)).recoveryCode))}
      />
    </>
  );
}

/** The recovery code form. */
function RecoverForm({ busy, onSubmit }: { busy: boolean; onSubmit: (code: string) => void }) {
  const a = t.account;
  const [code, setCode] = useState('');
  return (
    <form
      className="member-card"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(code);
      }}
      noValidate
      aria-labelledby="recover-title"
    >
      <h2 id="recover-title">{a.recover.heading}</h2>
      <div className="field">
        <label className="field__label" htmlFor="recovery-field">
          {a.recover.label}
        </label>
        <input
          id="recovery-field"
          className="input"
          value={code}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(e) => setCode(e.target.value)}
          aria-describedby="recovery-hint"
        />
        <p id="recovery-hint" className="field__hint">
          {a.recover.hint}
        </p>
      </div>
      <button type="submit" className="button button--secondary" disabled={busy}>
        {a.recover.submit}
      </button>
    </form>
  );
}
