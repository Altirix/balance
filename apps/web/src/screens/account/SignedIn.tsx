import { useEffect, useState } from 'react';
import type { AccountResponse } from '@balance/schema';
import {
  addPasskey,
  deleteAccount,
  readAccount,
  removePasskey,
  renewRecovery,
  signOut,
} from '../../features/account/account';
import { t } from '../../i18n';
import { AccountRows, useStep, type AccountView } from './parts';

interface SignedInProps {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
  onView: (view: AccountView) => void;
}

/** The account screen of a signed-in device: passkeys, devices, recovery code, sign out, delete. */
export function SignedIn({ onCode, onView }: SignedInProps) {
  const a = t.account;
  const d = a.device;
  const [account, setAccount] = useState<AccountResponse | null>(null);
  const [asking, setAsking] = useState(false);
  const { busy, run, alert } = useStep();

  useEffect(() => {
    void run(async () => setAccount(await readAccount()));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once when the view opens
  }, []);

  return (
    <>
      {alert}
      {account === null ? null : (
        <section className="member-card" aria-labelledby="passkeys-title">
          <h2 id="passkeys-title">{a.passkeys.heading}</h2>
          <ul className="card__rows">
            {account.passkeys.map((key) => (
              <li key={key.id} className="card__row account-passkey">
                <span className="account-passkey__text">
                  <strong>{key.label}</strong>
                  <span className="field__hint">
                    {a.passkeys.added(key.created_on)} · {a.passkeys.lastUsed(key.last_used_on)}
                  </span>
                </span>
                {account.passkeys.length <= 1 ? null : (
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy}
                    aria-label={a.passkeys.removeLabel(key.label)}
                    onClick={() => void run(async () => setAccount(await removePasskey(key.id)))}
                  >
                    {t.common.remove}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="button button--secondary"
            disabled={busy}
            onClick={() => void run(async () => setAccount(await addPasskey(t.common.thisDevice)))}
          >
            {a.passkeys.add}
          </button>
        </section>
      )}
      <section aria-labelledby="device-title" className="stack">
        <h2 id="device-title" className="more__heading">
          {t.common.addADevice}
        </h2>
        <AccountRows
          rows={[
            { label: d.show, hint: d.showHintSignedIn, onClick: () => onView({ kind: 'show' }) },
            {
              label: t.common.scanACode,
              hint: d.scanHintSignedIn,
              onClick: () => onView({ kind: 'scan' }),
            },
          ].map((row) => ({ ...row, disabled: busy }))}
        />
      </section>
      <section className="member-card" aria-labelledby="renew-title">
        <h2 id="renew-title">{t.common.recoveryCode}</h2>
        <p className="field__hint">{a.recovery.renewHint}</p>
        <button
          type="button"
          className="button button--secondary"
          disabled={busy}
          onClick={() => void run(async () => onCode(await renewRecovery()))}
        >
          {a.recovery.renew}
        </button>
      </section>
      <button
        type="button"
        className="button button--secondary"
        disabled={busy}
        onClick={() => void run(signOut)}
      >
        {a.signOut}
      </button>
      <section className="member-card" aria-labelledby="delete-account-title">
        <h2 id="delete-account-title">{t.common.deleteAccount}</h2>
        <p className="field__hint">{a.remove.hint}</p>
        {asking ? (
          <div role="alert" className="stack">
            <p>{a.remove.confirm}</p>
            <div className="button-row">
              <button
                type="button"
                className="button button--secondary"
                onClick={() => setAsking(false)}
              >
                {t.common.keepIt}
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={busy}
                onClick={() => void run(deleteAccount)}
              >
                {a.remove.yes}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="button button--danger" onClick={() => setAsking(true)}>
            {t.common.deleteAccount}
          </button>
        )}
      </section>
    </>
  );
}
