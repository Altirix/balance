import { useEffect, useState } from 'react';
import { PAIR_CODE_TTL_SECONDS } from '@balance/schema';
import { accountProblem, startPair, type AccountProblem } from '../../features/account/flows';
import { buildPairLink } from '../../features/account/pending';
import { t } from '../../i18n';
import { CodeCard } from './CodeCard';
import { problemText } from './problem';

/** A signed-in device shows a pairing code for a new device to scan (D52). */
export function ShowPairCode({ onScanInstead }: { onScanInstead: () => void }) {
  const d = t.account.device;
  const [code, setCode] = useState<{ link: string; until: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AccountProblem | null>(null);

  async function make() {
    setBusy(true);
    setProblem(null);
    try {
      const pair = await startPair();
      setCode({ link: buildPairLink(pair), until: Date.now() + PAIR_CODE_TTL_SECONDS * 1000 });
    } catch (error) {
      setProblem(accountProblem(error));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void make();
  }, []);

  return (
    <>
      {problem === null ? null : (
        <p role="alert" className="notice notice--error">
          {problemText(problem)}
        </p>
      )}
      {code === null ? null : (
        <CodeCard
          link={code.link}
          until={code.until}
          hint={d.showPairHint}
          busy={busy}
          onNewCode={() => void make()}
        />
      )}
      <p className="field__hint">{d.afterHint}</p>
      <button type="button" className="button button--secondary" onClick={onScanInstead}>
        {d.scanOtherInstead}
      </button>
    </>
  );
}
