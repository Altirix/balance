import { useState } from 'react';
import { formatRecoveryCode } from '@balance/schema';
import { t } from '../../i18n';

/** The recovery code, shown once after it was made (D52). */
export function RecoveryCodeView({ code, onDone }: { code: string; onDone: () => void }) {
  const r = t.account.recovery;
  const [copied, setCopied] = useState(false);
  const shown = formatRecoveryCode(code);
  return (
    <section className="member-card" aria-labelledby="recovery-title">
      <h2 id="recovery-title">{r.heading}</h2>
      <p>{r.intro}</p>
      <p className="recovery-code" translate="no">
        {shown}
      </p>
      <p className="field__hint">{r.once}</p>
      <div className="button-row">
        <button
          type="button"
          className="button button--secondary"
          onClick={() =>
            void navigator.clipboard
              ?.writeText(shown)
              .then(() => setCopied(true))
              .catch(() => undefined)
          }
        >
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
