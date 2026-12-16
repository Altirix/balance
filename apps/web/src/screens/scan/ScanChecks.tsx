import type { ScanWarning } from '@balance/schema';
import { Notice } from '../expenses/fields';
import { t } from '../../i18n';
import { appliedOf } from '../../features/scan/results';
import type { ReviewState } from '../../features/scan/review';
import { addPhotos, removePhoto, retakePhoto } from '../../features/scan/stitch/photos';
import { MergeSummary, ReaderNotes } from './MergeSummary';
import { PhotosPanel } from './PhotosPanel';
import { DeviceCheck, Warnings } from './ScanNotices';
import { TotalsMark } from './TotalsMark';
import { warningText } from './review-text';
import type { ScanFlowState } from './scan-flow';
import { marksOf, maxPhotosOn, photosOffered } from './scan-flow';
import { CompareEntry } from './CompareEntry';
import type { usePhotoThumbs } from './usePhotoThumbs';

/** Every place of a receipt warning: the form's fields are not on this screen. */
const PLACES = ['general', 'currency', 'tax', 'service', 'tip', 'discount', 'total'] as const;

interface ScanChecksProps {
  state: ReviewState;
  flow: ScanFlowState;
  /** Compare with this reader by picking the photos again (none in memory), or null. */
  compareByPick: 'device' | 'server' | null;
  /** The live tax table, item count and savings checks of the form's lines. */
  checks: readonly ScanWarning[];
  thumbs: ReturnType<typeof usePhotoThumbs>;
}

/**
 * What the readers say about the receipt, under the Scanned receipt cards: the notes of the
 * readers, a compare still to go through, the photos to add or retake, the device check, the
 * offer to read it with the LLM, and the general warnings.
 */
export function ScanChecks(props: ScanChecksProps) {
  const { state, flow, compareByPick, checks, thumbs } = props;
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
          {checks.map((w, i) => (
            <li key={`${w.code}-${i}`} className="scan-warning">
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
      {showPhotos ? <ScanPhotos state={state} flow={flow} thumbs={thumbs} /> : null}
      {photosGone ? (
        <p className="field__hint" data-testid="scan-photos-gone">
          {t.scan.stitch.gone}
        </p>
      ) : null}
      <DeviceCheck state={state} />
      {state.source === 'device' && state.suggestServer && flow.canTryServer ? (
        <div className="stack" data-testid="scan-server-offer">
          <Notice>{r.serverOffer}</Notice>
          <button
            type="button"
            className="button button--secondary button--block"
            onClick={session.tryServer}
          >
            {r.tryServer}
          </button>
          <p className="field__hint" data-testid="scan-try-server-hint">
            {reader.hosted ? r.tryServerHintHosted : r.tryServerHint}
          </p>
        </div>
      ) : null}
      {PLACES.map((place) => (
        <Warnings key={place} items={state.warnings} place={place} currency={state.currency} />
      ))}
    </div>
  );
}

/** The photos of the reading: add, retake, remove. A change reads the receipt again, on its path. */
function ScanPhotos({
  state,
  flow,
  thumbs,
}: {
  state: ReviewState;
  flow: ScanFlowState;
  thumbs: ReturnType<typeof usePhotoThumbs>;
}) {
  const { session, snapshot, reader } = flow;
  const { list } = snapshot;
  const toServer = state.source === 'server';
  const max = maxPhotosOn(state.source, reader.serverMax);
  const change = toServer ? session.send : session.stitch;
  return (
    <PhotosPanel
      photos={list.photos}
      thumbs={thumbs}
      max={max}
      edited={snapshot.edited}
      notice={snapshot.notice}
      {...(toServer ? { server: { hosted: reader.hosted } } : {})}
      onAdd={(files) => {
        const { list: next, dropped } = addPhotos(list, files, max);
        if (next.photos.length > list.photos.length) change(next, dropped);
      }}
      onRetake={(id, file) => change(retakePhoto(list, id, file))}
      onRemove={(id) => {
        const next = removePhoto(list, id);
        if (next.photos.length === 0) session.startOver();
        else change(next);
      }}
    />
  );
}
