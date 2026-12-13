import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { loadState } from '../group/local';
import { prepareRollback, type PreparedRollback } from '../features/activity/rollback';
import { RollbackDialog } from '../screens/activity/RollbackDialog';
import { NewLinkForm } from '../screens/security/NewLinkForm';
import {
  dismissConflicts,
  restoreDeletedExpense,
  type ConflictItem,
  type SyncNoticesData,
} from './notices';
import type { EngineStatus } from './engine';
import { discardRejected } from './outbox';
import { useRateNotice, useSyncEngineStatus, useSyncNotices } from './hooks';
import { dismissRateNotice } from './rate-notice';
import { CONFLICT_NOTICES_VISIBLE, RATE_MISMATCH_CODE, RATE_UNAVAILABLE_CODE } from './constants';
import { DATA_REJECTED_REJECT_CODE, EVENT_TOO_LARGE_CODE, MEMBER_LOCKED_CODE } from './push';
import { activeEngine } from './runtime';
import { getDb } from '../db/schema';
import { useGroupSession } from '../group/session';
import { t } from '../i18n';
import { AlertCircleIcon, InfoIcon, WarningIcon } from '../components/icons';

const s = t.syncNotices;
/** Reject code of a change to an entry that another device deleted first. */
const ENTITY_DELETED_CODE = 'ENTITY_DELETED';
const a = t.activity.undo;

/** A notice card with an icon slot. `role` stays on the text inside, as before. */
function NoticeBox({
  variant,
  children,
}: {
  variant: 'info' | 'warning' | 'error';
  children: ReactNode;
}) {
  const Icon =
    variant === 'error' ? AlertCircleIcon : variant === 'warning' ? WarningIcon : InfoIcon;
  return (
    <div className={`notice notice--${variant} notice--icon`}>
      <Icon className="notice__icon" />
      <div className="notice__body">{children}</div>
    </div>
  );
}

function titleText(c: Pick<ConflictItem, 'title' | 'entityType'>): string {
  return c.title ?? (c.entityType === 'settlement' ? s.aPayment : s.anEntry);
}

function conflictText(c: ConflictItem): string {
  const title = titleText(c);
  switch (c.kind) {
    case 'won':
      return s.ownWins(c.otherAuthor ?? s.someone, title);
    case 'lost':
      return s.theirsAfterYou(c.author ?? s.someone, title);
    case 'hidden':
      return s.editedDeleted(c.otherAuthor ?? s.someone, title);
  }
}

