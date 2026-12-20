import { useId } from 'react';
import { Money, TitleLevel } from '../../components/AmountHero';
import { ChildLink } from '../../components/ChildLink';
import { DetailField } from '../../components/DetailField';
import { UndoIcon } from '../../components/icons';
import { formatWhen, type ActivityEntry } from '../../features/activity';
import { clockOf } from '../../group/format';
import { keyedLines, type PanelRow } from '../../features/activity/lines';
import { t } from '../../i18n';
import { DeletedItem } from './DeletedView';

const c = t.activity.panel.card;

/** Where an entry's item opens. */
export type Opens = (NonNullable<ActivityEntry['target']> & { path: string }) | null;
export interface Undo {
  label: string;
  onUndo: (entry: ActivityEntry) => void;
}

/** The kept and the replaced version of a conflict. */
export function Versions({
  id,
  conflict,
}: {
  id?: string;
  conflict: NonNullable<ActivityEntry['conflict']>;
}) {
  return (
    <div className="activity-versions" id={id} role="group" aria-label={t.common.bothVersions}>
      {conflict.map((version) => (
        <section key={version.kind} className="activity-version">
          <h3>
            {version.kind === 'kept' ? t.activity.conflict.kept : t.activity.conflict.replaced}
          </h3>
          {keyedLines(version.lines).map((line) => (
            <p className="text-meta activity-panel__line" key={line.key}>
              {line.text}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}

/**
 * The change card of a wide window (board DesktopActivity), built from the Expense detail parts:
 * the item's name and amount, its fields (or the changed ones, old value struck through), who
 * made the change and when, then Undo change and the item's link side by side. A deleted item
 * shows in the card as its deleted screen does (struck title, who deleted it, shares, Restore),
 * since it has no screen of its own to open. A conflict shows both versions under them.
 */
export function ChangeCard({
  entry,
  timeZone,
  ownDevice,
  undo,
  link,
}: {
  entry: ActivityEntry;
  timeZone: string;
  ownDevice: boolean;
  undo: Undo | null;
  link: Opens;
}) {
  const sectionId = useId();
  const conflict = entry.conflict ?? [];
  const change: [string, string][] = [
    [c.what, entry.what || entry.sentence],
    [c.by, ownDevice ? c.byOnDevice(entry.author) : entry.author],
    [c.when, formatWhen(entry.at, timeZone)],
  ];
  if (entry.laterBy !== null) change.push([c.later, c.editedAgain(entry.laterBy)]);
  const deleted = entry.target?.kind === 'deleted' ? entry.target.entityId : null;
  const opens = deleted === null ? link : null;
  const body = (
    <>
      {entry.rows.length === 0 || (deleted !== null && entry.factRows) ? null : (
        <dl className="detail-list">
          {entry.rows.map((row) => (
            <Row row={row} key={'text' in row ? row.text : row.label} />
          ))}
        </dl>
      )}
      <section className="card-section" aria-labelledby={sectionId}>
        <h3 id={sectionId} className="text-meta text-caps section-label">
          {c.section}
        </h3>
        <dl className="detail-list">
          {change.map(([label, value]) => (
            <DetailField key={label} label={label}>
              {value}
            </DetailField>
          ))}
        </dl>
      </section>
      {undo === null && opens === null ? null : (
        <div className="button-row button-row--fill">
          {undo === null ? null : (
            <button
              type="button"
              className="button button--secondary"
              aria-label={undo.label}
              onClick={() => undo.onUndo(entry)}
            >
              <UndoIcon className="icon" />
              {c.undo}
            </button>
          )}
          {opens === null ? null : (
            <ChildLink
              className="button button--secondary"
              to={opens.path}
              aria-label={opens.label}
            >
              {t.activity.panel.openExpense}
            </ChildLink>
          )}
        </div>
      )}
    </>
  );
  return (
    <section
      className="expense-detail activity-card"
      id="activity-changed"
      aria-label={c.label(clockOf(entry.at, timeZone))}
    >
      {deleted === null ? (
        <>
          <div className="amount-hero-text">
            <h2 className="amount-hero__title">{entry.subject ?? entry.sentence}</h2>
            {entry.amount === null ? null : (
              <p className="amount-hero__amount">
                <Money text={entry.amount} />
              </p>
            )}
          </div>
          {body}
        </>
      ) : (
        <TitleLevel value={2}>
          <DeletedItem entityId={deleted} onRestored={() => undefined}>
            {body}
          </DeletedItem>
        </TitleLevel>
      )}
      {conflict.length === 0 ? null : <Versions conflict={conflict} />}
    </section>
  );
}

/** A field and its value, a changed field (old value struck through), or a line on its own. */
function Row({ row }: { row: PanelRow }) {
  if ('text' in row) return <DetailField label={row.text} />;
  if ('value' in row) {
    return (
      <DetailField label={row.label} lead={row.lead}>
        {row.value}
      </DetailField>
    );
  }
  return (
    <DetailField label={row.label}>
      <span className="sr-only">{t.activity.meta.previewLabel(row.from, row.to)}</span>
      <span aria-hidden="true">
        <s className="activity-row__was">{row.from}</s> → {row.to}
      </span>
    </DetailField>
  );
}
