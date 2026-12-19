import { useContext, useEffect, useMemo, useState } from 'react';
import { InPanel } from '../../components/HeaderSlot';
import { useScanPlace } from '../../features/layout/scan-panel';
import { useGoUp } from '../../features/navigation/up';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { groupAuth } from '../../api/client';
import { useGroupSession } from '../../group/session';
import { useReaderState } from '../../features/scan/ocr/device';
import { useHeldPictures } from '../../features/receipt-pictures/bitmap';
import { photosInMemory } from '../../features/scan/results';
import { handOverScan, useScanSession, type ScanEnv } from '../../features/scan/session';
import { browserCamera } from '../../features/scan/camera/browser';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { CameraView } from './CameraView';
import { CompareConsent } from './CompareConsent';
import { CompareView } from './CompareView';
import { CaptureView, type ScanMode } from './CaptureView';
import { FailureView } from './FailureView';
import { ProgressView } from './ProgressView';
import { ScanFormStep } from './ScanFormStep';
import { ScannedView } from './ScannedView';
import { useOnHandedFiles } from '../../features/data-file';
import { cameraPathOf, maxPhotosOn, reviewPicturesOf, viewerPhotos } from './scan-flow';
import { usePhotoThumbs } from './usePhotoThumbs';

/** Route "/group/scan": capture, progress, a refusal message, and the review of the receipt. */
export function ScanReceipt() {
  const ctx = useExpenseScreenContext();
  const session = useGroupSession();
  if (ctx === null || session.status !== 'ready') return null;
  const auth = groupAuth(session.group);
  return <ScanFlow ctx={ctx} auth={auth} />;
}

interface FlowProps {
  ctx: ExpenseScreenContext;
  auth: ScanEnv['auth'];
}

function ScanFlow({ ctx, auth }: FlowProps) {
  const flow = useScanSession(ctx, auth);
  const { session, snapshot, reader, online, canTryServer } = flow;
  const { phase, review, list, photo, compare } = snapshot;
  const { limits, serverMax, sentTo, note } = reader;
  const serverAvailable = limits !== null;
  const readerState = useReaderState();
  const [mode, setMode] = useState<ScanMode>('device');
  // Both readers on at the capture screen: read both ways and compare. Off by default.
  const [both, setBoth] = useState(false);
  // Why the guided camera could not start, shown above the photo inputs. Null: no problem.
  const [cameraProblem, setCameraProblem] = useState<CameraErrorCode | null>(null);
  const thumbs = usePhotoThumbs(list.photos);
  // The Photos sheet stays open while a change reads the receipt again, and is there on return.
  const [photosOpen, setPhotosOpen] = useState(false);
  // Their decodes stay for the peeks while the flow is open. A picture that is replaced, "Start
  // over", and leaving the screen close them at once.
  useHeldPictures([...snapshot.prepared.values()].map((p) => p.image));

  // A read receipt needs the whole window on a wide one; until then the scan sits in the panel.
  // The move opens the screen again in its new place, which carries on with this session.
  const read = phase.kind === 'review' || phase.kind === 'form' || phase.kind === 'compare';
  useScanPlace(read, useContext(InPanel), () => handOverScan(session));

  // The heading takes focus when the view changes, so a screen reader hears the new view.
  useEffect(() => {
    document.getElementById('scan-title')?.focus();
  }, [phase.kind]);

  // Up to the form it was opened from (features/navigation/up.ts): a pop, so the form keeps what
  // was typed and its own Back still leads to where it was opened from.
  const back = useGoUp('/group/add');
  const onPick = (files: File[]) => session.pick(files, { mode, both });
  // Photos or PDFs dropped on Balances or Expenses are read at once, as if picked here.
  useOnHandedFiles((files) => {
    onPick(files);
    return Promise.resolve();
  });
  const tryServer = canTryServer ? session.tryServer : undefined;

  // The pictures of the receipt for the review: the peek of each line, the viewer, and what the
  // save can keep. Made again only when the photos, the pictures, or the readings change.
  const { readings, prepared } = snapshot;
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

  if (phase.kind === 'working') {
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
  }
  if (phase.kind === 'failed') {
    return (
      <FailureView
        failure={phase.failure}
        onTryAgain={session.retry}
        onByHand={session.byHand}
        onBack={back}
        onServer={phase.path === 'device' ? tryServer : undefined}
        sentTo={sentTo}
      />
    );
  }
  if (phase.kind === 'consent') {
    return (
      <CompareConsent
        photos={phase.sent}
        have={phase.have}
        sentTo={sentTo}
        onSend={() => session.consent(true)}
        onCancel={() => session.consent(false)}
      />
    );
  }
  if (phase.kind === 'compare' && compare !== null && review !== null) {
    return (
      <CompareView
        session={compare}
        notes={snapshot.compareNotes}
        onUse={session.useResult}
        onBack={session.backToReview}
      />
    );
  }
  if (phase.kind === 'review' && review !== null) {
    return (
      <ScannedView
        ctx={ctx}
        flow={flow}
        review={review}
        pictures={reviewPictures}
        thumbs={thumbs}
        photosOpen={photosOpen}
        onPhotosOpen={setPhotosOpen}
        onBack={back}
      />
    );
  }
  if (phase.kind === 'form' && review !== null && snapshot.form !== null) {
    return (
      <ScanFormStep
        ctx={ctx}
        flow={flow}
        review={review}
        form={snapshot.form}
        pictures={reviewPictures}
      />
    );
  }
  if (phase.kind === 'camera') {
    const cameraPath = cameraPathOf(serverAvailable, mode, both);
    return (
      <CameraView
        max={maxPhotosOn(cameraPath, serverMax)}
        onDone={(files) => {
          setCameraProblem(null);
          onPick(files);
        }}
        onCancel={session.toCapture}
        viewer={{
          kind: cameraPath,
          photos: (files) => viewerPhotos(files, new Map(), cameraPath, limits),
        }}
        onUnavailable={(code) => {
          setCameraProblem(code);
          session.toCapture();
        }}
      />
    );
  }
  return (
    <CaptureView
      camera={{
        available: browserCamera.available(),
        problem: cameraProblem,
        onOpen: () => {
          setCameraProblem(null);
          session.openCamera();
        },
      }}
      serverAvailable={serverAvailable}
      sentTo={sentTo}
      serverMaxPhotos={serverMax}
      mode={mode}
      onModeChange={setMode}
      reader={readerState}
      online={online}
      onPick={onPick}
      onByHand={session.byHand}
      both={both}
      onBothChange={setBoth}
      note={note}
    />
  );
}
