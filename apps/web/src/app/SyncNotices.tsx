import { useLiveQuery } from '../db/live';
import { lazy, Suspense, type ReactNode } from 'react';
import { Link, useInRouterContext, useLocation } from './router';
import { inBackground } from './background';
import { preloaded } from './lazy';
import { AlertCircleIcon, InfoIcon, WarningIcon } from '../components/icons';
import { getDb } from '../db/schema';
import { prepareRollback, type PreparedRollback } from '../features/activity/rollback';
import { loadState } from '../group/local';
import { useGroupSession } from '../group/session';
import { t } from '../i18n';
import { NewLinkForm } from '../screens/security/NewLinkForm';
import { createStore } from '../state/create-store';
import '../styles/conflict-notice.css';
import {
  CONFLICT_NOTICES_VISIBLE,
  DATA_REJECTED_REJECT_CODE,
  EVENT_TOO_LARGE_CODE,
  RATE_MISMATCH_CODE,
  RATE_UNAVAILABLE_CODE,
} from '../sync/constants';
import type { EngineStatus } from '../sync/engine';
import {
  dismissConflicts,
  loadSyncNotices,
  restoreDeletedExpense,
  type ConflictItem,
  type SyncNoticesData,
} from '../sync/notices';
import { discardRejected } from '../sync/outbox';
import { dismissRateNotice, loadRateNotice } from '../sync/rates';
import { activeEngine, useSyncEngineStatus } from '../state/sync-status';

const s = t.syncNotices;

// Both versions opens in a sheet that loads when first opened (preloaded for offline).
const VersionsSheet = lazy(
  preloaded(() => import('./VersionsSheet').then((m) => ({ default: m.VersionsSheet }))),
);

// "Restore other version" confirms in the undo dialog, loaded the same way.
const RollbackDialog = lazy(
  preloaded(() =>
    import('../screens/activity/UndoDialog').then((m) => ({ default: m.RollbackDialog })),
  ),
);

const NOTICE_ICONS = { error: AlertCircleIcon, warning: WarningIcon, info: InfoIcon };

/** A notice card with an icon slot. `role` stays on the text inside. */
function NoticeBox(props: { variant: keyof typeof NOTICE_ICONS; children: ReactNode }) {
  const Icon = NOTICE_ICONS[props.variant];
  return (
    <div className={`notice notice--${props.variant} notice--icon`}>
      <Icon className="notice__icon" />
      <div className="notice__body">{props.children}</div>
    </div>
  );
}

/** A secondary button or link in the actions row of a notice. */
function Action(props: { to?: string; label?: string; onClick?: () => void; children: string }) {
  const className = 'button button--secondary';
  return (
    <div className="notice__actions">
      {props.to === undefined ? (
        <button
          type="button"
          className={className}
          aria-label={props.label}
          onClick={props.onClick}
        >
          {props.children}
        </button>
      ) : (
        <Link className={className} to={props.to}>
          {props.children}
        </Link>
      )}
    </div>
  );
}

/** One notice about the engine itself: when it shows, and what it says and offers. */
interface EngineNotice {
  show: (engine: EngineStatus) => boolean;
  variant: 'error' | 'warning';
  role: 'alert' | 'status';
  lines: readonly string[];
  /** A link to the screen that fixes it. */
  link?: { to: string; label: string };
  /** "OK" hides it for good on this device. */
  dismiss?: true;
  /** Held state recovery: paste the new link; the outbox stays and syncs after. */
  newLink?: true;
}

const ENGINE_NOTICES = [
  {
    show: (e) => e.linkInvalid,
    variant: 'error',
    role: 'alert',
    lines: [s.linkInvalid],
    newLink: true,
  },
  {
    show: (e) => e.pinRequired,
    variant: 'warning',
    role: 'alert',
    lines: [t.security.unlock.banner],
    link: { to: '/unlock', label: t.security.unlock.bannerAction },
  },
  { show: (e) => e.problem === 'quota', variant: 'warning', role: 'status', lines: [s.quotaFull] },
  {
    show: (e) => e.problem === 'instance_full',
    variant: 'warning',
    role: 'status',
    lines: [s.instanceFull],
  },
  {
    show: (e) => e.problem === 'account',
    variant: 'warning',
    role: 'alert',
    lines: [s.accountRequired],
    link: { to: '/account', label: t.common.signIn },
  },
  {
    show: (e) => e.clockAhead,
    variant: 'warning',
    role: 'status',
    lines: [s.clockAhead, s.clockAheadHint],
    dismiss: true,
  },
] as const satisfies readonly EngineNotice[];

