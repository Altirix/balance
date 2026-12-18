import { useState, type ReactNode } from 'react';
import { Card } from '../../components/Card';
import { Side } from '../../components/HeaderSlot';
import { t } from '../../i18n';
import { clockOf, type ActivityEntry } from '../../features/activity';
import { ChildLink } from '../../components/ChildLink';
import { MemberAvatar } from '../../components/MemberAvatar';
import { CategoryTile, PaymentTile } from '../../components/CategoryTile';
import { ChevronUpIcon, RepeatIcon, UndoIcon } from '../../components/icons';

/** Who the avatar shows: a member with their tone, the app itself, or nobody known. */
export type RowAvatar = { kind: 'member'; name: string; tone: number } | { kind: 'system' } | null;

type OnUndo = ((entry: ActivityEntry) => void) | undefined;

interface Props {
  entry: ActivityEntry;
  avatar: RowAvatar;
  timeZone: string;
  /** ID of this device, to label its own entries. */
  ownDeviceId: string | null;
  /** Starts the undo of this entry. Missing when this device has no member (no undo). */
  onUndo?: OnUndo;
  /**
   * A wide window (board DesktopActivity): one entry at a time is picked, and its changes show in
   * the side column instead of under the row.
   */
  pick?: { on: boolean; set: () => void };
}

/** A piece of an Activity sentence; `strong` pieces are the names the row sets in bold. */
export interface SentencePart {
  text: string;
  strong: boolean;
  /** True for the subject: the row links it to the expense (gap 89). */
  subject?: boolean;
}

/**
 * Splits "Ines edited Pastéis de nata" into the author, the plain words and the subject, so the
 * row can set the two names in bold (board Activity). A name that is not in the sentence stays
 * plain: the sentence is always shown whole.
 */
export function sentenceParts(
  sentence: string,
  author: string,
  subject: string | null,
): SentencePart[] {
  const parts: SentencePart[] = [];
  let rest = sentence;
  if (author !== '' && rest.startsWith(author) && author !== subject) {
    parts.push({ text: author, strong: true });
    rest = rest.slice(author.length);
  }
  const at = subject === null || subject === '' ? -1 : rest.lastIndexOf(subject);
  if (subject !== null && at >= 0) {
    if (at > 0) parts.push({ text: rest.slice(0, at), strong: false });
    parts.push({ text: subject, strong: true, subject: true });
    rest = rest.slice(at + subject.length);
  }
  if (rest !== '') parts.push({ text: rest, strong: false });
  return parts;
}

function targetPath(entry: ActivityEntry): string | null {
  const target = entry.target;
  if (target === null) return null;
  return target.kind === 'open'
    ? `/expenses/${target.entityId}`
    : `/activity/deleted/${target.entityId}`;
}

/** The undo this row offers, or null. A delete offers it on the row, the rest in the panel. */
function undoOf(entry: ActivityEntry, onUndo: OnUndo) {
  const undo = entry.undo;
  if (undo === null || undo.kind === 'done' || onUndo === undefined) return null;
  const u = t.activity.undo;
  if (undo.kind === 'batch') {
    const s = t.splitwise.undo;
    return undo.restore
      ? { text: s.restoreConfirm, label: s.restoreActionLabel(entry.sentence) }
      : { text: t.common.undoImport, label: s.actionLabel(entry.sentence) };
  }
  if (undo.kind === 'remove')
    return { text: t.common.undoThisChange, label: u.actionLabel(entry.sentence) };
  return undo.newest
    ? { text: t.common.undoThisChange, label: u.actionLabel(entry.sentence) }
    : { text: t.activity.panel.restoreBefore, label: u.restoreBeforeLabel(entry.sentence) };
}

/**
 * One entry of the feed (boards Activity, ActivityUndo, ActivityStates), in the Expenses list's
 * language: the category or payment tile (else the author's avatar), the sentence with the names
 * in bold over one mono line of facts ending in the time, and the amount at the end. A tap opens the
 * change panel with every change and the undo; the bold name opens the expense (gap 89). A delete
 * shows a round undo button on the row.
 */
