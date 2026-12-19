import type { ScanWarning } from '@balance/schema';
import { t } from '../../i18n';
import { appliedOf } from '../../features/scan/results';
import type { ReviewState } from '../../features/scan/review';
import { MergeSummary, ReaderNotes } from './MergeSummary';
import { DeviceCheck, Warnings } from './ScanNotices';
import { TotalsMark } from './TotalsMark';
import { warningText } from './review-text';
import type { ScanFlowState } from './scan-flow';
import { marksOf, photosOffered } from './scan-flow';
import { CompareEntry } from './CompareEntry';
import { Notice } from '../../components/Notice';
import { keyed } from './keyed';

/** Every place of a receipt warning: the form's fields are not on this screen. */
const PLACES = ['general', 'currency', 'tax', 'service', 'tip', 'discount', 'total'] as const;

interface ScanChecksProps {
  state: ReviewState;
  flow: ScanFlowState;
  /** Compare with this reader by picking the photos again (none in memory), or null. */
  compareByPick: 'device' | 'server' | null;
  /** The live tax table, item count and savings checks of the form's lines. */
  checks: readonly ScanWarning[];
}

/**
 * What the readers say about the receipt, under the Scanned receipt cards: the notes of the
 * readers, a compare still to go through, the device check, the
 * offer to read it with the LLM, and the general warnings.
 */
export function ScanChecks(props: ScanChecksProps) {
  const { state, flow, compareByPick, checks } = props;
  const r = t.scan.review;
  const { session, snapshot, reader } = flow;
  const marks = marksOf(appliedOf(snapshot.compare), state);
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
        <ul className="scan-warnings" data-testid="scan-checks">
          {keyed(checks, (w) => w.code).map(({ key, item: w }) => (
            <li key={key} className="scan-warning">
              {warningText(w, state.currency)}
            </li>
          ))}
        </ul>
      )}
      {/* The tax, tip and total of the two readers, when they differ: switch them in place. */}
      {marks === null || compare === undefined ? null : (
        <TotalsMark
          marks={marks}
          onPick={compare.onTotals}
          onSettle={() => compare.onSettle('totals')}
        />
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
        // The warnings above say what does not add up; the offer only says what the tap does.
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
        <Warnings key={place} items={state.warnings} place={place} currency={state.currency} />
      ))}
    </div>
  );
}