function EngineNoticeBox({
  notice,
  groupId,
}: {
  notice: EngineNotice;
  groupId: string | undefined;
}) {
  const engine = activeEngine.use();
  const [line] = notice.lines;
  const text =
    notice.lines.length === 1 ? (
      <p role={notice.role}>{line}</p>
    ) : (
      <div role={notice.role}>
        {notice.lines.map((l) => (
          <p key={l}>{l}</p>
        ))}
      </div>
    );
  return (
    <NoticeBox variant={notice.variant}>
      {notice.newLink ? (
        <div className="stack">
          {text}
          {groupId === undefined ? null : <NewLinkForm groupId={groupId} />}
        </div>
      ) : (
        text
      )}
      {notice.link ? <Action to={notice.link.to}>{notice.link.label}</Action> : null}
      {notice.dismiss ? (
        <Action onClick={() => engine !== null && inBackground(engine.dismissClockNotice())}>
          {t.common.ok}
        </Action>
      ) : null}
    </NoticeBox>
  );
}

/** Display name of an entry without a title. */
function titleText(c: { title: string | null; entityType: string }): string {
  return c.title ?? (c.entityType === 'settlement' ? s.aPayment : s.anEntry);
}

/** "Tiago changed Lunch after you", or "Ana also changed Lunch". */
function conflictTitle(c: ConflictItem, named: string): string {
  return c.kind === 'won'
    ? s.wonTitle(c.otherAuthor ?? t.common.someone, named)
    : s.lostTitle(c.author ?? t.common.someone, named);
}

/** On the expense's own page it is "this" (board ExpenseDetailConflict); elsewhere its name. */
function ConflictTitle({ c, title }: { c: ConflictItem; title: string }) {
  const { pathname } = useLocation();
  const here = c.entityType === 'expense' && pathname === `/expenses/${c.entityId}`;
  return conflictTitle(c, here ? s.thisEntry : title);
}

interface ConflictNoticeProps {
  c: ConflictItem;
  /** Undefined when this device has no member yet: no restore. */
  memberId: string | undefined;
  onRestore: (c: ConflictItem) => void;
  onDismiss: (c: ConflictItem) => void;
}

