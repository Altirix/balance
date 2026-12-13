import { useState } from 'react';
import { t } from '../../i18n';
import type { ActivityEntry } from '../../features/activity';
import { clockOf } from './days';
import { ChildLink } from '../../components/ChildLink';

interface Props {
  entry: ActivityEntry;
  timeZone: string;
  /** ID of this device, to label its own entries. */
  ownDeviceId: string | null;
  /** Starts the undo of this entry. Missing when this device has no member (no undo). */
  onUndo?: (entry: ActivityEntry) => void;
}

function deviceLabel(entry: ActivityEntry, ownDeviceId: string | null): string | null {
  const a = t.activity;
  if (entry.deviceId === 'system') return a.devices.system;
  if (entry.deviceId !== null && entry.deviceId === ownDeviceId) return a.devices.thisDevice;
  return null;
}

function targetPath(entry: ActivityEntry): string | null {
  const target = entry.target;
  if (target === null) return null;
  return target.kind === 'open'
    ? `/expenses/${target.entityId}`
    : `/activity/deleted/${target.entityId}`;
}

/**
 * One entry of the feed. Closed it is two quiet lines: who and what with the time, then the
 * first fact (usually the amount) and the undo button. The row opens to the full detail.
 */
export function ActivityEntryCard({ entry, timeZone, ownDeviceId, onUndo }: Props) {
  const a = t.activity;
  const [open, setOpen] = useState(false);
  const clock = clockOf(entry.at, timeZone);
  const device = deviceLabel(entry, ownDeviceId);
  const path = targetPath(entry);
  const preview = entry.lines[0] ?? null;
  const showUndo = entry.undo !== null && (entry.undo.kind === 'done' || onUndo !== undefined);
  const more = entry.lines.slice(1);
  const canOpen = more.length > 0 || device !== null || path !== null;
  const detailsId = `activity-lines-${entry.key}`;

  const headline = (
    <>
      <span className="activity-entry__sentence">{entry.sentence}</span>
      {entry.pending ? <span className="activity-badge">{a.pending}</span> : null}
    </>
  );

  return (
    <li className="activity-entry">
      <div className="activity-entry__row">
        {canOpen ? (
          <button
            type="button"
            className="activity-entry__toggle"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen(!open)}
          >
            {headline}
          </button>
        ) : (
          <span className="activity-entry__toggle">{headline}</span>
        )}
        <time className="activity-entry__time" dateTime={entry.at}>
          {clock}
        </time>
      </div>

      {preview !== null || showUndo || entry.amount !== null ? (
        <div className="activity-entry__row">
          <span className="activity-entry__preview">{preview}</span>
          {entry.amount !== null ? (
            <span className="activity-entry__amount">{entry.amount}</span>
          ) : null}
          <UndoAction entry={entry} onUndo={onUndo} />
        </div>
      ) : null}

      {entry.conflict === null ? null : (
        <p className="activity-entry__conflict">{a.conflict.notice}</p>
      )}

      <EntryDetails
        id={detailsId}
        open={open}
        more={more}
        device={device}
        entry={entry}
        path={path}
      />

      {entry.conflict !== null ? (
        <ConflictVersions entry={entry} conflict={entry.conflict} />
      ) : null}
    </li>
  );
}

/** Undo, restore-before or undo-import, or the note that the entry is already undone. */
function UndoAction({ entry, onUndo }: Pick<Props, 'entry' | 'onUndo'>) {
  const a = t.activity;
  const undo = entry.undo;
  if (undo?.kind === 'done') return <span className="activity-undone">{a.undo.alreadyUndone}</span>;
  if (undo === null || onUndo === undefined) return null;
  const [label, text] =
    undo.kind === 'available'
      ? undo.newest
        ? [a.undo.actionLabel(entry.sentence), a.undo.actionShort]
        : [a.undo.restoreBeforeLabel(entry.sentence), a.undo.restoreBeforeShort]
      : [t.splitwise.undo.actionLabel(entry.sentence), t.splitwise.undo.action];
  return (
    <button
      type="button"
      className="activity-link-button activity-undo"
      aria-label={label}
      onClick={() => onUndo(entry)}
    >
      {text}
    </button>
  );
}

interface EntryDetailsProps {
  id: string;
  open: boolean;
  more: readonly string[];
  device: string | null;
  entry: ActivityEntry;
  path: string | null;
}

/** The opened part: the other facts, the device, and the link to the expense. */
function EntryDetails({ id, open, more, device, entry, path }: EntryDetailsProps) {
  return (
    <div className="activity-entry__details" id={id} hidden={!open}>
      {more.length > 0 ? (
        <ul className="activity-entry__lines">
          {more.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : null}
      {device === null ? null : <p className="activity-entry__device">{device}</p>}
      {path !== null && entry.target !== null ? (
        <ChildLink className="activity-link-button" to={path}>
          {entry.target.label}
        </ChildLink>
      ) : null}
    </div>
  );
}

type Conflict = NonNullable<ActivityEntry['conflict']>;

/** "Show both versions" of a conflict, and the kept and replaced versions when open. */
function ConflictVersions({ entry, conflict }: { entry: ActivityEntry; conflict: Conflict }) {
  const a = t.activity;
  const [versionsOpen, setVersionsOpen] = useState(false);
  const versionsId = `activity-versions-${entry.key}`;
  return (
    <>
      {conflict.length > 0 ? (
        <div className="activity-entry__actions">
          <button
            type="button"
            className="activity-link-button"
            aria-expanded={versionsOpen}
            aria-controls={versionsId}
            onClick={() => setVersionsOpen(!versionsOpen)}
          >
            {versionsOpen ? a.conflict.hide : a.conflict.show}
          </button>
        </div>
      ) : null}
      {versionsOpen ? (
        <div
          className="activity-versions"
          id={versionsId}
          role="group"
          aria-label={a.conflict.versionsLabel}
        >
          {conflict.map((version) => (
            <section key={version.kind} className="activity-version">
              <h3>{version.kind === 'kept' ? a.conflict.kept : a.conflict.replaced}</h3>
              <ul>
                {version.lines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : null}
    </>
  );
}
