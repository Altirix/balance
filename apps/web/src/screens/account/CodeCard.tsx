import type { ReactNode } from 'react';
import { LinkPill } from '../../components/LinkPill';
import { t } from '../../i18n';
import { QrCode } from './QrCode';
import { formatLeft, useCountdown } from './useCountdown';

interface CodeCardProps {
  /** The link in the QR code. */
  link: string;
  /** When the code runs out (ms since epoch). */
  until: number;
  /** Shown above the QR code. */
  hint: string;
  onNewCode: () => void;
  busy: boolean;
  children?: ReactNode;
}

/** A one-use sign-in code (D52): QR code, time left, copy link, and a new code. */
export function CodeCard({ link, until, hint, onNewCode, busy, children }: CodeCardProps) {
  const d = t.account.device;
  const left = useCountdown(until);
  return (
    <section className="member-card account-code" aria-label={d.qrLabel}>
      <p className="field__hint">{hint}</p>
      {left > 0 ? <QrCode value={link} label={d.qrLabel} /> : null}
      {children}
      <p role="status" className="field__hint account-code__left">
        {left > 0 ? d.left(formatLeft(left)) : d.expired}
      </p>
      {left > 0 ? (
        <LinkPill
          link={link}
          label={t.common.addADevice}
          copyLabel={d.copy}
          copied={t.common.linkCopied}
          copyFailed={t.account.copyFailed}
        />
      ) : null}
      <button
        type="button"
        className="button button--secondary"
        disabled={busy}
        onClick={onNewCode}
      >
        {d.newCode}
      </button>
    </section>
  );
}
