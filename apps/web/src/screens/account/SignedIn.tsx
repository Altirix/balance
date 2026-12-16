import { useEffect, useState } from 'react';
import type { AccountResponse } from '@balance/schema';
import {
  accountProblem,
  addPasskey,
  deleteAccount,
  readAccount,
  removePasskey,
  renewRecovery,
  signOut,
  type AccountProblem,
} from '../../features/account/flows';
import { t } from '../../i18n';
import { AccountRow } from './AccountRow';
import { problemText } from './problem';
import type { AccountView } from './views';

interface SignedInProps {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
  onView: (view: AccountView) => void;
}

type Run = (step: () => Promise<void>) => Promise<void>;

/** The account screen of a signed-in device: passkeys, devices, recovery code, sign out. */
export function SignedIn({ onCode, onView }: SignedInProps) {
  const a = t.account;
  const [account, setAccount] = useState<AccountResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AccountProblem | null>(null);

  const run: Run = async (step) => {
    setBusy(true);
    setProblem(null);
    try {
      await step();
    } catch (error) {
      setProblem(accountProblem(error));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void run(async () => setAccount(await readAccount()));
  }, []);

  return (
    <>
      {problem === null ? null : (
        <p role="alert" className="notice notice--error">
          {problemText(problem)}
        </p>
      )}
      {account === null ? null : (
        <Passkeys account={account} busy={busy} run={run} onAccount={setAccount} />
      )}
      <AddDevice busy={busy} onView={onView} />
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
      <DeleteAccount busy={busy} run={run} />
    </>
  );
}

function Passkeys({
  account,
  busy,
  run,
  onAccount,
}: {
  account: AccountResponse;
  busy: boolean;
  run: Run;
  onAccount: (next: AccountResponse) => void;
}) {
  const p = t.account.passkeys;
  const only = account.passkeys.length <= 1;
  return (
    <section className="member-card" aria-labelledby="passkeys-title">
      <h2 id="passkeys-title">{p.heading}</h2>
      <ul className="card__rows">
        {account.passkeys.map((key) => (
          <li key={key.id} className="card__row account-passkey">
            <span className="account-passkey__text">
              <strong>{key.label}</strong>
              <span className="field__hint">
                {p.added(key.created_on)} · {p.lastUsed(key.last_used_on)}
              </span>
            </span>
            {only ? null : (
              <button
                type="button"
                className="button button--secondary"
                disabled={busy}
                aria-label={p.removeLabel(key.label)}
                onClick={() => void run(async () => onAccount(await removePasskey(key.id)))}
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
        onClick={() => void run(async () => onAccount(await addPasskey(t.common.thisDevice)))}
      >
        {p.add}
      </button>
    </section>
  );
}

/** "Add a device" (D52): show a code for the new device, or scan the code it shows. */
function AddDevice({ busy, onView }: { busy: boolean; onView: (view: AccountView) => void }) {
  const d = t.account.device;
  return (
    <section aria-labelledby="device-title" className="stack">
      <h2 id="device-title" className="more__heading">
        {t.common.addADevice}
      </h2>
      <ul className="account-rows">
        <AccountRow
          label={d.show}
          hint={d.showHintSignedIn}
          disabled={busy}
          onClick={() => onView({ kind: 'show' })}
        />
        <AccountRow
          label={t.common.scanACode}
          hint={d.scanHintSignedIn}
          disabled={busy}
          onClick={() => onView({ kind: 'scan' })}
        />
      </ul>
    </section>
  );
}

function DeleteAccount({ busy, run }: { busy: boolean; run: Run }) {
  const r = t.account.remove;
  const [asking, setAsking] = useState(false);
  return (
    <section className="member-card" aria-labelledby="delete-account-title">
      <h2 id="delete-account-title">{t.common.deleteAccount}</h2>
      <p className="field__hint">{r.hint}</p>
      {asking ? (
        <div role="alert" className="stack">
          <p>{r.confirm}</p>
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
              {r.yes}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="button button--danger" onClick={() => setAsking(true)}>
          {t.common.deleteAccount}
        </button>
      )}
    </section>
  );
}
