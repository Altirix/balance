import { useState } from 'react';
import type { SecurityLogResponse } from '@balance/schema';
import type { GroupRow } from '../../db/schema';
import { readSecurityLog } from '../../features/account/links';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';

interface SecurityLogProps {
  group: GroupRow;
  /** Member names of the group, by ID. */
  names: Readonly<Record<string, string>>;
}

/**
 * Account activity of the group (D52): every link, claim link, admin change and reset, newest
 * first. Every link holder sees it, so no admin action is hidden. Loaded on request only.
 */
export function SecurityLog({ group, names }: SecurityLogProps) {
  const l = t.account.log;
  const [entries, setEntries] = useState<SecurityLogResponse['entries'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load() {
    setBusy(true);
    setFailed(false);
    try {
      setEntries(await readSecurityLog(group));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const nameOf = (id: string | null, fallback: string) =>
    id === null ? fallback : (names[id] ?? t.common.someone);

  return (
    <section aria-labelledby="security-log-title" className="stack">
      <h2 id="security-log-title">{l.heading}</h2>
      <Notice tone="error" role="alert">
        {failed && l.failed}
      </Notice>
      {entries === null ? (
        <button
          type="button"
          className="button button--secondary"
          disabled={busy}
          onClick={() => void load()}
        >
          {l.show}
        </button>
      ) : entries.length === 0 ? (
        <p className="field__hint">{l.empty}</p>
      ) : (
        <ul className="card__rows">
          {entries.map((e, i) => (
            <li key={`${e.on}-${i}`} className="card__row">
              <span className="field__hint">{e.on}</span>{' '}
              {l.kinds[e.kind](
                nameOf(
                  e.actor_member_id,
                  e.kind === 'reset_done' ? t.common.balance : t.common.someone,
                ),
                nameOf(e.member_id, t.common.someone),
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
