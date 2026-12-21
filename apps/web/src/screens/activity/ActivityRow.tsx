import { memo, useState } from 'react';
import { ChildLink } from '../../components/ChildLink';
import { CategoryTile, PaymentTile } from '../../components/CategoryTile';
import { Side } from '../../components/HeaderSlot';
import { ChevronUpIcon, RepeatIcon, UndoIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { type ActivityEntry, type RowAvatar } from '../../features/activity';
import { clockOf } from '../../group/format';
import { keyedLines } from '../../features/activity/lines';
import { t } from '../../i18n';
import { ChangeCard, Versions, type Opens, type Undo } from './ChangeCard';
import '../../styles/reach-row.css';

const a = t.activity;
type OnUndo = ((entry: ActivityEntry) => void) | undefined;

/** A piece of an Activity sentence; `strong` pieces are the names the row sets in bold. */
interface SentencePart {
  text: string;
  strong: boolean;
  /** The subject: the row links it to the expense (gap 89). */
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

/** The undo this row offers, or null. A delete offers it on the row, the rest in the panel. */
function undoOf(entry: ActivityEntry, onUndo: OnUndo) {
  const undo = entry.undo;
  if (undo === null || undo.kind === 'done' || onUndo === undefined) return null;
  const u = a.undo;
  if (undo.kind === 'batch') {
    const s = t.splitwise.undo;
    return undo.restore
      ? { text: s.restoreConfirm, label: s.restoreActionLabel(entry.sentence) }
      : { text: t.common.undoImport, label: s.actionLabel(entry.sentence) };
  }
  return undo.kind === 'remove' || undo.newest
    ? { text: t.common.undoThisChange, label: u.actionLabel(entry.sentence) }
    : { text: a.panel.restoreBefore, label: u.restoreBeforeLabel(entry.sentence) };
}

/** What the row offers: the undo on the row (a delete) or in the panel, and whether it opens. */
function rowState(entry: ActivityEntry, onUndo: OnUndo) {
  const undo = undoOf(entry, onUndo);
  const rowUndo = entry.removal && undo !== null;
  const panelUndo = rowUndo || onUndo === undefined || undo === null ? null : { ...undo, onUndo };
  const canOpen =
    entry.lines.length > 0 ||
    entry.target !== null ||
    entry.conflict !== null ||
    panelUndo !== null;
  return { rowUndo, canOpen, panelUndo };
}

function linkOf(target: ActivityEntry['target']): Opens {
  return (
    target && {
      ...target,
      path:
        target.kind === 'open'
          ? `/expenses/${target.entityId}`
          : `/activity/deleted/${target.entityId}`,
    }
  );
}

/** The entry picked on a wide window is the row open beside the list, tinted as on Expenses. */
function pickedMark(pick: { on: boolean } | undefined): 'true' | undefined {
  return pick?.on === true ? 'true' : undefined;
}

/**
 * One entry of the feed (boards Activity, ActivityUndo, ActivityStates), in the Expenses list's
 * language: the category or payment tile (else the author's avatar), the sentence with the names
 * in bold over one mono line of facts ending in the time, and the amount at the end. A tap opens
 * the change panel with every change and the undo; the bold name opens the expense (gap 89). A
 * delete shows a round undo button on the row. `onUndo` is missing when this device has no member.
 * On a wide window (board DesktopActivity) one entry at a time is picked (`pick.on`) and its
 * changes show in the side column instead of under the row.
 * Memoized: the feed passes the same entry, avatar and callbacks while they stay the same, so a
 * page more, an unfolded row or an open dialog does not draw every row again.
 */
export const ActivityRow = memo(function ActivityRow({
  entry,
  avatar,
  timeZone,
  ownDeviceId,
  onUndo,
  pick,
}: {
  entry: ActivityEntry;
  avatar: RowAvatar;
  timeZone: string;
  ownDeviceId: string | null;
  onUndo?: OnUndo;
  pick?: { on: boolean; set: (key: string) => void } | undefined;
}) {
  const [unfolded, setOpen] = useState(false);
  const open = pick?.on ?? unfolded;
  const { rowUndo, canOpen, panelUndo } = rowState(entry, onUndo);
  const panelId = `activity-panel-${entry.key}`;
  const parts = sentenceParts(entry.sentence, entry.author, entry.subject);
  const link = linkOf(entry.target);
  // The bold name opens the expense (gap 89); without a name in the sentence the panel keeps it.
  const subjectLinks = parts.some((p) => p.subject === true) && link !== null;
  const ownDevice = entry.deviceId !== null && entry.deviceId === ownDeviceId;
  return (
    <div className="reach-row activity-row" aria-current={pickedMark(pick)}>
      {canOpen ? (
        // Covers the row, under the name link and the buttons: a tap anywhere opens the panel.
        <button
          type="button"
          className="activity-row__toggle"
          aria-label={entry.sentence}
          aria-expanded={open}
          aria-controls={pick === undefined ? panelId : 'activity-changed'}
          onClick={pick === undefined ? () => setOpen(!open) : () => pick.set(entry.key)}
        />
      ) : null}
      <Lead entry={entry} avatar={avatar} />
      <div className="activity-row__body">
        <div className="activity-row__head">
          <div className="activity-row__text">
            <Sentence parts={parts} link={subjectLinks ? link : null} />
            <MetaLine entry={entry} timeZone={timeZone} />
          </div>
          {entry.amount === null ? null : (
            <span className="expense-row__money activity-row__money">
              <span className="text-amount expense-row__amount">{entry.amount}</span>
            </span>
          )}
        </div>
        {entry.conflict === null ? null : (
          <p className="activity-row__conflict">{a.conflict.notice}</p>
        )}
        {!canOpen ? null : pick === undefined ? (
          <ChangePanel
            id={panelId}
            open={open}
            entry={entry}
            ownDevice={ownDevice}
            undo={panelUndo}
            link={subjectLinks ? null : link}
          />
        ) : open ? (
          <Side>
            <ChangeCard
              entry={entry}
              timeZone={timeZone}
              ownDevice={ownDevice}
              undo={panelUndo}
              link={link}
            />
          </Side>
        ) : null}
      </div>
      <RowSide
        entry={entry}
        onRowUndo={rowUndo ? onUndo : undefined}
        chevron={open && pick === undefined}
      />
    </div>
  );
});

/** The sentence, names in bold; the subject links to the expense when `link` is given. */
function Sentence({ parts, link }: { parts: readonly SentencePart[]; link: Opens }) {
  return (
    <p className="activity-row__sentence">
      {keyedLines(parts.map((part) => part.text)).map(({ key }, i) => {
        const part = parts[i];
        if (part?.subject === true && link !== null) {
          return (
            <ChildLink
              key={key}
              className="activity-row__subject"
              to={link.path}
              aria-label={link.label}
            >
              {part.text}
            </ChildLink>
          );
        }
        return part?.strong === true ? <strong key={key}>{part.text}</strong> : part?.text;
      })}
    </p>
  );
}

/** The row's end: "Already undone", the round undo of a delete, or the open panel's chevron. */
function RowSide({
  entry,
  onRowUndo,
  chevron,
}: {
  entry: ActivityEntry;
  onRowUndo: OnUndo;
  chevron: boolean;
}) {
  if (entry.undo?.kind === 'done') {
    return <span className="activity-row__side activity-row__undone">{a.undo.alreadyUndone}</span>;
  }
  if (onRowUndo !== undefined) {
    return (
      <button
        type="button"
        className="activity-row__side activity-row__undo"
        aria-label={a.undo.deleteLabel}
        onClick={() => onRowUndo(entry)}
      >
        <UndoIcon className="icon" />
      </button>
    );
  }
  return chevron ? (
    <span className="activity-row__side activity-row__chevron" aria-hidden="true">
      <ChevronUpIcon className="icon" />
    </span>
  ) : null;
}

/** The category tile of an expense, the payment tile, or else the author's avatar. */
function Lead({ entry, avatar }: { entry: ActivityEntry; avatar: RowAvatar }) {
  if (entry.tile?.kind === 'category') return <CategoryTile visual={entry.tile.visual} />;
  if (entry.tile?.kind === 'payment') return <PaymentTile />;
  if (avatar?.kind === 'member') {
    return <MemberAvatar name={avatar.name} index={avatar.tone} size="tile" />;
  }
  return (
    <span className="activity-row__avatar--plain" aria-hidden="true">
      {avatar?.kind === 'system' ? <RepeatIcon className="icon" /> : '?'}
    </span>
  );
}

/** "€8.40 → €9.60 · 14:05", "split 4 ways · 23:10", then "not synced" when pending. */
function MetaLine({ entry, timeZone }: { entry: ActivityEntry; timeZone: string }) {
  const preview = entry.preview;
  return (
    <p className="text-meta activity-row__meta">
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

/** What a tap opens on a phone: every change, who changed it later, the undo, both conflict versions. */
function ChangePanel(props: {
  id: string;
  open: boolean;
  entry: ActivityEntry;
  ownDevice: boolean;
  undo: (Undo & { text: string }) | null;
  /** The expense link: only when the sentence has no linked name. */
  link: Opens;
}) {
  const { id, entry, undo, link } = props;
  const [versionsOpen, setVersionsOpen] = useState(false);
  const versionsId = `${id}-versions`;
  const conflict = entry.conflict ?? [];
  const line = (text: string, key: string) => (
    <p className="text-meta activity-panel__line" key={key}>
      {text}
    </p>
  );
  return (
    <div className="activity-panel" id={id} hidden={!props.open}>
      {keyedLines(entry.lines).map((x) => line(x.text, x.key))}
      {props.ownDevice ? line(t.common.thisDevice, 'device') : null}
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
