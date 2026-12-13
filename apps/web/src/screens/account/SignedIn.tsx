import { useEffect, useState } from 'react';
import type { AccountResponse } from '@balance/schema';
import { LinkPill } from '../../components/LinkPill';
import {
  accountProblem,
  addPasskey,
  deleteAccount,
  readAccount,
  removePasskey,
  renewRecovery,
  signOut,
  startPair,
  type AccountProblem,
} from '../../features/account/flows';
import { buildPairLink } from '../../features/account/pending';
import { t } from '../../i18n';
import { problemText } from './problem';
import { QrCode } from './QrCode';

interface SignedInProps {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
}

type Run = (step: () => Promise<void>) => Promise<void>;

/** The account screen of a signed-in device: passkeys, devices, recovery code, sign out. */
export function SignedIn({ onCode }: SignedInProps) {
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
      <AddDevice busy={busy} run={run} />
      <section className="member-card" aria-labelledby="renew-title">
        <h2 id="renew-title">{a.recovery.renewHeading}</h2>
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
                {p.remove}
              </button>
            )}
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="button button--secondary"
        disabled={busy}
        onClick={() =>
          void run(async () => onAccount(await addPasskey(t.account.create.labelDefault)))
        }
      >
        {p.add}
      </button>
    </section>
  );
}

/** "Add a device": a one-use pairing link for 5 minutes, as a QR code and as a link. */
function AddDevice({ busy, run }: { busy: boolean; run: Run }) {
  const d = t.account.device;
  const [link, setLink] = useState<string | null>(null);
  return (
    <section className="member-card" aria-labelledby="device-title">
      <h2 id="device-title">{d.heading}</h2>
      <p className="field__hint">{d.hint}</p>
      {link === null ? null : (
        <div className="stack account-pair">
          <QrCode value={link} label={d.qrLabel} />
          <LinkPill
            link={link}
            label={d.heading}
            copyLabel={d.copy}
            copied={t.account.copied}
            copyFailed={t.account.copyFailed}
          />
          <p className="field__hint">{d.afterHint}</p>
        </div>
      )}
      <button
        type="button"
        className="button button--secondary"
        disabled={busy}
        onClick={() => void run(async () => setLink(buildPairLink(await startPair())))}
      >
        {d.start}
      </button>
    </section>
  );
}

function DeleteAccount({ busy, run }: { busy: boolean; run: Run }) {
  const r = t.account.remove;
  const [asking, setAsking] = useState(false);
  return (
    <section className="member-card" aria-labelledby="delete-account-title">
      <h2 id="delete-account-title">{r.heading}</h2>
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
              {r.no}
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
          {r.button}
        </button>
      )}
    </section>
  );
}
