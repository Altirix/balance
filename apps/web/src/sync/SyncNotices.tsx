import { useState } from 'react';
import { Link } from 'react-router-dom';
import { loadState } from '../group/local';
import { prepareRestoreOther, type PreparedRollback } from '../features/activity/rollback';
import { RollbackDialog } from '../screens/activity/RollbackDialog';
import { NewLinkForm } from '../screens/security/NewLinkForm';
import { dismissConflicts, type ConflictItem } from './notices';
import { discardRejected } from './outbox';
import { useRateNotice, useSyncEngineStatus, useSyncNotices } from './hooks';
import { dismissRateNotice } from './rate-notice';
import { DATA_REJECTED_REJECT_CODE, EVENT_TOO_LARGE_CODE } from './push';
import { activeEngine } from './runtime';
import { getDb } from '../db/schema';
import { useGroupSession } from '../group/session';
import { t } from '../i18n';

const s = t.syncNotices;
const a = t.activity.undo;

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
  const rateChanges = useRateNotice(groupId);
  const memberId = session.status === 'ready' ? session.memberId : undefined;
  const [restoring, setRestoring] = useState<{
    prepared: PreparedRollback;
    conflictId: string;
  } | null>(null);
  const engine = useSyncEngineStatus();
  const engineHandle = activeEngine.use();
  const mine = engine !== null && engine.groupId === groupId;
  const linkInvalid = mine && engine.linkInvalid;
  const pinRequired = mine && engine.pinRequired;
  const quotaFull = mine && engine.problem === 'quota';
  const instanceFull = mine && engine.problem === 'instance_full';
  const clockAhead = mine && engine.clockAhead;
  const quiet =
    !linkInvalid &&
    !pinRequired &&
    !quotaFull &&
    !instanceFull &&
    !clockAhead &&
    rateChanges === 0 &&
    conflicts.length === 0;
  if (quiet && rejected.length === 0) return null;
  const db = getDb();

  /** "Restore other version": plan the one-step undo on the state with pending changes. */
  async function startRestore(c: ConflictItem) {
    if (groupId === undefined) return;
    const state = await loadState(groupId, db);
    const prepared = prepareRestoreOther(state, c.entityId, state.group?.data.time_zone ?? 'UTC');
    if (prepared !== null) setRestoring({ prepared, conflictId: c.eventId });
  }

  return (
    <section className="update-banner" aria-label={s.label}>
      {linkInvalid ? (
        <div className="stack">
          <p className="update-banner__text" role="alert">
            {s.linkInvalid}
          </p>
          {/* Held state recovery (M2-14): paste the new link; the outbox stays and syncs after. */}
          {groupId === undefined ? null : <NewLinkForm groupId={groupId} />}
        </div>
      ) : null}
      {pinRequired ? (
        <div>
          <p className="update-banner__text" role="alert">
            {t.security.unlock.banner}
          </p>
          <Link className="button button--secondary" to="/unlock">
            {t.security.unlock.bannerAction}
          </Link>
        </div>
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
      {rateChanges > 0 && groupId !== undefined ? (
        <div role="status">
          <p className="update-banner__text">{t.rates.confirmed(rateChanges)}</p>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => void dismissRateNotice(db, groupId)}
          >
            {t.rates.ok}
          </button>
        </div>
      ) : null}
      {conflicts.length > 0 ? (
        <div role="status">
          <ul>
            {conflicts.map((c) => (
              <li key={c.eventId} className="update-banner__text">
                {conflictText(c)}
                {c.canRestore && memberId !== undefined ? (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="button button--secondary"
                      aria-label={a.restoreOtherLabel(
                        c.title ?? (c.entityType === 'settlement' ? s.aPayment : s.anEntry),
                      )}
                      onClick={() => void startRestore(c)}
                    >
                      {a.restoreOther}
                    </button>
                  </>
                ) : null}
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
      {restoring !== null && groupId !== undefined && memberId !== undefined ? (
        <RollbackDialog
          prepared={restoring.prepared}
          groupId={groupId}
          memberId={memberId}
          confirmLabel={a.confirmOther}
          onDone={() => {
            void dismissConflicts(db, [restoring.conflictId]);
            setRestoring(null);
          }}
          onCancel={() => setRestoring(null)}
        />
      ) : null}
    </section>
  );
}
