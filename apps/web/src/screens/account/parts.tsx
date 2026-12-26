import { formatRecoveryCode } from '@balance/schema';
import { ActionRow, Card, Rows } from '../../components/Card';
import {
  AlertCircleIcon,
  CopyIcon,
  DownloadIcon,
  Icon,
  type IconProps,
} from '../../components/icons';
import { accountProblem, type AccountProblem } from '../../features/account/account';
import { useTask } from '../../components/useTask';
import { notSaved } from '../../components/useSubmit';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import '../../styles/details-card.css';

/**
 * The views of the account screen (D52). Scan: a pairing code when signed out, a device code when
 * signed in; show: the other way round; approve a scanned device code: signed in only.
 */
export type AccountView =
  { kind: 'home' | 'scan' | 'show' | 'recover' } | { kind: 'approve'; code: string };

/** `code` is a wrong recovery code unless the screen says otherwise. */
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
    group_needed: e.groupNeeded,
    busy: e.busy,
    offline,
    failed: e.failed,
  };
  return texts[problem];
}

/** One account step at a time, and its problem. `codeText` words a wrong or used code. */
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

/** `copied` once it worked, `failed` when the browser refused. */
export function useCopy() {
  const copying = useTask(notSaved);
  const state =
    copying.state.kind === 'done' ? 'copied' : copying.problem === null ? 'idle' : 'failed';
  const copy = (text: string) => copying.run(() => navigator.clipboard.writeText(text));
  return { state, copy };
}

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

/** Show a code: a QR code (Lucide "qr-code", ISC). Not in components/icons, which ships on start. */
export function QrCodeIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <rect x="3" y="3" width="5" height="5" rx="1" />
      <rect x="16" y="3" width="5" height="5" rx="1" />
      <rect x="3" y="16" width="5" height="5" rx="1" />
      <path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1" />
    </Icon>
  );
}

/** A computer (Lucide "laptop", ISC). */
export function LaptopIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16" />
    </Icon>
  );
}
