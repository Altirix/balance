import { useState } from 'react';
import { formatRecoveryCode } from '@balance/schema';
import { ChevronRightIcon } from '../../components/icons';
import { accountProblem, type AccountProblem } from '../../features/account/account';
import { t } from '../../i18n';

/** The views of the account screen (D52). */
export type AccountView =
  | { kind: 'home' }
  /** Scan a code: a pairing link when signed out, a device code when signed in. */
  | { kind: 'scan' }
  /** Show a code: a device code when signed out, a pairing code when signed in. */
  | { kind: 'show' }
  | { kind: 'recover' }
  /** Approve the device of a scanned device code. Signed in only. */
  | { kind: 'approve'; code: string };

/** The text of each problem. `code` is a wrong recovery code unless the screen says otherwise. */
export function problemText(problem: AccountProblem): string {
  const { errors: e, recover, passkeys, offline } = t.account;
  const texts: Record<AccountProblem, string> = {
    cancelled: e.cancelled,
    passkey: e.passkey,
    session: e.session,
    code: recover.wrong,
    last_passkey: passkeys.last,
    busy: e.busy,
    offline,
    failed: e.failed,
  };
  return texts[problem];
}

/** An error notice, or nothing. */
export function Problem({ text }: { text: string | null }) {
  return text === null ? null : (
    <p role="alert" className="notice notice--error">
      {text}
    </p>
  );
}

/**
 * Runs one account step at a time: `busy` while it runs, and the problem of the last failed step.
 * `codeText` replaces the text of a wrong or used code, which each place words its own way.
 */
export function useStep(codeText?: string | null) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AccountProblem | null>(null);
  async function run(step: () => Promise<unknown>) {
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
  const text =
    problem === null
      ? null
      : problem === 'code' && codeText != null
        ? codeText
        : problemText(problem);
  return { busy, problem, run, alert: <Problem text={text} /> };
}

export interface RowAction {
  label: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
}

/** Action rows: a label, a hint under it, and a chevron. */
export function AccountRows({ rows }: { rows: RowAction[] }) {
  return (
    <ul className="account-rows">
      {rows.map((row) => (
        <li key={row.label}>
          <button
            type="button"
            className="account-row"
            disabled={row.disabled ?? false}
            onClick={row.onClick}
          >
            <span className="account-row__text">
              <span className="account-row__label">{row.label}</span>
              <span className="account-row__hint">{row.hint}</span>
            </span>
            <ChevronRightIcon className="icon account-row__chevron" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The recovery code, shown once after it was made. */
export function RecoveryCodeView({ code, onDone }: { code: string; onDone: () => void }) {
  const r = t.account.recovery;
  const [copied, setCopied] = useState(false);
  const shown = formatRecoveryCode(code);
  const copy = () =>
    void navigator.clipboard
      ?.writeText(shown)
      .then(() => setCopied(true))
      .catch(() => undefined);
  return (
    <section className="member-card" aria-labelledby="recovery-title">
      <h2 id="recovery-title">{r.heading}</h2>
      <p>{r.intro}</p>
      <p className="recovery-code" translate="no">
        {shown}
      </p>
      <p className="field__hint">{r.once}</p>
      <div className="button-row">
        <button type="button" className="button button--secondary" onClick={copy}>
          {copied ? r.copied : r.copy}
        </button>
        <button type="button" className="button button--secondary" onClick={() => window.print()}>
          {r.print}
        </button>
        <button type="button" className="button" onClick={onDone}>
          {r.saved}
        </button>
      </div>
    </section>
  );
}
