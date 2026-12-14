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
import { AccountRow } from './AccountRow';
import { problemText } from './problem';
import type { AccountView } from './views';

interface SignedOutProps {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
  onView: (view: AccountView) => void;
}

/** Runs one step, and keeps its problem for the screen. */
export function useStep() {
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
  return { busy, problem, run };
}

/** Signs in with a pairing code, which works once: used or refused, it is gone. */
export async function redeemPairCode(code: string): Promise<void> {
  try {
    await claimPair(code);
  } finally {
    await clearPair();
  }
}

/** The account screen of a device that is not signed in: create, or sign in another way. */
export function SignedOut({ onCode, onView }: SignedOutProps) {
  const a = t.account;
  const pair = pendingPair.use();
  const [label, setLabel] = useState<string>(t.common.thisDevice);
  const { busy, problem, run } = useStep();

  const create = (event: FormEvent) => {
    event.preventDefault();
    const name = label.trim() || t.common.thisDevice;
    void run(async () => onCode((await createAccount(name)).recoveryCode));
  };

  return (
    <>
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
              onClick={() => void run(() => redeemPairCode(pair))}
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

      <form className="member-card" onSubmit={create} noValidate aria-labelledby="create-title">
        <h2 id="create-title">{a.create.heading}</h2>
        <p className="field__hint">{a.intro}</p>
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
        <button type="submit" className="button" disabled={busy}>
          {a.create.submit}
        </button>
      </form>

      <section aria-labelledby="sign-in-title" className="stack">
        <h2 id="sign-in-title" className="more__heading">
          {a.signIn.heading}
        </h2>
        <ul className="account-rows">
          <AccountRow
            label={a.signIn.submit}
            hint={a.signIn.hint}
            disabled={busy}
            onClick={() => void run(async () => void (await signIn()))}
          />
          <AccountRow
            label={t.common.scanACode}
            hint={a.device.scanHintSignedOut}
            onClick={() => onView({ kind: 'scan' })}
          />
          <AccountRow
            label={a.device.show}
            hint={a.device.showHintSignedOut}
            onClick={() => onView({ kind: 'show' })}
          />
          <AccountRow
            label={t.common.useYourRecoveryCode}
            hint={a.recover.openHint}
            onClick={() => onView({ kind: 'recover' })}
          />
        </ul>
      </section>
    </>
  );
}

/** The recovery code form. */
export function RecoverForm({ onCode }: { onCode: (code: string) => void }) {
  const a = t.account;
  const [code, setCode] = useState('');
  const { busy, problem, run } = useStep();
  return (
    <form
      className="member-card"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => onCode((await recover(code)).recoveryCode));
      }}
      noValidate
      aria-labelledby="recover-title"
    >
      <h2 id="recover-title">{t.common.useYourRecoveryCode}</h2>
      {problem === null ? null : (
        <p role="alert" className="notice notice--error">
          {problemText(problem)}
        </p>
      )}
      <div className="field">
        <label className="field__label" htmlFor="recovery-field">
          {t.common.recoveryCode}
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
      <button type="submit" className="button" disabled={busy}>
        {a.recover.submit}
      </button>
    </form>
  );
}
