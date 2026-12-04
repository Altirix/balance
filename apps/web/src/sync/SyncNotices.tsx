import { dismissConflicts, type ConflictItem } from './notices';
import { discardRejected } from './outbox';
import { useSyncEngineStatus, useSyncNotices } from './hooks';
import { getDb } from '../db/schema';
import { useGroupSession } from '../group/session';
import { t } from '../i18n';

const s = t.syncNotices;

function conflictText(c: ConflictItem): string {
  const title = c.title ?? (c.entityType === 'settlement' ? s.aPayment : s.anEntry);
  const author = c.author ?? s.someone;
  switch (c.kind) {
    case 'own-wins':
      return s.ownWins(c.previousAuthor ?? s.someone, title);
    case 'theirs-after-you':
      return s.theirsAfterYou(author, title);
    case 'other':
      return s.otherConflict(author, title);
  }
}

/**
 * Banner for sync notices of the active group: "link no longer valid", conflict notices
 * (05 User flows 3l, dismissed with OK), and rejected changes (kept until discarded).
 * Renders nothing when there is nothing to say.
 */
export function SyncNotices() {
  const session = useGroupSession();
  const groupId =
    session.status === 'ready' || session.status === 'no-member'
      ? session.group.group_id
      : undefined;
  const { conflicts, rejected } = useSyncNotices(groupId);
  const engine = useSyncEngineStatus();
  const linkInvalid = engine !== null && engine.groupId === groupId && engine.linkInvalid;
  if (!linkInvalid && conflicts.length === 0 && rejected.length === 0) return null;
  const db = getDb();

  return (
    <section className="update-banner" aria-label={s.label}>
      {linkInvalid ? (
        <p className="update-banner__text" role="alert">
          {s.linkInvalid}
        </p>
      ) : null}
      {conflicts.length > 0 ? (
        <div role="status">
          <ul>
            {conflicts.map((c) => (
              <li key={c.eventId} className="update-banner__text">
                {conflictText(c)}
              </li>
            ))}
          </ul>
          <p className="update-banner__text">{s.conflictHint}</p>
          <button
            type="button"
            className="button button--secondary"
            onClick={() =>
              void dismissConflicts(
                db,
                conflicts.map((c) => c.eventId),
              )
            }
          >
            {s.ok}
          </button>
        </div>
      ) : null}
      {rejected.length > 0 ? (
        <ul>
          {rejected.map((r) => {
            const title = r.title ?? (r.entityType === 'settlement' ? s.aPayment : s.anEntry);
            return (
              <li key={r.id} className="update-banner__text">
                {s.rejected(title)}{' '}
                <button
                  type="button"
                  className="button button--secondary"
                  aria-label={s.discardLabel(title)}
                  onClick={() => void discardRejected(db, r.id)}
                >
                  {s.discard}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
