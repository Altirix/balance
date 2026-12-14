import type { CompareSide, RowChoice } from '@balance/core';
import { t } from '../../i18n';
import type { MarkInfo, ReviewMarks } from '../../features/scan/compare';
import { ReadingText, TotalsTable } from './CompareParts';
import { PeekCanvas, type PeekTarget } from '../receipt-pictures/LinePeek';

/*
 * The marks of the review: where the two readers disagree, in place. A mark is a button with an
 * icon and words ("Readers differ"). It opens a small panel under the line with both readings and
 * one tap to take either. Nothing here leaves the screen.
 */

/** Id of the button of a mark, for the jump to the next one. */
export const markButtonId = (id: string): string => `scan-mark-${id}`;

/** What the mark says, by kind and state. */
function markText(info: MarkInfo): string {
  const r = t.scan.compare.review;
  if (info.resolved) return r.checked;
  if (info.row.kind === 'only_a') return r.onlyDevice;
  if (info.row.kind === 'only_b') return r.onlyServer;
  return t.common.readersDiffer;
}

function lineName(info: MarkInfo): string {
  const name = (info.row.a ?? info.row.b)?.name.trim() ?? '';
  return name === '' ? t.common.unnamedLine : name;
}

interface LineMarkProps {
  info: MarkInfo;
  currency: string;
  open: boolean;
  onToggle: () => void;
  onPick: (choice: RowChoice) => void;
  onSettle: () => void;
  /** Where the line was read, shown beside the two readings. Null: no picture. */
  peek?: PeekTarget | null;
  /** A side waiting for a yes, because the line was changed by hand. Null: none. */
  confirm?: RowChoice | null;
  onConfirm?: () => void;
  onCancelConfirm?: () => void;
}

/** One mark with its panel. */
export function LineMark({
  info,
  currency,
  open,
  onToggle,
  onPick,
  onSettle,
  peek = null,
  confirm = null,
  onConfirm,
  onCancelConfirm,
}: LineMarkProps) {
  const r = t.scan.compare.review;
  const { row } = info;
  const only = row.kind === 'only_a' || row.kind === 'only_b';
  const panelId = `${markButtonId(row.id)}-panel`;
  const name = lineName(info);
  const text = markText(info);
  const state = info.resolved ? 'resolved' : 'open';
  return (
    <div className="compare-mark" data-state={state} data-kind={row.kind}>
      <button
        id={markButtonId(row.id)}
        type="button"
        className="compare-mark__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={r.markName(text, info.present ? name : r.ghostLabel(name))}
        onClick={onToggle}
      >
        <span className="compare-mark__icon" aria-hidden="true">
          {info.resolved ? '✓' : '!'}
        </span>
        <span className="compare-mark__text">{text}</span>
        <span className="compare-mark__caret" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>
      {!info.present ? (
        <p className="compare-mark__ghost" data-testid="compare-ghost">
          <span className="compare-mark__ghost-note">{r.notOnScreen}</span>{' '}
          <ReadingText item={(row.a ?? row.b)!} fields={[]} currency={currency} />
        </p>
      ) : null}
      {open ? (
        <div
          id={panelId}
          className="compare-panel"
          role="group"
          aria-label={r.markName(text, name)}
        >
          {peek !== null ? (
            <figure className="compare-panel__peek" data-testid="compare-peek">
              <figcaption>{t.pictures.peek.besideReadings}</figcaption>
              <PeekCanvas target={peek} />
            </figure>
          ) : null}
          {confirm !== null ? (
            <ConfirmEdited confirm={confirm} onConfirm={onConfirm} onCancel={onCancelConfirm} />
          ) : null}
          {only ? (
            <OnlyOneSide info={info} currency={currency} onPick={onPick} />
          ) : (
            <BothSides info={info} currency={currency} onPick={onPick} onSettle={onSettle} />
          )}
        </div>
      ) : null}
    </div>
  );
}

/** A side waits for a yes, because the line was changed by hand. */
function ConfirmEdited({
  confirm,
  onConfirm,
  onCancel,
}: {
  confirm: RowChoice;
  onConfirm?: () => void;
  onCancel?: () => void;
}) {
  const r = t.scan.compare.review;
  return (
    <div className="stack" role="alert" data-testid="compare-confirm">
      <p className="compare-panel__only">{r.confirmEdited}</p>
      <div className="compare-panel__actions">
        <button type="button" className="button" onClick={onConfirm}>
          {confirm === 'drop' ? r.confirmRemove : r.confirmReplace}
        </button>
        <button type="button" className="button button--secondary" onClick={onCancel}>
          {r.confirmKeep}
        </button>
      </div>
    </div>
  );
}

interface SideProps {
  info: MarkInfo;
  currency: string;
  onPick: (choice: RowChoice) => void;
}

