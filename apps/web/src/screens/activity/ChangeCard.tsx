import { useId } from 'react';
import { Money } from '../../components/AmountHero';
import { ChildLink } from '../../components/ChildLink';
import { UndoIcon } from '../../components/icons';
import { clockOf, formatWhen, type ActivityEntry } from '../../features/activity';
import type { PanelRow } from '../../features/activity/lines';
import { t } from '../../i18n';
import { Versions } from './Versions';

interface Props {
  entry: ActivityEntry;
  timeZone: string;
  ownDevice: boolean;
  undo: { label: string; onUndo: (entry: ActivityEntry) => void } | null;
  /** Where the item opens: the expense, or the read-only view of a deleted one. */
  link: (NonNullable<ActivityEntry['target']> & { path: string }) | null;
}

/**
 * The change card of a wide window (board DesktopActivity), built from the Expense detail parts:
 * the item's name and amount, its fields (or the changed ones, old value struck through), who
 * made the change and when, then Undo change and the item's link side by side. A conflict shows
 * both versions under them.
 */
export function ChangeCard({ entry, timeZone, ownDevice, undo, link }: Props) {
  const c = t.activity.panel.card;
  const sectionId = useId();
  const conflict = entry.conflict ?? [];
  const change: [string, string][] = [
    [c.what, entry.what || entry.sentence],
    [c.by, ownDevice ? c.byOnDevice(entry.author) : entry.author],
    [c.when, formatWhen(entry.at, timeZone)],
  ];
  if (entry.laterBy !== null) change.push([c.later, c.editedAgain(entry.laterBy)]);
  return (
    <section
      className="expense-detail activity-card"
      id="activity-changed"
      aria-label={c.label(clockOf(entry.at, timeZone))}
    >
      <div className="amount-hero-text">
        <h2 className="amount-hero__title">{entry.subject ?? entry.sentence}</h2>
        {entry.amount === null ? null : (
          <p className="amount-hero__amount">
            <Money text={entry.amount} />
          </p>
        )}
      </div>
      {entry.rows.length === 0 ? null : (
        <dl className="detail-list">
          {entry.rows.map((row) => (
            <Row row={row} key={'text' in row ? row.text : row.label} />
          ))}
        </dl>
      )}
      <section className="card-section" aria-labelledby={sectionId}>
        <h3 id={sectionId} className="section-label">
          {c.section}
        </h3>
        <dl className="detail-list">
          {change.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {undo === null && link === null ? null : (
        <div className="detail-actions__row">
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
          {link === null ? null : (
            <ChildLink className="button button--secondary" to={link.path} aria-label={link.label}>
              {link.kind === 'open' ? t.activity.panel.openExpense : t.activity.panel.viewDeleted}
            </ChildLink>
          )}
        </div>
      )}
      {conflict.length === 0 ? null : <Versions conflict={conflict} />}
    </section>
  );
}

/** A field and its value, a changed field (old value struck through), or a line on its own. */
function Row({ row }: { row: PanelRow }) {
  if ('text' in row) {
    return (
      <div>
        <dt>{row.text}</dt>
      </div>
    );
  }
  return (
    <div>
      <dt>{row.label}</dt>
      {'value' in row ? (
        <dd>{row.value}</dd>
      ) : (
        <dd>
          <span className="sr-only">{t.activity.meta.previewLabel(row.from, row.to)}</span>
          <span aria-hidden="true">
            <s className="activity-row__was">{row.from}</s> → {row.to}
          </span>
        </dd>
      )}
    </div>
  );
}