/** A small button of a conflict notice. */
function ConflictButton(props: {
  kind: 'both' | 'ok';
  label?: string;
  dialog?: true;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      className={`conflict-notice__${props.kind}`}
      aria-label={props.label}
      aria-haspopup={props.dialog ? 'dialog' : undefined}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

/**
 * One conflict notice (D07, 05 User flows 3l; board ExpenseDetailConflict): who changed what,
 * which version is shown, "See both versions" and OK. Both versions open in a sheet with Keep
 * shown and, on the device whose change was replaced, Use mine. An edit of a deleted expense
 * says so and offers "Restore with my change".
 */
function ConflictNotice({ c, memberId, onRestore, onDismiss }: ConflictNoticeProps) {
  const open = versionsOf.use() === c.eventId;
  const setOpen = (on: boolean) => versionsOf.set(on ? c.eventId : null);
  const inRouter = useInRouterContext();
  const title = titleText(c);
  const hidden = c.kind === 'hidden';
  const canRestore = memberId !== undefined && c.kind === 'lost' && c.restoreTarget !== null;
  const then = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  return (
    <li className="conflict-notice">
      {hidden ? null : (
        <p className="conflict-notice__title">
          {inRouter ? <ConflictTitle c={c} title={title} /> : conflictTitle(c, title)}
        </p>
      )}
      <p className="conflict-notice__body">
        {hidden
          ? s.editedDeleted(c.otherAuthor ?? t.common.someone, title)
          : c.kind === 'won'
            ? s.wonBody
            : s.lostBody}
      </p>
      <div className="conflict-notice__actions">
        {hidden && memberId !== undefined ? (
          <ConflictButton
            kind="both"
            label={s.restoreDeletedLabel(title)}
            onClick={() => onRestore(c)}
          >
            {s.restoreDeleted}
          </ConflictButton>
        ) : null}
        {!hidden && c.rows.length > 0 ? (
          <ConflictButton kind="both" dialog onClick={() => setOpen(true)}>
            {s.seeBoth}
          </ConflictButton>
        ) : null}
        <ConflictButton kind="ok" label={s.okLabel(title)} onClick={() => onDismiss(c)}>
          {t.common.ok}
        </ConflictButton>
      </div>
      {open ? (
        <Suspense fallback={null}>
          <VersionsSheet
            c={c}
            title={title}
            onClose={() => setOpen(false)}
            onKeep={then(() => onDismiss(c))}
            onUseMine={canRestore ? then(() => onRestore(c)) : null}
          />
        </Suspense>
      ) : null}
    </li>
  );
}

function ConflictsNotice(props: {
  conflicts: readonly ConflictItem[];
  memberId: string | undefined;
  onRestore: (c: ConflictItem) => void;
}) {
  const dismiss = (ids: string[]) => inBackground(dismissConflicts(getDb(), ids));
  const visible = props.conflicts.slice(0, CONFLICT_NOTICES_VISIBLE);
  const more = props.conflicts.length - visible.length;
  return (
    <div className="conflict-box">
      <div role="status">
        <ul className="notice__list">
          {visible.map((c) => (
            <ConflictNotice
              key={c.eventId}
              c={c}
              memberId={props.memberId}
              onRestore={props.onRestore}
              onDismiss={(item) => dismiss([item.eventId])}
            />
          ))}
        </ul>
        {more > 0 ? (
          <>
            <p>{s.moreConflicts(more)}</p>
            <div className="notice__actions">
              <Link className="button button--secondary" to="/activity">
                {t.common.openTheActivityLog}
              </Link>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => dismiss(props.conflicts.map((c) => c.eventId))}
              >
                {s.dismissAll}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** What a rejected change says, by its reject code. Any other code says it was not accepted. */
const REJECTED_TEXT: Readonly<Record<string, (title: string) => string>> = {
  ENTITY_DELETED: s.rejectedDeleted,
  [EVENT_TOO_LARGE_CODE]: s.rejectedTooLarge,
  [DATA_REJECTED_REJECT_CODE]: s.rejectedData,
  MEMBER_LOCKED: s.rejectedLocked,
  [RATE_MISMATCH_CODE]: s.rejectedRate,
  [RATE_UNAVAILABLE_CODE]: s.rejectedRate,
};

function RejectedNotice({ rejected }: { rejected: SyncNoticesData['rejected'] }) {
  return (
    <NoticeBox variant="error">
      <ul className="notice__list">
        {rejected.map((r) => {
          const title = titleText(r);
          const text = REJECTED_TEXT[r.code ?? ''] ?? s.rejected;
          return (
            <li key={r.id} className="stack">
              <p>{text(title)}</p>
              <Action
                label={s.discardLabel(title)}
                onClick={() =>
                  inBackground(Promise.all(r.ids.map((id) => discardRejected(getDb(), id))))
                }
              >
                {s.discard}
              </Action>
            </li>
          );
        })}
      </ul>
    </NoticeBox>
  );
}

const NO_NOTICES: SyncNoticesData = { conflicts: [], rejected: [] };

/** The conflict whose two versions show in the sheet: one at a time. */
const versionsOf = createStore<string | null>(null);

/** "Restore other version" waiting for its confirmation in the undo dialog. */
const restoringStore = createStore<{ prepared: PreparedRollback; conflictId: string } | null>(null);

/**
 * Banner for sync notices of the active group: engine notices (link, PIN, full group or server,
 * clock), confirmed rates, conflict notices (05 User flows 3l, dismissed with OK), and rejected
 * changes (kept until discarded). Renders nothing when there is nothing to say.
 */
export function SyncNotices() {
  const session = useGroupSession();
  const groupId =
    session.status === 'ready' || session.status === 'no-member'
      ? session.group.group_id
      : undefined;
  const memberId = session.status === 'ready' ? session.memberId : undefined;
  const db = getDb();
  const { conflicts, rejected } = useLiveQuery(
    () => (groupId === undefined ? NO_NOTICES : loadSyncNotices(db, groupId)),
    [groupId, db],
    NO_NOTICES,
  );
  const rateChanges = useLiveQuery(
    () => (groupId === undefined ? 0 : loadRateNotice(db, groupId)),
    [groupId, db],
    0,
  );
  const restoring = restoringStore.use();
  const setRestoring = restoringStore.set;
  const engine = useSyncEngineStatus();
  const engineNotices =
    engine === null || engine.groupId !== groupId
      ? []
      : ENGINE_NOTICES.filter((notice) => notice.show(engine));
  const total = engineNotices.length + rateChanges + conflicts.length + rejected.length;
  if (total === 0) return null;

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
      {engineNotices.map((notice) => (
        <EngineNoticeBox key={notice.lines[0]} notice={notice} groupId={groupId} />
      ))}
      {rateChanges > 0 && groupId !== undefined ? (
        <NoticeBox variant="info">
          <p role="status">{t.rates.confirmed(rateChanges)}</p>
          <Action onClick={() => inBackground(dismissRateNotice(db, groupId))}>
            {t.common.ok}
          </Action>
        </NoticeBox>
      ) : null}
      {conflicts.length > 0 ? (
        <ConflictsNotice
          conflicts={conflicts}
          memberId={memberId}
          onRestore={(item) => inBackground(startRestore(item))}
        />
      ) : null}
      {rejected.length > 0 ? <RejectedNotice rejected={rejected} /> : null}
      {restoring !== null && groupId !== undefined && memberId !== undefined ? (
        <Suspense fallback={null}>
          <RollbackDialog
            prepared={restoring.prepared}
            who={{ groupId, memberId }}
            confirmLabel={t.activity.undo.confirmOther}
            onDone={() => {
              inBackground(dismissConflicts(db, [restoring.conflictId]));
              setRestoring(null);
            }}
            onCancel={() => setRestoring(null)}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
