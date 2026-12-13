import { useEffect, useState } from 'react';
import {
  buildApproveLink,
  matchCode,
  offerDeviceCode,
  waitForApproval,
  type OfferedCode,
} from '../../features/account/device-code';
import { accountProblem, type AccountProblem } from '../../features/account/flows';
import { t } from '../../i18n';
import { CodeCard } from './CodeCard';
import { problemText } from './problem';

/**
 * A new device shows a device code and waits until a signed-in device approves it (D52). Then it
 * keeps its session, and the account screen turns to the signed-in view.
 */
export function ShowDeviceCode({ onScanInstead }: { onScanInstead: () => void }) {
  const d = t.account.device;
  const [offered, setOffered] = useState<OfferedCode | null>(null);
  const [match, setMatch] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [problem, setProblem] = useState<AccountProblem | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    setProblem(null);
    void (async () => {
      try {
        const next = await offerDeviceCode();
        if (stop.signal.aborted) return;
        setOffered(next);
        setMatch(await matchCode(next.code));
        await waitForApproval(next, { signal: stop.signal });
      } catch (error) {
        if (!stop.signal.aborted) setProblem(accountProblem(error));
      }
    })();
    return () => stop.abort();
  }, [round]);

  return (
    <>
      {problem === null ? null : (
        <p role="alert" className="notice notice--error">
          {problemText(problem)}
        </p>
      )}
      {offered === null ? null : (
        <CodeCard
          link={buildApproveLink(offered.code)}
          until={offered.until}
          hint={d.showDeviceHint}
          busy={false}
          onNewCode={() => setRound((r) => r + 1)}
        >
          {match === null ? null : (
            <p className="account-match">
              <span className="field__hint">{d.matchCode}</span>{' '}
              <strong className="account-match__code" translate="no">
                {match}
              </strong>
            </p>
          )}
          <p className="field__hint">{d.waiting}</p>
        </CodeCard>
      )}
      <button type="button" className="button button--secondary" onClick={onScanInstead}>
        {d.scanInstead}
      </button>
    </>
  );
}
