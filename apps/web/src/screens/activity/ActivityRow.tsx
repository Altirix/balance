import { useState } from 'react';
import { t } from '../../i18n';
import type { ActivityEntry } from '../../features/activity';
import { ChildLink } from '../../components/ChildLink';
import { MemberAvatar } from '../../components/MemberAvatar';
import { ChevronUpIcon, RepeatIcon, UndoIcon } from '../../components/icons';
import { clockOf } from './days';
import { sentenceParts } from './sentence';

/** Who the avatar shows: a member with their tone, the app itself, or nobody known. */
export type RowAvatar = { kind: 'member'; name: string; tone: number } | { kind: 'system' } | null;

interface Props {
  entry: ActivityEntry;
  avatar: RowAvatar;
  timeZone: string;
  /** ID of this device, to label its own entries. */
  ownDeviceId: string | null;
  /** Starts the undo of this entry. Missing when this device has no member (no undo). */
  onUndo?: ((entry: ActivityEntry) => void) | undefined;
}

function targetPath(entry: ActivityEntry): string | null {
  const target = entry.target;
  if (target === null) return null;
  return target.kind === 'open'
    ? `/expenses/${target.entityId}`
    : `/activity/deleted/${target.entityId}`;
}

/** The undo this row offers, or null. A delete offers it on the row, the rest in the panel. */
function undoOf(entry: ActivityEntry, onUndo: Props['onUndo']) {
  const undo = entry.undo;
  if (undo === null || undo.kind === 'done' || onUndo === undefined) return null;
  const u = t.activity.undo;
  if (undo.kind === 'batch') {
    return {
      text: t.activity.panel.undoImport,
      label: t.splitwise.undo.actionLabel(entry.sentence),
    };
  }
  return undo.newest
    ? { text: u.action, label: u.actionLabel(entry.sentence) }
    : { text: t.activity.panel.restoreBefore, label: u.restoreBeforeLabel(entry.sentence) };
}

/**
 * One entry of the feed (boards Activity, ActivityUndo, ActivityStates): the author's avatar, the
 * sentence with the names in bold, and one mono line of facts ending in the time. A tap opens the
 * change panel with every change, the undo and the link to the expense. A delete shows Undo on
 * the row.
 */
export function ActivityRow({ entry, avatar, timeZone, ownDeviceId, onUndo }: Props) {
  const [open, setOpen] = useState(false);
  const undo = undoOf(entry, onUndo);
  const ownDevice = entry.deviceId !== null && entry.deviceId === ownDeviceId;
  const rowUndo = entry.removal && undo !== null;
  const canOpen =
    entry.lines.length > 0 ||
    entry.target !== null ||
    entry.conflict !== null ||
    (undo !== null && !rowUndo);
  const panelId = `activity-panel-${entry.key}`;
  const sentence = sentenceParts(entry.sentence, entry.author, entry.subject).map((part, i) =>
    part.strong ? <strong key={i}>{part.text}</strong> : part.text,
  );

  return (
    <li className="activity-row" data-open={open}>
      <Avatar avatar={avatar} />
      <div className="activity-row__body">
        {canOpen ? (
          <button
            type="button"
            className="activity-row__toggle"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen(!open)}
          >
            {sentence}
          </button>
        ) : (
          <p className="activity-row__sentence">{sentence}</p>
        )}
        <MetaLine entry={entry} timeZone={timeZone} />
        {entry.conflict === null ? null : (
          <p className="activity-row__conflict">{t.activity.conflict.notice}</p>
        )}
        {canOpen ? (
          <ChangePanel
            id={panelId}
            open={open}
            entry={entry}
            ownDevice={ownDevice}
            undo={rowUndo ? null : undo}
            onUndo={onUndo}
          />
        ) : null}
      </div>
      <RowSide entry={entry} open={open} undo={rowUndo ? undo : null} onUndo={onUndo} />
    </li>
  );
}

function Avatar({ avatar }: { avatar: RowAvatar }) {
  if (avatar?.kind === 'member') {
    return <MemberAvatar name={avatar.name} index={avatar.tone} className="activity-row__avatar" />;
  }
  return (
    <span className="activity-row__avatar activity-row__avatar--plain" aria-hidden="true">
      {avatar?.kind === 'system' ? <RepeatIcon className="icon" /> : '?'}
    </span>
  );
}

/** "€8.40 → €9.60 · 14:05", "€38.00 · split 4 ways · 23:10", then "not synced" when pending. */
function MetaLine({ entry, timeZone }: { entry: ActivityEntry; timeZone: string }) {
  const a = t.activity;
  const preview = entry.preview;
  const facts = [...entry.meta];
  return (
    <p className="activity-row__meta">
      {preview === null ? null : (
        <>
          <span className="sr-only">{a.meta.previewLabel(preview.from, preview.to)}</span>
          <span aria-hidden="true">
            <s className="activity-row__was">{preview.from}</s> → {preview.to}
          </span>
          {' · '}
        </>
      )}
      {facts.map((fact) => `${fact} · `).join('')}
      <time dateTime={entry.at}>{clockOf(entry.at, timeZone)}</time>
      {entry.pending ? (
        <>
          {' · '}
          <span className="activity-row__pending">{a.meta.notSynced}</span>
        </>
      ) : null}
    </p>
  );
}

