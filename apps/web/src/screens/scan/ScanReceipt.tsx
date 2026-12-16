import { useEffect, useMemo, useState } from 'react';
import { useGoUp } from '../../features/navigation/up';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { useGroupSession } from '../../group/session';
import { useReaderState } from '../../features/scan/ocr/device';
import {
  addPhotos,
  removePhoto,
  retakePhoto,
  type PhotoList,
} from '../../features/scan/stitch/photos';
import type { StitchPieces } from '../../features/scan/stitch/draft';
import { useHeldPictures } from '../../features/receipt-pictures/bitmap';
import type { ReviewState } from '../../features/scan/review';
import { appliedOf, photosInMemory } from '../../features/scan/results';
import { useScanSession, type ScanEnv } from '../../features/scan/session';
import { browserCamera } from '../../features/scan/camera/browser';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { CameraView } from './CameraView';
import { CompareConsent } from './CompareConsent';
import { CompareEntry } from './CompareEntry';
import { CompareView } from './CompareView';
import { CaptureView, type ScanMode } from './CaptureView';
import { FailureView } from './FailureView';
import { ProgressView } from './ProgressView';
import { PhotosPanel } from './PhotosPanel';
import { ReviewView } from './ReviewView';
import {
  cameraPathOf,
  maxPhotosOn,
  compareOffered,
  marksOf,
  photosOffered,
  reviewPicturesOf,
  viewerPhotos,
} from './scan-flow';
import { usePhotoThumbs } from './usePhotoThumbs';

/** Route "/group/scan": capture, progress, a refusal message, and the review of the receipt. */
export function ScanReceipt() {
  const ctx = useExpenseScreenContext();
  const session = useGroupSession();
  if (ctx === null || session.status !== 'ready') return null;
  const auth = { token: session.group.token, grant: session.group.grant ?? null };
  return <ScanFlow ctx={ctx} auth={auth} />;
}

interface FlowProps {
  ctx: ExpenseScreenContext;
  auth: ScanEnv['auth'];
}

function ScanFlow({ ctx, auth }: FlowProps) {
  const { session, snapshot, reader, online, canTryServer } = useScanSession(ctx, auth);
  const { phase, review, list, photo, compare } = snapshot;
  const { limits, serverMax, hosted, note } = reader;
  const serverAvailable = limits !== null;
  const readerState = useReaderState();
  const [mode, setMode] = useState<ScanMode>('device');
  // Both readers on at the capture screen: read both ways and compare. Off by default.
  const [both, setBoth] = useState(false);
  // Why the guided camera could not start, shown above the photo inputs. Null: no problem.
  const [cameraProblem, setCameraProblem] = useState<CameraErrorCode | null>(null);
  const thumbs = usePhotoThumbs(list.photos);
  // Their decodes stay for the peeks while the flow is open. A picture that is replaced, "Start
  // over", and leaving the screen close them at once.
  useHeldPictures([...snapshot.prepared.values()].map((p) => p.image));

  // The heading takes focus when the view changes, so a screen reader hears the new view.
  useEffect(() => {
    document.getElementById('scan-title')?.focus();
  }, [phase.kind]);

  // Up to the form it was opened from (features/navigation/up.ts): a pop, so the form keeps what
  // was typed and its own Back still leads to where it was opened from.
  const back = useGoUp('/group/add');
  const onPick = (files: File[]) => session.pick(files, { mode, both });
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
        session: compare,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `review` is new on each render; its scan and source say what changed
    [review?.scanned, review?.source, list.photos, photo, readings, prepared, limits, compare],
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
        hosted={hosted}
      />
    );
  }
  if (phase.kind === 'consent') {
    return (
      <CompareConsent
        photos={phase.sent}
        have={phase.have}
        hosted={hosted}
        onSend={() => session.consent(true)}
        onCancel={() => session.consent(false)}
      />
    );
  }
  if (phase.kind === 'compare' && compare !== null && review !== null) {
    return (
      <CompareView
        session={compare}
        edited={snapshot.edited}
        notes={snapshot.compareNotes}
        onUse={session.useResult}
        onBack={session.backToReview}
      />
    );
  }
  if (phase.kind === 'review' && review !== null) {
    return (
      <ReviewView
        ctx={ctx}
        state={review}
        onChange={session.edit}
        marks={marksOf(appliedOf(compare), review)}
        compare={session.compareActions()}
        compareEntry={
          <ReviewCompareEntry
            review={review}
            serverAvailable={serverAvailable}
            hasPhotos={photosInMemory(list.photos, photo).length > 0}
            onStart={session.startCompare}
            onPick={session.compareWithPhotos}
          />
        }
        photo={photo}
        pictures={reviewPictures}
        restored={snapshot.restored}
        onStartOver={session.startOver}
        onTryServer={tryServer}
        hosted={hosted}
        photos={
          <ReviewPhotos
            review={review}
            list={list}
            pieces={snapshot.pieces}
            thumbs={thumbs}
            serverMax={serverMax}
            hosted={hosted}
            edited={snapshot.edited}
            notice={snapshot.notice}
            onStitch={session.stitch}
            onSend={session.send}
            onEmpty={session.startOver}
          />
        }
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
      provider={limits?.provider}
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

/** "Compare with ...": offered for a scanned receipt that the other reader can read too. */
function ReviewCompareEntry({
  review,
  serverAvailable,
  hasPhotos,
  onStart,
  onPick,
}: {
  review: ReviewState;
  serverAvailable: boolean;
  hasPhotos: boolean;
  onStart: () => void;
  onPick: (files: File[]) => void;
}) {
  if (!compareOffered(review, serverAvailable)) return null;
  return (
    <CompareEntry
      toward={review.source === 'device' ? 'server' : 'device'}
      hasPhotos={hasPhotos}
      ready={false}
      onStart={onStart}
      onPick={onPick}
    />
  );
}

interface ReviewPhotosProps {
  review: ReviewState;
  list: PhotoList;
  pieces: StitchPieces | null;
  thumbs: ReturnType<typeof usePhotoThumbs>;
  serverMax: number;
  hosted: boolean;
  edited: boolean;
  notice: string | null;
  /** A change of the photos reads the receipt again, on the path that made the draft. */
  onStitch: (next: PhotoList, dropped?: number) => void;
  onSend: (next: PhotoList, dropped?: number) => void;
  /** The last photo was removed. */
  onEmpty: () => void;
}

/** The photos of the review: add, retake, remove. */
function ReviewPhotos(props: ReviewPhotosProps) {
  const { review, list, serverMax, onEmpty } = props;
  if (!photosOffered(review, serverMax, list, props.pieces)) return null;
  const toServer = review.source === 'server';
  const max = maxPhotosOn(review.source, serverMax);
  const change = toServer ? props.onSend : props.onStitch;
  return (
    <PhotosPanel
      photos={list.photos}
      thumbs={props.thumbs}
      max={max}
      edited={props.edited}
      notice={props.notice}
      {...(toServer ? { server: { hosted: props.hosted } } : {})}
      onAdd={(files) => {
        const { list: next, dropped } = addPhotos(list, files, max);
        if (next.photos.length > list.photos.length) change(next, dropped);
      }}
      onRetake={(id, file) => change(retakePhoto(list, id, file))}
      onRemove={(id) => {
        const next = removePhoto(list, id);
        if (next.photos.length === 0) onEmpty();
        else change(next);
      }}
    />
  );
}
