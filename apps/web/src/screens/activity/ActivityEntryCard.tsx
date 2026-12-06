import { useState } from 'react';
import { Link } from 'react-router-dom';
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
  const [versionsOpen, setVersionsOpen] = useState(false);
  const clock = clockOf(entry.at, timeZone);
  const device = deviceLabel(entry, ownDeviceId);
  const path = targetPath(entry);
  const preview = entry.lines[0] ?? null;
  const showUndo = entry.undo !== null && (entry.undo.kind === 'done' || onUndo !== undefined);
  const more = entry.lines.slice(1);
  const canOpen = more.length > 0 || device !== null || path !== null;
  const detailsId = `activity-lines-${entry.key}`;
  const versionsId = `activity-versions-${entry.key}`;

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
          {entry.undo?.kind === 'available' && onUndo !== undefined ? (
            <button
              type="button"
              className="activity-link-button activity-undo"
              aria-label={
                entry.undo.newest
                  ? a.undo.actionLabel(entry.sentence)
                  : a.undo.restoreBeforeLabel(entry.sentence)
              }
              onClick={() => onUndo(entry)}
            >
              {entry.undo.newest ? a.undo.actionShort : a.undo.restoreBeforeShort}
            </button>
          ) : entry.undo?.kind === 'batch' && onUndo !== undefined ? (
            <button
              type="button"
              className="activity-link-button activity-undo"
              aria-label={t.splitwise.undo.actionLabel(entry.sentence)}
              onClick={() => onUndo(entry)}
            >
              {t.splitwise.undo.action}
            </button>
          ) : entry.undo?.kind === 'done' ? (
            <span className="activity-undone">{a.undo.alreadyUndone}</span>
          ) : null}
        </div>
      ) : null}

      {entry.conflict === null ? null : (
        <p className="activity-entry__conflict">{a.conflict.notice}</p>
      )}

      <div className="activity-entry__details" id={detailsId} hidden={!open}>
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

      {entry.conflict !== null && entry.conflict.length > 0 ? (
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
