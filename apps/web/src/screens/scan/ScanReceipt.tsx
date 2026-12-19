import { useContext, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { InPanel } from '../../components/HeaderSlot';
import { useScanPlace } from '../../features/layout/scan-panel';
import { useGoUp } from '../../features/navigation/up';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { useReaderState, type ReaderState } from '../../features/scan/ocr/device';
import { useHeldPictures } from '../../features/receipt-pictures/bitmap';
import { photosInMemory } from '../../features/scan/results';
import {
  handOverScan,
  useScanAuth,
  useScanSession,
  type ScanEnv,
} from '../../features/scan/session';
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
import { ScanScreenContext, useScanScreen, type ScanScreen } from './scan-screen';

/** Route "/group/scan": capture, progress, a refusal message, and the review of the receipt. */
export function ScanReceipt() {
  const ctx = useExpenseScreenContext();
  const auth = useScanAuth();
  if (ctx === null || auth === null) return null;
  return <ScanFlow ctx={ctx} auth={auth} />;
}

interface FlowProps {
  ctx: ExpenseScreenContext;
  auth: ScanEnv['auth'];
}

/** The reader the capture screen reads with, and whether both read to compare (off by default). */
interface CaptureChoice {
  mode: ScanMode;
  both: boolean;
}

/** What the capture screen and the camera share with the flow. */
interface Capture {
  choice: CaptureChoice;
  setChoice: Dispatch<SetStateAction<CaptureChoice>>;
  /** Why the guided camera could not start, shown above the photo inputs. Null: no problem. */
  problem: CameraErrorCode | null;
  setProblem: (problem: CameraErrorCode | null) => void;
  onPick: (files: File[]) => void;
  /** Whether the reader of this device is here, checked once when the screen opens. */
  reader: ReaderState;
}

function ScanFlow({ ctx, auth }: FlowProps) {
  const flow = useScanSession(ctx, auth);
  const { session, snapshot } = flow;
  const [choice, setChoice] = useState<CaptureChoice>({ mode: 'device', both: false });
  const [problem, setProblem] = useState<CameraErrorCode | null>(null);
  // The Photos sheet stays open while a change reads the receipt again, and is there on return.
  const [photosOpen, setPhotosOpen] = useState(false);
  const reader = useReaderState();
  // Their decodes stay for the peeks while the flow is open. A picture that is replaced, "Start
  // over", and leaving the screen close them at once.
  useHeldPictures([...snapshot.prepared.values()].map((p) => p.image));

  // A read receipt needs the whole window on a wide one; until then the scan sits in the panel.
  // The move opens the screen again in its new place, which carries on with this session.
  const { phase } = snapshot;
  const read = phase.kind === 'review' || phase.kind === 'form' || phase.kind === 'compare';
  useScanPlace(read, useContext(InPanel), () => handOverScan(session));

  // Up to the form it was opened from (features/navigation/up.ts): a pop, so the form keeps what
  // was typed and its own Back still leads to where it was opened from.
  const back = useGoUp('/group/add');
  const onPick = (files: File[]) => session.pick(files, choice);
  // Photos or PDFs dropped on Balances or Expenses are read at once, as if picked here.
  useOnHandedFiles((files) => {
    onPick(files);
    return Promise.resolve();
  });
  const screen: ScanScreen = { ctx, flow, back, photosOpen, setPhotosOpen };
  return (
    <ScanScreenContext.Provider value={screen}>
      <PhaseView capture={{ choice, setChoice, problem, setProblem, onPick, reader }} />
    </ScanScreenContext.Provider>
  );
}

/** The view of the scan's phase: capture, camera, progress, a refusal, or the reading. */
function PhaseView({ capture }: { capture: Capture }) {
  const { flow, back } = useScanScreen();
  const { session, snapshot, reader, canTryServer } = flow;
  const { phase, review, list, photo, compare } = snapshot;
  const thumbs = usePhotoThumbs(list.photos);

  // The pictures of the receipt for the review: the peek of each line, the viewer, and what the
  // save can keep. Made again only when the photos, the pictures, or the readings change.
  const { readings, prepared } = snapshot;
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
      return <CameraStep capture={capture} />;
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
  return <CaptureStep capture={capture} />;
}

/** The guided camera, reading on the path the capture screen chose. */
function CameraStep({ capture }: { capture: Capture }) {
  const { session, reader } = useScanScreen().flow;
  const { limits, serverMax } = reader;
  const { mode, both } = capture.choice;
  const cameraPath = cameraPathOf(limits !== null, mode, both);
  return (
    <CameraView
      max={maxPhotosOn(cameraPath, serverMax)}
      onDone={(files) => {
        capture.setProblem(null);
        capture.onPick(files);
      }}
      viewer={{
        kind: cameraPath,
        photos: (files) => viewerPhotos(files, new Map(), cameraPath, limits),
      }}
      onUnavailable={(code) => {
        capture.setProblem(code);
        session.toCapture();
      }}
    />
  );
}

/** The start of the scan: the ways to read the receipt, or typing it by hand. */
function CaptureStep({ capture }: { capture: Capture }) {
  const { session, reader, online } = useScanScreen().flow;
  const { choice, setChoice } = capture;
  return (
    <CaptureView
      camera={{
        available: browserCamera.available(),
        problem: capture.problem,
        onOpen: () => {
          capture.setProblem(null);
          session.openCamera();
        },
      }}
      serverAvailable={reader.limits !== null}
      sentTo={reader.sentTo}
      serverMaxPhotos={reader.serverMax}
      mode={choice.mode}
      onModeChange={(mode) => setChoice((c) => ({ ...c, mode }))}
      reader={capture.reader}
      online={online}
      onPick={capture.onPick}
      onByHand={session.byHand}
      both={choice.both}
      onBothChange={(both) => setChoice((c) => ({ ...c, both }))}
      note={reader.note}
    />
  );
}