/** A line only one reader found: keep it or remove it. */
function OnlyOneSide({ info, currency, onPick }: SideProps) {
  const r = t.scan.compare.review;
  const c = t.scan.compare;
  const { row } = info;
  const side: CompareSide = row.kind === 'only_a' ? 'a' : 'b';
  return (
    <>
      <p className="compare-panel__only">
        {r.onlyHere(side === 'a' ? c.deviceLower : c.serverLower)}{' '}
        <ReadingText item={(row.a ?? row.b)!} fields={[]} currency={currency} />
      </p>
      <div className="compare-panel__actions">
        <button
          type="button"
          className="button button--secondary"
          aria-pressed={info.explicit && info.choice === side}
          onClick={() => onPick(side)}
        >
          {t.common.keep}
        </button>
        <button
          type="button"
          className="button button--secondary"
          aria-pressed={info.explicit && info.choice !== side}
          onClick={() => onPick('drop')}
        >
          {t.common.remove}
        </button>
      </div>
    </>
  );
}

/** Both readings side by side: use either, or say the line looks right. */
function BothSides({ info, currency, onPick, onSettle }: SideProps & { onSettle: () => void }) {
  const r = t.scan.compare.review;
  const { row } = info;
  return (
    <>
      <dl className="compare-panel__sides">
        <div>
          <dt>{r.deviceReading}</dt>
          <dd>
            {row.a === null ? null : (
              <ReadingText item={row.a} fields={row.fields} currency={currency} />
            )}
          </dd>
        </div>
        <div>
          <dt>{r.serverReading}</dt>
          <dd>
            {row.b === null ? null : (
              <ReadingText item={row.b} fields={row.fields} currency={currency} />
            )}
          </dd>
        </div>
      </dl>
      <div className="compare-panel__actions">
        <button
          type="button"
          className="button button--secondary"
          aria-pressed={info.explicit && info.choice === 'a'}
          onClick={() => onPick('a')}
        >
          {r.useDevice}
        </button>
        <button
          type="button"
          className="button button--secondary"
          aria-pressed={info.explicit && info.choice === 'b'}
          onClick={() => onPick('b')}
        >
          {r.useServer}
        </button>
        <button type="button" className="button button--ghost" onClick={onSettle}>
          {r.looksRight}
        </button>
      </div>
    </>
  );
}

interface TotalsMarkProps {
  marks: ReviewMarks;
  open: boolean;
  onToggle: () => void;
  onPick: (side: CompareSide) => void;
  onSettle: () => void;
}

/** The mark of the totals block and the tax table. */
export function TotalsMark({ marks, open, onToggle, onPick, onSettle }: TotalsMarkProps) {
  const r = t.scan.compare.review;
  const { totals } = marks;
  if (!totals.differs) return null;
  const text = totals.resolved ? r.checked : r.totalsMark;
  const panelId = `${markButtonId('totals')}-panel`;
  return (
    <div
      className="compare-mark"
      data-state={totals.resolved ? 'resolved' : 'open'}
      data-kind="totals"
    >
      <button
        id={markButtonId('totals')}
        type="button"
        className="compare-mark__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={r.markName(text, t.common.totalsAndTaxTable)}
        onClick={onToggle}
      >
        <span className="compare-mark__icon" aria-hidden="true">
          {totals.resolved ? '✓' : '!'}
        </span>
        <span className="compare-mark__text">{text}</span>
        <span className="compare-mark__caret" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>
      {open ? (
        <div
          id={panelId}
          className="compare-panel"
          role="group"
          aria-label={r.markName(text, t.common.totalsAndTaxTable)}
        >
          <TotalsTable device={marks.device} server={marks.server} fields={totals.fields} />
          <div className="compare-panel__actions">
            <button type="button" className="button button--secondary" onClick={() => onPick('a')}>
              {r.totalsDevice}
            </button>
            <button type="button" className="button button--secondary" onClick={() => onPick('b')}>
              {r.totalsServer}
            </button>
            <button type="button" className="button button--ghost" onClick={onSettle}>
              {r.looksRight}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface SummaryProps {
  marks: ReviewMarks;
  onNext: () => void;
  onCompareAll: () => void;
}

/** The count at the top of the review, a jump to the next difference, and the way to the full view. */
export function CompareSummary({ marks, onNext, onCompareAll }: SummaryProps) {
  const r = t.scan.compare.review;
  const totalsOpen = marks.unresolved.includes('totals');
  const done = marks.unresolved.length === 0;
  return (
    <section
      className="compare-summary"
      aria-label={t.scan.compare.view.readers}
      data-testid="compare-summary"
    >
      <p
        role="status"
        className="compare-summary__text"
        data-testid="compare-count"
        data-count={marks.unresolvedLines}
      >
        <span className="compare-mark__icon" aria-hidden="true">
          {done ? '✓' : '!'}
        </span>{' '}
        {done ? r.allChecked : r.summary(marks.unresolvedLines, totalsOpen)}
      </p>
      <div className="button-row">
        <button type="button" className="button" disabled={done} onClick={onNext}>
          {r.next}
        </button>
        <button type="button" className="button button--secondary" onClick={onCompareAll}>
          {r.all}
        </button>
      </div>
    </section>
  );
}
