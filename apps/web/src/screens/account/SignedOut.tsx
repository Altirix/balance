import { useState, type FormEvent } from 'react';
import { MAX_PASSKEY_LABEL_LENGTH } from '@balance/schema';
import { claimPair, createAccount, recover, signIn } from '../../features/account/account';
import { clearPair, pendingPair } from '../../features/account/pending';
import { t } from '../../i18n';
import { AccountRows, useStep, type AccountView } from './parts';

interface SignedOutProps {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
  onView: (view: AccountView) => void;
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
  const { busy, run, alert } = useStep(pair === null ? null : a.pair.expired);

  const create = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => onCode(await createAccount(label.trim() || t.common.thisDevice)));
  };

  return (
    <>
      {alert}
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
        <AccountRows
          rows={[
            { label: a.signIn.submit, hint: a.signIn.hint, onClick: () => void run(signIn) },
            {
              label: t.common.scanACode,
              hint: a.device.scanHintSignedOut,
              onClick: () => onView({ kind: 'scan' }),
            },
            {
              label: a.device.show,
              hint: a.device.showHintSignedOut,
              onClick: () => onView({ kind: 'show' }),
            },
            {
              label: t.common.useYourRecoveryCode,
              hint: a.recover.openHint,
              onClick: () => onView({ kind: 'recover' }),
            },
          ].map((row, i) => ({ ...row, disabled: i === 0 && busy }))}
        />
      </section>
    </>
  );
}

/** The recovery code form. */
export function RecoverForm({ onCode }: { onCode: (code: string) => void }) {
  const a = t.account;
  const [code, setCode] = useState('');
  const { busy, run, alert } = useStep();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => onCode(await recover(code)));
  };
  return (
    <form className="member-card" onSubmit={submit} noValidate aria-labelledby="recover-title">
      <h2 id="recover-title">{t.common.useYourRecoveryCode}</h2>
      {alert}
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
