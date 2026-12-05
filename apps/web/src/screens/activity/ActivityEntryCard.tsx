import { useState } from 'react';
import { Link } from 'react-router-dom';
import { t } from '../../i18n';
import { formatWhen, type ActivityEntry } from '../../features/activity';

/** Lines that an entry shows before the member opens the rest. */
const COLLAPSED_LINES = 2;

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

/** One entry of the feed: sentence, time and device, change summary, conflict notice. */
export function ActivityEntryCard({ entry, timeZone, ownDeviceId, onUndo }: Props) {
  const a = t.activity;
  const [open, setOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const when = formatWhen(entry.at, timeZone);
  const device = deviceLabel(entry, ownDeviceId);
  const hidden = Math.max(0, entry.lines.length - COLLAPSED_LINES);
  const lines = open ? entry.lines : entry.lines.slice(0, COLLAPSED_LINES);
  const path = targetPath(entry);
  const showUndo = entry.undo !== null && (entry.undo.kind === 'done' || onUndo !== undefined);
  const detailsId = `activity-lines-${entry.key}`;
  const versionsId = `activity-versions-${entry.key}`;

  return (
    <li className="activity-entry">
      <p className="activity-entry__sentence">{entry.sentence}</p>
      <p className="activity-entry__meta">
        <time dateTime={entry.at}>{when}</time>
        {device === null ? null : <span>{` · ${device}`}</span>}
        {entry.pending ? <span className="activity-badge">{a.pending}</span> : null}
      </p>

      {entry.conflict === null ? null : (
        <p className="activity-entry__conflict">{a.conflict.notice}</p>
      )}

      {lines.length > 0 || showUndo ? (
        <div className="activity-entry__body">
          {lines.length > 0 ? (
            <ul className="activity-entry__lines" id={detailsId}>
              {lines.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          ) : null}
          <div className="activity-entry__action">
            {entry.undo?.kind === 'available' && onUndo !== undefined ? (
              <button
                type="button"
                className="button button--secondary activity-undo"
                aria-label={
                  entry.undo.newest
                    ? a.undo.actionLabel(entry.sentence)
                    : a.undo.restoreBeforeLabel(entry.sentence)
                }
                onClick={() => onUndo(entry)}
              >
                {entry.undo.newest ? a.undo.action : a.undo.restoreBefore}
              </button>
            ) : entry.undo?.kind === 'batch' && onUndo !== undefined ? (
              <button
                type="button"
                className="button button--secondary activity-undo"
                aria-label={t.splitwise.undo.actionLabel(entry.sentence)}
                onClick={() => onUndo(entry)}
              >
                {t.splitwise.undo.action}
              </button>
            ) : entry.undo?.kind === 'done' ? (
              <span className="activity-undone">{a.undo.alreadyUndone}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="activity-entry__actions">
        {hidden > 0 ? (
          <button
            type="button"
            className="activity-link-button"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen(!open)}
          >
            {open ? a.details.hide : a.details.show(hidden)}
          </button>
        ) : null}
        {entry.conflict !== null && entry.conflict.length > 0 ? (
          <button
            type="button"
            className="activity-link-button"
            aria-expanded={versionsOpen}
            aria-controls={versionsId}
            onClick={() => setVersionsOpen(!versionsOpen)}
          >
            {versionsOpen ? a.conflict.hide : a.conflict.show}
          </button>
        ) : null}
        {path !== null && entry.target !== null ? (
          <Link className="activity-link-button" to={path}>
            {entry.target.label}
          </Link>
        ) : null}
      </div>

      {versionsOpen && entry.conflict !== null ? (
        <div
          className="activity-versions"
          id={versionsId}
          role="group"
          aria-label={a.conflict.versionsLabel}
        >
          {entry.conflict.map((version) => (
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
    </li>
  );
}
