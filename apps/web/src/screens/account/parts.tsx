import { formatRecoveryCode } from '@balance/schema';
import { ActionRow, Card, Rows } from '../../components/Card';
import { AlertCircleIcon, CopyIcon, DownloadIcon } from '../../components/icons';
import { accountProblem, type AccountProblem } from '../../features/account/account';
import { useTask } from '../../features/layout/task';
import { notSaved } from '../../features/layout/submit';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import '../../styles/details-card.css';

/** The views of the account screen (D52). */
export type AccountView =
  | { kind: 'home' }
  /** Scan or type a code: a pairing code when signed out, a device code when signed in. */
  | { kind: 'scan' }
  /** Show a code: a device code when signed out, a pairing code when signed in. */
  | { kind: 'show' }
  | { kind: 'recover' }
  /** Approve the device of a scanned device code. Signed in only. */
  | { kind: 'approve'; code: string };

/** The text of each problem. `code` is a wrong recovery code unless the screen says otherwise. */
export function problemText(problem: AccountProblem): string {
  const { errors: e, recover, passkeys, offline, sso } = t.account;
  const texts: Record<AccountProblem, string> = {
    cancelled: e.cancelled,
    passkey: e.passkey,
    session: e.session,
    code: recover.wrong,
    last_passkey: passkeys.last,
    last_way_in: sso.lastWayIn,
    sso_only: sso.only,
    sso_unavailable: sso.unavailable,
    busy: e.busy,
    offline,
    failed: e.failed,
  };
  return texts[problem];
}

/**
 * Runs one account step at a time: `busy` while it runs, and the problem of the last failed step.
 * `codeText` replaces the text of a wrong or used code, which each place words its own way.
 */
export function useStep(codeText?: string | null) {
  const step = useTask(accountProblem);
  const { busy, problem } = step;
  const text =
    problem === null
      ? null
      : problem === 'code' && codeText != null
        ? codeText
        : problemText(problem);
  return {
    busy,
    problem,
    run: (work: () => Promise<unknown>) =>
      step.run(async () => {
        await work();
      }),
    alert: (
      <Notice tone="error" role="alert">
        {text}
      </Notice>
    ),
  };
}

/** Copies a text: `copied` once it worked, `failed` when the browser refused. */
export function useCopy() {
  const copying = useTask(notSaved);
  const state =
    copying.state.kind === 'done' ? 'copied' : copying.problem === null ? 'idle' : 'failed';
  const copy = (text: string) => copying.run(() => navigator.clipboard.writeText(text));
  return { state, copy };
}

/** Saves the recovery code as a small text file. */
function saveToDevice(code: string) {
  const url = URL.createObjectURL(new Blob([`${code}\n`], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = t.account.recovery.fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** The recovery code, shown once after it was made (sheet 21a). */
export function RecoveryCodeView({ code, onDone }: { code: string; onDone: () => void }) {
  const r = t.account.recovery;
  const { state, copy } = useCopy();
  const shown = formatRecoveryCode(code);
  return (
    <>
      <Card id="recovery-title" title={t.common.recoveryCode}>
        <Rows>
          <li className="split-line recovery-code" translate="no">
            {shown}
          </li>
          <li className="split-line">
            <ActionRow
              Icon={CopyIcon}
              label={state === 'copied' ? r.copied : r.copy}
              sub={state === 'failed' ? t.account.copyFailed : undefined}
              End={null}
              onClick={() => copy(shown)}
            />
          </li>
          <li className="split-line">
            <ActionRow
              Icon={DownloadIcon}
              label={r.save}
              End={null}
              onClick={() => saveToDevice(shown)}
            />
          </li>
          <li className="split-line account-warning">
            <AlertCircleIcon className="icon more__row-icon" />
            {r.once}
          </li>
        </Rows>
      </Card>
      <p className="field__hint">{r.intro}</p>
      <div className="account__foot">
        <button type="button" className="button" onClick={onDone}>
          {r.saved}
        </button>
      </div>
    </>
  );
}
