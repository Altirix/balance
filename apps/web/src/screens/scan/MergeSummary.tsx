import { t } from '../../i18n';
import type { ReviewMerge } from '../../features/scan/review';
import { SCAN_FAILURE_KINDS, type ScanFailureKind } from '../../features/scan/failure';

interface MergeSummaryProps {
  merge: ReviewMerge;
  /** Items now in the review (it follows the edits). */
  items: number;
}

function reasonText(reason: string): string {
  const kind = (SCAN_FAILURE_KINDS as readonly string[]).includes(reason)
    ? (reason as ScanFailureKind)
    : 'unknown';
  return t.scan.failure[kind === 'quota' || kind === 'busy' ? 'unknown' : kind].title;
}

/**
 * What the stitch of several photos found, at the top of the review: "7 photos, 45 items", the
 * photos that could not be read, and each message of the merge as core wrote it.
 */
export function MergeSummary({ merge, items }: MergeSummaryProps) {
  const s = t.scan.stitch;
  const notes = [
    ...merge.unreadable.map((u) => s.unreadable(u.photo, reasonText(u.reason))),
    ...merge.messages,
  ];
  return (
    <section className="stack" aria-labelledby="scan-merge-title" data-testid="scan-merge">
      <h2 id="scan-merge-title" className="card__title" data-testid="scan-merge-summary">
        {s.summary(merge.photos, items)}
      </h2>
      {notes.length === 0 ? (
        <p className="field__hint">{s.mergeNone}</p>
      ) : (
        <>
          <p className="field__hint">{s.mergeHeading}</p>
          <ul className="scan-warnings" data-testid="scan-merge-warnings">
            {notes.map((text, i) => (
              <li key={`${i}-${text}`} className="scan-warning">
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
        {notes.map((text, i) => (
          <li key={`${i}-${text}`} className="scan-warning">
            {text}
          </li>
        ))}
      </ul>
    </section>
  );
}