interface PanelProps {
  id: string;
  open: boolean;
  entry: ActivityEntry;
  ownDevice: boolean;
  undo: ReturnType<typeof undoOf>;
  onUndo: Props['onUndo'];
}

/** What a tap opens: every change, who changed it later, the undo and the link. */
function ChangePanel({ id, open, entry, ownDevice, undo, onUndo }: PanelProps) {
  const a = t.activity;
  const [versionsOpen, setVersionsOpen] = useState(false);
  const versionsId = `${id}-versions`;
  const hasConflict = entry.conflict !== null && entry.conflict.length > 0;
  return (
    <div className="activity-panel" id={id} hidden={!open}>
      {entry.lines.map((line, i) => (
        <p className="activity-panel__line" key={i}>
          {line}
        </p>
      ))}
      {ownDevice ? <p className="activity-panel__line">{a.devices.thisDevice}</p> : null}
      {entry.laterBy === null ? null : (
        <p className="activity-panel__line">{a.panel.editedLater(entry.laterBy)}</p>
      )}
      <PanelLinks
        entry={entry}
        undo={onUndo === undefined ? null : undo}
        onUndo={onUndo}
        versions={
          hasConflict
            ? { id: versionsId, open: versionsOpen, toggle: () => setVersionsOpen(!versionsOpen) }
            : null
        }
      />
      {hasConflict && versionsOpen ? (
        <Versions id={versionsId} conflict={entry.conflict ?? []} />
      ) : null}
    </div>
  );
}

interface LinksProps {
  entry: ActivityEntry;
  undo: ReturnType<typeof undoOf>;
  onUndo: Props['onUndo'];
  /** The "Show both versions" switch of a conflict, or null. */
  versions: { id: string; open: boolean; toggle: () => void } | null;
}

/** The panel's links: the undo, "Show both versions" and the expense. */
function PanelLinks({ entry, undo, onUndo, versions }: LinksProps) {
  const a = t.activity;
  const path = targetPath(entry);
  const target = path === null ? null : entry.target;
  if (undo === null && versions === null && target === null) return null;
  return (
    <p className="activity-panel__links">
      {undo !== null && onUndo !== undefined ? (
        <button
          type="button"
          className="activity-link"
          aria-label={undo.label}
          onClick={() => onUndo(entry)}
        >
          <UndoIcon className="icon" />
          {undo.text}
        </button>
      ) : null}
      {versions === null ? null : (
        <button
          type="button"
          className="activity-link"
          aria-expanded={versions.open}
          aria-controls={versions.id}
          onClick={versions.toggle}
        >
          {versions.open ? a.conflict.hide : a.conflict.show}
        </button>
      )}
      {path !== null && target !== null ? (
        <ChildLink className="activity-link" to={path} aria-label={target.label}>
          {target.kind === 'open' ? a.panel.openExpense : a.panel.viewDeleted}
        </ChildLink>
      ) : null}
    </p>
  );
}

/** The kept and the replaced version of a conflict. */
function Versions({
  id,
  conflict,
}: {
  id: string;
  conflict: NonNullable<ActivityEntry['conflict']>;
}) {
  const c = t.activity.conflict;
  return (
    <div className="activity-versions" id={id} role="group" aria-label={c.versionsLabel}>
      {conflict.map((version) => (
        <section key={version.kind} className="activity-version">
          <h3>{version.kind === 'kept' ? c.kept : c.replaced}</h3>
          {version.lines.map((line, i) => (
            <p className="activity-panel__line" key={i}>
              {line}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}

interface SideProps {
  entry: ActivityEntry;
  open: boolean;
  undo: ReturnType<typeof undoOf>;
  onUndo: Props['onUndo'];
}

/** The end of the row: Undo on a delete, "Already undone", or the chevron of an open row. */
function RowSide({ entry, open, undo, onUndo }: SideProps) {
  const a = t.activity;
  if (entry.undo?.kind === 'done') {
    return <span className="activity-row__side activity-row__undone">{a.undo.alreadyUndone}</span>;
  }
  if (undo !== null && onUndo !== undefined) {
    return (
      <button
        type="button"
        className="activity-row__side activity-link"
        aria-label={undo.label}
        onClick={() => onUndo(entry)}
      >
        {a.undo.actionShort}
      </button>
    );
  }
  return open ? (
    <span className="activity-row__side activity-row__chevron" aria-hidden="true">
      <ChevronUpIcon className="icon" />
    </span>
  ) : null;
}
