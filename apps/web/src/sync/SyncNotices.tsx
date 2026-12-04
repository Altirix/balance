import { dismissConflicts, type ConflictItem } from './notices';
import { discardRejected } from './outbox';
import { useSyncEngineStatus, useSyncNotices } from './hooks';
import { DATA_REJECTED_REJECT_CODE, EVENT_TOO_LARGE_CODE } from './push';
import { activeEngine } from './runtime';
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

function rejectedText(code: string | null, title: string): string {
  if (code === EVENT_TOO_LARGE_CODE) return s.rejectedTooLarge(title);
  if (code === DATA_REJECTED_REJECT_CODE) return s.rejectedData(title);
  return s.rejected(title);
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
  const engineHandle = activeEngine.use();
  const mine = engine !== null && engine.groupId === groupId;
  const linkInvalid = mine && engine.linkInvalid;
  const quotaFull = mine && engine.problem === 'quota';
  const instanceFull = mine && engine.problem === 'instance_full';
  const clockAhead = mine && engine.clockAhead;
  const quiet =
    !linkInvalid && !quotaFull && !instanceFull && !clockAhead && conflicts.length === 0;
  if (quiet && rejected.length === 0) return null;
  const db = getDb();

  return (
    <section className="update-banner" aria-label={s.label}>
      {linkInvalid ? (
        <p className="update-banner__text" role="alert">
          {s.linkInvalid}
        </p>
      ) : null}
      {quotaFull ? (
        <p className="update-banner__text" role="status">
          {s.quotaFull}
        </p>
      ) : null}
      {instanceFull ? (
        <p className="update-banner__text" role="status">
          {s.instanceFull}
        </p>
      ) : null}
      {clockAhead ? (
        <div role="status">
          <p className="update-banner__text">{s.clockAhead}</p>
          <p className="update-banner__text">{s.clockAheadHint}</p>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => void engineHandle?.dismissClockNotice()}
          >
            {s.ok}
          </button>
        </div>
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
                {rejectedText(r.code, title)}{' '}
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
