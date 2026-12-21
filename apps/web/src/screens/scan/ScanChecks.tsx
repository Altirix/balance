import { MAX_ATTACHMENTS_PER_OWNER, type ScanWarning } from '@balance/schema';
import { formatAmount } from '../../components/money';
import { Notice } from '../../components/Notice';
import { SCAN_FAILURE_KINDS, type ScanFailureKind } from '../../features/scan/failure';
import { totalsDiffer } from '../../features/scan/compare';
import { appliedOf } from '../../features/scan/results';
import {
  LIVE_TAX_WARNINGS,
  warningPlace,
  type ReviewMerge,
  type ReviewState,
} from '../../features/scan/review';
import type { KeepSummary } from '../../features/scan/save';
import { t } from '../../i18n';
import { CompareEntry } from './CompareEntry';
import { TotalsMark } from './TotalsMark';
import { keyed, photosOffered, textKey, type ScanFlowState } from './scan-screen';
import '../../styles/card.css';

/** Every place of a receipt warning: the form's fields are not on this screen. */
const PLACES = ['general', 'currency', 'tax', 'service', 'tip', 'discount', 'total'] as const;

const r = t.scan.review;

/** The fixed sentence for a scan warning. The text of the receipt never goes into it. */
function warningText(
  warning: Pick<ScanWarning, 'code'> & Partial<ScanWarning>,
  currency: string,
): string {
  const w = t.scan.warnings;
  switch (warning.code) {
    case 'total_mismatch':
      return w.total_mismatch(
        warning.difference_minor === undefined
          ? null
          : formatAmount(Math.abs(warning.difference_minor), currency),
      );
    case 'amount_invalid':
      return w.amount_invalid(
        warning.field === undefined ? null : (t.scan.warningFields[warning.field] ?? null),
      );
    default:
      return w[warning.code];
  }
}

function TextList({ texts, testId }: { texts: readonly string[]; testId?: string }) {
  return (
    <ul className="scan-warnings" data-testid={testId}>
      {keyed(texts, textKey).map(({ key, item: text }) => (
        <li key={key} className="scan-warning">
          {text}
        </li>
      ))}
    </ul>
  );
}

/** What the readers say about the receipt, under the Scanned receipt cards. */
export function ScanChecks(props: {
  state: ReviewState;
  flow: ScanFlowState;
  /** Compare with this reader by picking the photos again (none in memory), or null. */
  compareByPick: 'device' | 'server' | null;
  /** The live tax table, item count and savings checks of the form's lines. */
  checks: readonly ScanWarning[];
}) {
  const { state, flow, compareByPick, checks } = props;
  const { session, snapshot, reader } = flow;
  const applied = appliedOf(snapshot.compare);
  const differ = applied === null ? null : totalsDiffer(applied);
  const compare = session.compareActions();
  const showPhotos = photosOffered(state, reader.serverMax, snapshot.list, snapshot.pieces);
  const photosGone =
    (state.merge !== null || state.serverPhotos > 1) &&
    !showPhotos &&
    state.merge?.pieces === undefined;
  return (
    <div className="stack">
      {state.source === 'server' && state.serverPhotos > 1 ? (
        <p className="field__hint" data-testid="scan-server-photos">
          {t.scan.stitch.serverPhotos(state.serverPhotos)}
        </p>
      ) : null}
      {compareByPick === null ? null : (
        <CompareEntry
          toward={compareByPick}
          hasPhotos={false}
          ready={false}
          onStart={session.startCompare}
          onPick={session.compareWithPhotos}
        />
      )}
      {checks.length === 0 ? null : (
        <TextList texts={checks.map((w) => warningText(w, state.currency))} testId="scan-checks" />
      )}
      {differ === null || compare === undefined ? null : (
        <TotalsMark totals={differ} onPick={compare.onTotals} onSettle={compare.onSettle} />
      )}
      {state.merge !== null ? (
        <MergeSummary
          merge={state.merge}
          items={state.lines.filter((l) => l.kind === 'item').length}
        />
      ) : (
        <ReaderNotes notes={state.readerNotes} />
      )}
      {/* Why the last change of the photos did not work: the reading before it stays. */}
      {snapshot.notice === null ? null : (
        <Notice tone="error" role="alert">
          {snapshot.notice}
        </Notice>
      )}
      {photosGone ? (
        <p className="field__hint" data-testid="scan-photos-gone">
          {t.scan.stitch.gone}
        </p>
      ) : null}
      <DeviceCheck state={state} />
      {state.source === 'device' && state.suggestServer && flow.canTryServer ? (
        <div className="stack" data-testid="scan-server-offer">
          <button
            type="button"
            className="button button--secondary button--block"
            onClick={session.tryServer}
          >
            {r.tryServer}
          </button>
          <p className="field__hint" data-testid="scan-try-server-hint">
            {reader.sentTo !== null ? r.tryServerHintHosted(reader.sentTo) : r.tryServerHint}
          </p>
        </div>
      ) : null}
      {PLACES.map((place) => (
        <Warnings key={place} state={state} place={place} />
      ))}
    </div>
  );
}

function DeviceCheck({ state }: { state: ReviewState }) {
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
          <TextList texts={state.checkLines} />
        </>
      ) : null}
    </section>
  );
}

/** The warnings of one place. The tax and count checks run again on every edit, shown above. */
function Warnings({ state, place }: { state: ReviewState; place: (typeof PLACES)[number] }) {
  const shown = state.warnings.filter(
    (w) => warningPlace(w) === place && !LIVE_TAX_WARNINGS.some((code) => code === w.code),
  );
  if (shown.length === 0) return null;
  return (
    <ul className="scan-warnings">
      {keyed(shown, (w) => w.code).map(({ key, item: w }) => (
        <li key={key} className="scan-warning">
          <span className="scan-warning__prefix">{t.scan.warningPrefix}</span>{' '}
          {warningText(w, state.currency)}
        </li>
      ))}
    </ul>
  );
}

export function KeepNotices({ keep }: { keep: KeepSummary }) {
  return (
    <>
      {keep.strips > 0 && keep.needed > keep.strips ? (
        <div data-testid="scan-keep-partial">
          <Notice role="status">{t.pictures.keep.partial(keep.strips, keep.needed)}</Notice>
        </div>
      ) : null}
      {keep.originalsLeft > 0 ? (
        <div data-testid="scan-keep-originals-left">
          <Notice role="status">
            {t.pictures.keep.originalsLeft(
              keep.strips + keep.originalsLeft,
              MAX_ATTACHMENTS_PER_OWNER,
            )}
          </Notice>
        </div>
      ) : null}
    </>
  );
}

function reasonText(reason: string): string {
  const kind = SCAN_FAILURE_KINDS.find((k): k is ScanFailureKind => k === reason) ?? 'unknown';
  return t.scan.failure[kind === 'quota' || kind === 'busy' ? 'unknown' : kind].title;
}

/** "7 photos, 45 items", the photos that could not be read, and the merge's messages. */
function MergeSummary({ merge, items }: { merge: ReviewMerge; items: number }) {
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
          <TextList texts={notes} testId="scan-merge-warnings" />
        </>
      )}
    </section>
  );
}

/** What the reader found on a single photo, where the stitch summary would be. */
function ReaderNotes({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  return (
    <section className="stack" aria-labelledby="scan-reader-title" data-testid="scan-reader-notes">
      <h2 id="scan-reader-title" className="card__title">
        {t.scan.stitch.readerHeading}
      </h2>
      <TextList texts={notes} />
    </section>
  );
}