export function ActivityRow({ entry, avatar, timeZone, ownDeviceId, onUndo, pick }: Props) {
  const a = t.activity;
  const [unfolded, setOpen] = useState(false);
  const open = pick?.on ?? unfolded;
  const undo = undoOf(entry, onUndo);
  const rowUndo = entry.removal && undo !== null;
  const canOpen =
    entry.lines.length > 0 ||
    entry.target !== null ||
    entry.conflict !== null ||
    (undo !== null && !rowUndo);
  const panelId = `activity-panel-${entry.key}`;
  const parts = sentenceParts(entry.sentence, entry.author, entry.subject);
  const path = targetPath(entry);
  // The bold name opens the expense (gap 89); without a name in the sentence the panel keeps it.
  const subjectLinks = parts.some((p) => p.subject === true) && path !== null;
  const whatChanged = a.panel.whatChanged(clockOf(entry.at, timeZone));

  return (
    <li className="activity-row" data-open={open}>
      {canOpen ? (
        // Covers the row, under the name link and the buttons: a tap anywhere opens the panel.
        <button
          type="button"
          className="activity-row__toggle"
          aria-label={entry.sentence}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={pick?.set ?? (() => setOpen(!open))}
        />
      ) : null}
      <Lead entry={entry} avatar={avatar} />
      <div className="activity-row__body">
        {/* The sentence and facts beside the amount, as an expense row; the panel goes under both. */}
        <div className="activity-row__head">
          <div className="activity-row__text">
            <p className="activity-row__sentence">
              {parts.map((part, i) =>
                part.subject === true && subjectLinks && path !== null ? (
                  <ChildLink
                    key={i}
                    className="activity-row__subject"
                    to={path}
                    aria-label={entry.target?.label}
                  >
                    {part.text}
                  </ChildLink>
                ) : part.strong ? (
                  <strong key={i}>{part.text}</strong>
                ) : (
                  part.text
                ),
              )}
            </p>
            <MetaLine entry={entry} timeZone={timeZone} />
          </div>
          {entry.amount === null ? null : (
            <span className="expense-row__money activity-row__money">
              <span className="expense-row__amount">{entry.amount}</span>
            </span>
          )}
        </div>
        {entry.conflict === null ? null : (
          <p className="activity-row__conflict">{a.conflict.notice}</p>
        )}
        {canOpen ? (
          <PanelPlace picked={pick !== undefined} open={open} title={whatChanged}>
            <ChangePanel
              id={panelId}
              open={open}
              entry={entry}
              ownDevice={entry.deviceId !== null && entry.deviceId === ownDeviceId}
              undo={rowUndo || onUndo === undefined || undo === null ? null : { ...undo, onUndo }}
              link={
                subjectLinks || path === null || entry.target === null
                  ? null
                  : { ...entry.target, path }
              }
            />
          </PanelPlace>
        ) : null}
      </div>
      {entry.undo?.kind === 'done' ? (
        <span className="activity-row__side activity-row__undone">{a.undo.alreadyUndone}</span>
      ) : rowUndo && onUndo !== undefined ? (
        <button
          type="button"
          className="activity-row__side activity-row__undo"
          aria-label={a.undo.deleteLabel}
          onClick={() => onUndo(entry)}
        >
          <UndoIcon className="icon" />
        </button>
      ) : open && pick === undefined ? (
        <span className="activity-row__side activity-row__chevron" aria-hidden="true">
          <ChevronUpIcon className="icon" />
        </span>
      ) : null}
    </li>
  );
}

/**
 * What the row leads with, as on the Expenses list: the category tile of an expense or the payment
 * tile; for anything else, the author's avatar.
 */
function Lead({ entry, avatar }: { entry: ActivityEntry; avatar: RowAvatar }) {
  if (entry.tile?.kind === 'category') return <CategoryTile visual={entry.tile.visual} />;
  if (entry.tile?.kind === 'payment') return <PaymentTile />;
  return <Avatar avatar={avatar} />;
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

/** "€8.40 → €9.60 · 14:05", "split 4 ways · 23:10", then "not synced" when pending. */
function MetaLine({ entry, timeZone }: { entry: ActivityEntry; timeZone: string }) {
  const a = t.activity;
  const preview = entry.preview;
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
      {entry.meta.map((fact) => `${fact} · `).join('')}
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

/** Where the change panel goes: under the row, or for the picked entry, the side column. */
function PanelPlace({
  picked,
  open,
  title,
  children,
}: {
  picked: boolean;
  open: boolean;
  title: string;
  children: ReactNode;
}) {
  if (!picked) return children;
  if (!open) return null;
  return (
    <Side>
      <Card id="activity-changed" title={title} className="activity-changed">
        {children}
      </Card>
    </Side>
  );
}

interface PanelProps {
  id: string;
  open: boolean;
  entry: ActivityEntry;
  ownDevice: boolean;
  undo: { text: string; label: string; onUndo: (entry: ActivityEntry) => void } | null;
  /** The expense link of the panel: only when the sentence has no linked name. */
  link: (NonNullable<ActivityEntry['target']> & { path: string }) | null;
}

/** What a tap opens: every change, who changed it later, the undo, and both conflict versions. */
function ChangePanel({ id, open, entry, ownDevice, undo, link }: PanelProps) {
  const a = t.activity;
  const [versionsOpen, setVersionsOpen] = useState(false);
  const versionsId = `${id}-versions`;
  const conflict = entry.conflict ?? [];
  const line = (text: string, key: number | string) => (
    <p className="activity-panel__line" key={key}>
      {text}
    </p>
  );
  return (
    <div className="activity-panel" id={id} hidden={!open}>
      {entry.lines.map(line)}
      {ownDevice ? line(t.common.thisDevice, 'device') : null}
      {entry.laterBy === null ? null : line(a.panel.editedLater(entry.laterBy), 'later')}
      {undo === null && conflict.length === 0 && link === null ? null : (
        <p className="activity-panel__links button-row">
          {undo === null ? null : (
            <button
              type="button"
              className="button button--secondary"
              aria-label={undo.label}
              onClick={() => undo.onUndo(entry)}
            >
              <UndoIcon className="icon" />
              {undo.text}
            </button>
          )}
          {conflict.length === 0 ? null : (
            <button
              type="button"
              className="button button--secondary"
              aria-expanded={versionsOpen}
              aria-controls={versionsId}
              onClick={() => setVersionsOpen(!versionsOpen)}
            >
              {versionsOpen ? a.conflict.hide : a.conflict.show}
            </button>
          )}
          {link === null ? null : (
            <ChildLink className="button button--secondary" to={link.path} aria-label={link.label}>
              {link.kind === 'open' ? a.panel.openExpense : a.panel.viewDeleted}
            </ChildLink>
          )}
        </p>
      )}
      {conflict.length > 0 && versionsOpen ? (
        <Versions id={versionsId} conflict={conflict} />
      ) : null}
    </div>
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
    <div className="activity-versions" id={id} role="group" aria-label={t.common.bothVersions}>
      {conflict.map((version) => (
        <section key={version.kind} className="activity-version">
          <h3>{version.kind === 'kept' ? c.kept : c.replaced}</h3>
          {version.lines.map((text, i) => (
            <p className="activity-panel__line" key={i}>
              {text}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}
