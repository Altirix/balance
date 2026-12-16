import type { ScanWarning } from '@balance/schema';
import { MAX_ATTACHMENTS_PER_OWNER } from '@balance/schema';
import { t } from '../../i18n';
import {
  LIVE_TAX_WARNINGS,
  warningPlace,
  type ReviewState,
  type WarningPlace,
} from '../../features/scan/review';
import type { KeepSummary } from '../../features/scan/save';
import { warningText } from './review-text';
import { Notice } from '../../components/Notice';

/* The notes and warnings under the Scanned receipt cards. They only show the state. */

const r = t.scan.review;

/** What the on-device reader asks the member to check: its notes and the doubtful lines. */
export function DeviceCheck({ state }: { state: ReviewState }) {
  if (state.source !== 'device' || (state.checkLines.length === 0 && state.notes.length === 0)) {
    return null;
  }
  return (
    <section className="stack" aria-labelledby="scan-check-title" data-testid="scan-check">
      <h2 id="scan-check-title" className="card__title">
        {r.checkTitle}
      </h2>
      {state.notes.length > 0 ? (
        <ul className="scan-warnings">
          {state.notes.map((note) => (
            <li key={note} className="scan-warning">
              <span className="scan-warning__prefix">{t.scan.warningPrefixDevice}</span>{' '}
              {t.scan.deviceNotes[note]}
            </li>
          ))}
        </ul>
      ) : null}
      {state.checkLines.length > 0 ? (
        <>
          <p className="field__hint">{r.checkHint}</p>
          <ul className="scan-warnings">
            {state.checkLines.map((text, i) => (
              <li key={`${i}-${text}`} className="scan-warning">
                {text}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** Warnings of the scan for one place, as plain text with a fixed sentence for each code. */
export function Warnings({
  items,
  place,
  currency,
}: {
  items: readonly ScanWarning[];
  place: WarningPlace;
  currency: string;
}) {
  // The tax and count checks are run again on every edit and shown from there.
  const shown = items.filter(
    (w) => warningPlace(w) === place && !(LIVE_TAX_WARNINGS as readonly string[]).includes(w.code),
  );
  if (shown.length === 0) return null;
  return (
    <ul className="scan-warnings">
      {shown.map((w, i) => (
        <li key={`${w.code}-${i}`} className="scan-warning">
          <span className="scan-warning__prefix">{t.scan.warningPrefix}</span>{' '}
          {warningText(w, currency)}
        </li>
      ))}
    </ul>
  );
}

/** What a keep of the pictures cannot do: joined strips, a part kept, too many files. */
export function KeepNotices({ keep }: { keep: KeepSummary }) {
  return (
    <>
      {keep.fits && keep.strips > 0 && keep.keptStrips > keep.strips ? (
        <p className="field__hint" data-testid="scan-keep-joined">
          {t.pictures.keep.joined}
        </p>
      ) : null}
      {keep.fits && keep.strips > 0 && keep.needed > keep.strips ? (
        <div data-testid="scan-keep-partial">
          <Notice role="status">{t.pictures.keep.partial(keep.strips, keep.needed)}</Notice>
        </div>
      ) : null}
      {!keep.fits ? (
        <div data-testid="scan-keep-too-many">
          <Notice role="alert">
            {t.pictures.keep.tooMany(keep.strips + keep.originals, MAX_ATTACHMENTS_PER_OWNER)}
          </Notice>
        </div>
      ) : null}
    </>
  );
}
