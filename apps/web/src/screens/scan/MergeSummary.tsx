import { t } from '../../i18n';
import type { ReviewMerge } from '../../features/scan/review';
import { SCAN_FAILURE_KINDS, type ScanFailureKind } from '../../features/scan/failure';
import { keyed, textKey } from './keyed';

interface MergeSummaryProps {
  merge: ReviewMerge;
  /** Items now in the review (it follows the edits). */
  items: number;
}

function reasonText(reason: string): string {
  const kind = SCAN_FAILURE_KINDS.find((k): k is ScanFailureKind => k === reason) ?? 'unknown';
  return t.scan.failure[kind === 'quota' || kind === 'busy' ? 'unknown' : kind].title;
}

/**
 * What the stitch of several photos found, at the top of the review: "7 photos, 45 items", the
 * photos that could not be read, and each message of the merge as core wrote it.
 */
export function MergeSummary({ merge, items }: MergeSummaryProps) {
  const s = t.scan.stitch;
  const p = t.scan.pdf;
  const { pieces } = merge;
  // A PDF or one long screenshot (13.6): how it was read comes first.
  const how: string[] =
    pieces === undefined
      ? []
      : pieces.kind === 'screenshot'
        ? [p.screenshot(pieces.strips)]
        : pieces.image
          ? [p.image]
          : pieces.pictured.map((page) => p.pictured(page));
  const ownText = pieces?.kind === 'pdf' && !pieces.image && pieces.pictured.length < pieces.pages;
  const notes = [
    ...how,
    ...merge.unreadable.map((u) => s.unreadable(u.photo, reasonText(u.reason))),
    ...merge.messages,
  ];
  const heading =
    pieces === undefined
      ? s.summary(merge.photos, items)
      : pieces.kind === 'pdf'
        ? p.summary(pieces.pages, items)
        : p.screenshotSummary(items);
  return (
    <section className="stack" aria-labelledby="scan-merge-title" data-testid="scan-merge">
      <h2 id="scan-merge-title" className="card__title" data-testid="scan-merge-summary">
        {heading}
      </h2>
      {ownText ? (
        <p className="field__hint" data-testid="scan-pdf-text">
          {p.ownText}. {p.ownTextHint}
        </p>
      ) : null}
      {notes.length === 0 ? (
        pieces === undefined ? (
          <p className="field__hint">{s.mergeNone}</p>
        ) : null
      ) : (
        <>
          <p className="field__hint">{s.mergeHeading}</p>
          <ul className="scan-warnings" data-testid="scan-merge-warnings">
            {keyed(notes, textKey).map(({ key, item: text }) => (
              <li key={key} className="scan-warning">
                {text}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

interface ReaderNotesProps {
  notes: readonly string[];
}

/** What the reader found on a single photo, in the area where the stitch summary would be. */
export function ReaderNotes({ notes }: ReaderNotesProps) {
  const s = t.scan.stitch;
  if (notes.length === 0) return null;
  return (
    <section className="stack" aria-labelledby="scan-reader-title" data-testid="scan-reader-notes">
      <h2 id="scan-reader-title" className="card__title">
        {s.readerHeading}
      </h2>
      <ul className="scan-warnings">
        {keyed(notes, textKey).map(({ key, item: text }) => (
          <li key={key} className="scan-warning">
            {text}
          </li>
        ))}
      </ul>
    </section>
  );
}
