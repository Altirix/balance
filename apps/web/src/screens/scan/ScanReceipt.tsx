import { useScanAuth } from '../../features/scan/reader';
import { useContext, useMemo, useState } from 'react';
import { InPanel } from '../../components/HeaderSlot';
import { useScanPlace } from '../../features/layout/scan-panel';
import { useGoUp } from '../../app/up';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { useReaderState } from '../../features/scan/ocr/device';
import { useHeldPictures } from '../../features/receipt-pictures/bitmap';
import { photosInMemory } from '../../features/scan/results';
import { handOverScan, useScanSession, type ScanEnv } from '../../features/scan/session';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { CameraView } from './CameraView';
import { CompareConsent } from './CompareConsent';
import { CompareView } from './CompareView';
import { CaptureView, type Capture, type CaptureChoice } from './CaptureView';
import { FailureView } from './FailureView';
import { ProgressView } from './ProgressView';
import { ScanFormStep } from './ScanFormStep';
import { ScannedView } from './ScannedView';
import { useOnHandedFiles } from '../../features/data-file';
import { usePhotoThumbs } from './usePhotoThumbs';
import { reviewPicturesOf, ScanScreenContext, useScanScreen, type ScanScreen } from './scan-screen';

/** Route "/group/scan": capture, progress, a refusal message, and the review of the receipt. */
export function ScanReceipt() {
  const ctx = useGroupView();
  const auth = useScanAuth();
  if (ctx === null || auth === null) return null;
  return <ScanFlow ctx={ctx} auth={auth} />;
}

function ScanFlow({ ctx, auth }: { ctx: GroupView; auth: ScanEnv['auth'] }) {
  const flow = useScanSession(ctx, auth);
  const { session, snapshot } = flow;
  const [choice, setChoice] = useState<CaptureChoice>({ mode: 'device', both: false });
  const [problem, setProblem] = useState<CameraErrorCode | null>(null);
  const [photosOpen, setPhotosOpen] = useState(false);
  const [firstItem, setFirstItem] = useState<string | null>(null);
  const reader = useReaderState();
  // The decodes stay for the peeks while the flow is open; a replaced picture lets go at once.
  useHeldPictures([...snapshot.prepared.values()].map((p) => p.image));

  // A read receipt needs the whole window on a wide one; the move opens the screen again there.
  const { phase } = snapshot;
  const read = phase.kind === 'review' || phase.kind === 'form' || phase.kind === 'compare';
  useScanPlace(read, useContext(InPanel), () => handOverScan(session));

  // A pop, so the form keeps what was typed (features/navigation/up.ts).
  const back = useGoUp('/group/add');
  const onPick = (files: File[]) => session.pick(files, choice);
  // Photos or PDFs dropped on Balances or Expenses are read at once, as if picked here.
  useOnHandedFiles((files) => {
    onPick(files);
    return Promise.resolve();
  });
  const toItems = (itemId: string | null) => {
    setFirstItem(itemId);
    session.backToReview();
  };
  const screen: ScanScreen = {
    ctx,
    flow,
    back,
    photosOpen,
    setPhotosOpen,
    firstItem,
    toItems,
  };
  return (
    <ScanScreenContext.Provider value={screen}>
      <PhaseView capture={{ choice, setChoice, problem, setProblem, onPick, reader }} />
    </ScanScreenContext.Provider>
  );
}

function PhaseView({ capture }: { capture: Capture }) {
  const { flow, back } = useScanScreen();
  const { session, snapshot, reader, canTryServer } = flow;
  const { phase, review, list, photo, compare, readings, prepared } = snapshot;
  const thumbs = usePhotoThumbs(list.photos);
  const { limits } = reader;
  const reviewPictures = useMemo(
    () =>
      reviewPicturesOf({
        review,
        files: photosInMemory(list.photos, photo),
        readings,
        prepared,
        limits,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `review` is new on each render; its scan and source say what changed
    [review?.scanned, review?.source, list.photos, photo, readings, prepared, limits],
  );

  switch (phase.kind) {
    case 'working':
      return (
        <ProgressView
          stage={phase.stage}
          path={phase.path}
          share={phase.share}
          photo={phase.photo}
          photos={phase.photos ?? 1}
          onCancel={session.cancel}
        />
      );
    case 'failed':
      return (
        <FailureView
          failure={phase.failure}
          onTryAgain={session.retry}
          onByHand={session.byHand}
          onBack={back}
          onServer={phase.path === 'device' && canTryServer ? session.tryServer : undefined}
          sentTo={reader.sentTo}
        />
      );
    case 'consent':
      return (
        <CompareConsent
          photos={phase.sent}
          have={phase.have}
          sentTo={reader.sentTo}
          onSend={() => session.consent(true)}
          onCancel={() => session.consent(false)}
        />
      );
    case 'camera':
      return <CameraView capture={capture} />;
    case 'compare':
      if (compare === null || review === null) break;
      return (
        <CompareView
          session={compare}
          notes={snapshot.compareNotes}
          onUse={session.useResult}
          onBack={session.backToReview}
        />
      );
    case 'review':
      if (review === null) break;
      return <ScannedView review={review} pictures={reviewPictures} thumbs={thumbs} />;
    case 'form':
      if (review === null || snapshot.form === null) break;
      return <ScanFormStep review={review} form={snapshot.form} pictures={reviewPictures} />;
    case 'capture':
      break;
  }
  return <CaptureView capture={capture} />;
}