/** Both versions of the lost fields: the value shown now and the value of the other version. */
function VersionsTable({ c }: { c: ConflictItem }) {
  return (
    <table className="rollback__table">
      <caption className="sr-only">{s.versionsCaption(titleText(c))}</caption>
      <thead>
        <tr>
          <th scope="col">{s.colField}</th>
          <th scope="col">{s.colNow}</th>
          <th scope="col">{c.kind === 'won' ? s.colOther : s.colYours}</th>
        </tr>
      </thead>
      <tbody>
        {c.rows.map((row, i) => (
          <tr key={i}>
            <th scope="row">{row.label}</th>
            <td>{row.now}</td>
            <td>{row.after}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface ConflictNoticeProps {
  c: ConflictItem;
  /** Null when this device has no member yet: no restore. */
  memberId: string | undefined;
  onRestore: (c: ConflictItem) => void;
  onDismiss: (c: ConflictItem) => void;
}

/**
 * One conflict notice (D07, 05 User flows 3l). The device whose change was replaced sees the
 * lost fields with both versions, "Restore other version", and "Keep this version". The device
 * whose change won sees a short notice with "See both versions" and OK.
 */
function ConflictNotice({ c, memberId, onRestore, onDismiss }: ConflictNoticeProps) {
  const [open, setOpen] = useState(false);
  const title = titleText(c);
  const canRestore =
    memberId !== undefined &&
    (c.kind === 'hidden' || (c.kind === 'lost' && c.restoreTarget !== null));
  return (
    <li className="stack">
      <p>{conflictText(c)}</p>
      {c.kind === 'won' ? (
        <button
          type="button"
          className="button button--secondary"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? s.hideBoth : s.seeBoth}
        </button>
      ) : null}
      {(c.kind !== 'won' || open) && c.rows.length > 0 ? <VersionsTable c={c} /> : null}
      <div className="notice__actions">
        {canRestore ? (
          <button
            type="button"
            className="button"
            aria-label={
              c.kind === 'hidden' ? s.restoreDeletedLabel(title) : a.restoreOtherLabel(title)
            }
            onClick={() => onRestore(c)}
          >
            {c.kind === 'hidden' ? s.restoreDeleted : a.restoreOther}
          </button>
        ) : null}
        <button
          type="button"
          className="button button--secondary"
          aria-label={c.kind === 'won' ? s.okLabel(title) : s.keepThisLabel(title)}
          onClick={() => onDismiss(c)}
        >
          {c.kind === 'won' ? s.ok : s.keepThis}
        </button>
      </div>
    </li>
  );
}

function rejectedText(code: string | null, title: string): string {
  if (code === ENTITY_DELETED_CODE) return s.rejectedDeleted(title);
  if (code === EVENT_TOO_LARGE_CODE) return s.rejectedTooLarge(title);
  if (code === DATA_REJECTED_REJECT_CODE) return s.rejectedData(title);
  if (code === MEMBER_LOCKED_CODE) return s.rejectedLocked(title);
  if (code === RATE_MISMATCH_CODE || code === RATE_UNAVAILABLE_CODE) return s.rejectedRate(title);
  return s.rejected(title);
}

/** Engine states the banner shows for the active group. */
interface EngineFlags {
  linkInvalid: boolean;
  pinRequired: boolean;
  quotaFull: boolean;
  instanceFull: boolean;
  accountRequired: boolean;
  clockAhead: boolean;
}

const NO_FLAGS: EngineFlags = {
  linkInvalid: false,
  pinRequired: false,
  quotaFull: false,
  instanceFull: false,
  accountRequired: false,
  clockAhead: false,
};

function engineFlags(engine: EngineStatus | null, groupId: string | undefined): EngineFlags {
  if (engine === null || engine.groupId !== groupId) return NO_FLAGS;
  return {
    linkInvalid: engine.linkInvalid,
    pinRequired: engine.pinRequired,
    quotaFull: engine.problem === 'quota',
    instanceFull: engine.problem === 'instance_full',
    accountRequired: engine.problem === 'account',
    clockAhead: engine.clockAhead,
  };
}

/** Notices about the engine itself: link, PIN, full group or server, clock. */
function EngineNotices({ flags, groupId }: { flags: EngineFlags; groupId: string | undefined }) {
  const engineHandle = activeEngine.use();
  return (
    <>
      {flags.linkInvalid ? (
        <NoticeBox variant="error">
          <div className="stack">
            <p role="alert">{s.linkInvalid}</p>
            {/* Held state recovery: paste the new link; the outbox stays and syncs after. */}
            {groupId === undefined ? null : <NewLinkForm groupId={groupId} />}
          </div>
        </NoticeBox>
      ) : null}
      {flags.pinRequired ? (
        <NoticeBox variant="warning">
          <p role="alert">{t.security.unlock.banner}</p>
          <div className="notice__actions">
            <Link className="button button--secondary" to="/unlock">
              {t.security.unlock.bannerAction}
            </Link>
          </div>
        </NoticeBox>
      ) : null}
      {flags.quotaFull ? (
        <NoticeBox variant="warning">
          <p role="status">{s.quotaFull}</p>
        </NoticeBox>
      ) : null}
      {flags.instanceFull ? (
        <NoticeBox variant="warning">
          <p role="status">{s.instanceFull}</p>
        </NoticeBox>
      ) : null}
      {flags.accountRequired ? (
        <NoticeBox variant="warning">
          <p role="alert">{s.accountRequired}</p>
          <div className="notice__actions">
            <Link className="button button--secondary" to="/account">
              {s.accountRequiredAction}
            </Link>
          </div>
        </NoticeBox>
      ) : null}
      {flags.clockAhead ? (
        <NoticeBox variant="warning">
          <div role="status">
            <p>{s.clockAhead}</p>
            <p>{s.clockAheadHint}</p>
          </div>
          <div className="notice__actions">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void engineHandle?.dismissClockNotice()}
            >
              {s.ok}
            </button>
          </div>
        </NoticeBox>
      ) : null}
    </>
  );
}

function RateNotice({ count, groupId }: { count: number; groupId: string }) {
  return (
    <NoticeBox variant="info">
      <p role="status">{t.rates.confirmed(count)}</p>
      <div className="notice__actions">
        <button
          type="button"
          className="button button--secondary"
          onClick={() => void dismissRateNotice(getDb(), groupId)}
        >
          {t.rates.ok}
        </button>
      </div>
    </NoticeBox>
  );
}

function ConflictsNotice({
  conflicts,
  memberId,
  onRestore,
}: {
  conflicts: readonly ConflictItem[];
  memberId: string | undefined;
  onRestore: (c: ConflictItem) => void;
}) {
  const db = getDb();
  const visible = conflicts.slice(0, CONFLICT_NOTICES_VISIBLE);
  const more = conflicts.length - visible.length;
  return (
    <NoticeBox variant="info">
      <div role="status">
        <ul className="notice__list">
          {visible.map((c) => (
            <ConflictNotice
              key={c.eventId}
              c={c}
              memberId={memberId}
              onRestore={onRestore}
              onDismiss={(item) => void dismissConflicts(db, [item.eventId])}
            />
          ))}
        </ul>
        {more > 0 ? (
          <>
            <p>{s.moreConflicts(more)}</p>
            <div className="notice__actions">
              <Link className="button button--secondary" to="/activity">
                {s.openActivity}
              </Link>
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
                {s.dismissAll}
              </button>
            </div>
          </>
        ) : null}
        <p>{s.conflictHint}</p>
      </div>
    </NoticeBox>
  );
}

function RejectedNotice({ rejected }: { rejected: SyncNoticesData['rejected'] }) {
  const db = getDb();
  return (
    <NoticeBox variant="error">
      <ul className="notice__list">
        {rejected.map((r) => {
          const title = r.title ?? (r.entityType === 'settlement' ? s.aPayment : s.anEntry);
          return (
            <li key={r.id} className="stack">
              <p>{rejectedText(r.code, title)}</p>
              <div className="notice__actions">
                <button
                  type="button"
                  className="button button--secondary"
                  aria-label={s.discardLabel(title)}
                  onClick={() => void Promise.all(r.ids.map((id) => discardRejected(db, id)))}
                >
                  {s.discard}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </NoticeBox>
  );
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
  const flags = engineFlags(useSyncEngineStatus(), groupId);
  const quiet = !Object.values(flags).some(Boolean) && rateChanges === 0 && conflicts.length === 0;
  if (quiet && rejected.length === 0) return null;
  const db = getDb();

  /** "Restore other version": plan the rollback to the replaced version on the current state. */
  async function startRestore(c: ConflictItem) {
    if (groupId === undefined || memberId === undefined) return;
    if (c.kind === 'hidden') {
      await restoreDeletedExpense(db, { groupId, memberId }, c.entityId);
      await dismissConflicts(db, [c.eventId]);
      return;
    }
    if (c.restoreTarget === null) return;
    const state = await loadState(groupId, db);
    const prepared = prepareRollback(state, c.restoreTarget, state.group?.data.time_zone ?? 'UTC');
    if (prepared !== null) setRestoring({ prepared, conflictId: c.eventId });
  }

  return (
    <section className="sync-notices" aria-label={s.label}>
      <EngineNotices flags={flags} groupId={groupId} />
      {rateChanges > 0 && groupId !== undefined ? (
        <RateNotice count={rateChanges} groupId={groupId} />
      ) : null}
      {conflicts.length > 0 ? (
        <ConflictsNotice
          conflicts={conflicts}
          memberId={memberId}
          onRestore={(item) => void startRestore(item)}
        />
      ) : null}
      {rejected.length > 0 ? <RejectedNotice rejected={rejected} /> : null}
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
