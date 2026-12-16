import { useEffect, useState } from 'react';
import { approveDeviceCodeCall, peekDeviceCodeCall } from '../../api/accounts';
import { matchCode } from '../../features/account/device-code';
import { accountProblem } from '../../features/account/flows';
import { t } from '../../i18n';
import { problemText } from './problem';

interface ApproveDeviceProps {
  code: string;
  /** Approved, refused, or gone: back to the account. `message` says what happened. */
  onDone: (message: string | null) => void;
}

/**
 * A signed-in device approves a new device (D52). It shows the match code and the name the new
 * device gave, so the person checks it is the device in their hand.
 */
export function ApproveDevice({ code, onDone }: ApproveDeviceProps) {
  const a = t.account.approve;
  const [label, setLabel] = useState<string | null>(null);
  const [match, setMatch] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void matchCode(code).then(setMatch);
    peekDeviceCodeCall(code)
      .then((info) => setLabel(info.label))
      .catch((err: unknown) =>
        setError(accountProblem(err) === 'code' ? a.gone : problemText(accountProblem(err))),
      );
  }, [code, a.gone]);

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      await approveDeviceCodeCall(code);
      onDone(a.done(label ?? ''));
    } catch (err) {
      setError(accountProblem(err) === 'code' ? a.gone : problemText(accountProblem(err)));
      setBusy(false);
    }
  }

  return (
    <>
      <h2>{a.heading}</h2>
      <p className="field__hint">{a.hint}</p>
      <dl className="member-card card__rows">
        <div className="card__row account-approve__row">
          <dt>{t.account.device.matchCode}</dt>
          <dd className="account-match__code" translate="no">
            {match}
          </dd>
        </div>
        <div className="card__row account-approve__row">
          <dt>{a.device}</dt>
          <dd>{label}</dd>
        </div>
      </dl>
      <p className="field__hint">{a.check}</p>
      {error === null ? null : (
        <p role="alert" className="notice notice--error">
          {error}
        </p>
      )}
      <div className="stack">
        <button
          type="button"
          className="button"
          disabled={busy || label === null}
          onClick={() => void approve()}
        >
          {a.yes}
        </button>
        <button type="button" className="button button--secondary" onClick={() => onDone(null)}>
          {a.no}
        </button>
      </div>
    </>
  );
}
