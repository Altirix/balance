import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { getDb } from '../../db/schema';
import { loadJob, SPLITWISE_IMPORT_PATH } from '../../features/import';
import { t } from '../../i18n';

/**
 * Settings section "Import from Splitwise" (F13), next to "Export and import". Says when an
 * earlier import did not finish, because that import goes on from the wizard.
 */
export function ImportSection({ groupId }: { groupId: string }) {
  const s = t.splitwise.entry;
  const unfinished = useLiveQuery(
    async () => (await loadJob(groupId, getDb())) !== null,
    [groupId],
    false,
  );
  return (
    <section aria-labelledby="splitwise-section-title" className="stack">
      <h2 id="splitwise-section-title">{t.common.importFromAnotherApp}</h2>
      <p className="field__hint">{s.about}</p>
      {unfinished ? <p className="notice notice--warning">{s.unfinished}</p> : null}
      <p>
        <Link className="button button--secondary" to={SPLITWISE_IMPORT_PATH}>
          {unfinished ? s.continue : t.common.importFromAnotherApp}
        </Link>
      </p>
    </section>
  );
}
