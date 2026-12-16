import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { loadLastCurrency } from '../../features/currency/last';
import { selectableMembers } from '../../features/expenses/members';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { dateInZone } from '../../group/events';
import { useGroupSession } from '../../group/session';
import {
  clearReviewDraft,
  loadReviewDraft,
  saveReviewDraft,
} from '../../features/scan/draft-store';
import type { ScanFailure } from '../../features/scan/failure';
import { deviceEngine } from '../../features/scan/ocr/engine';
import { useReaderState } from '../../features/scan/ocr/reader-state';
import { runOnDevice, type DeviceStage } from '../../features/scan/ocr/run';
import { SCAN_MAX_PHOTOS } from '../../features/scan/constants';
import {
  addPhotos,
  emptyPhotoList,
  removePhoto,
  retakePhoto,
  withRead,
  type PhotoList,
} from '../../features/scan/stitch/photos';
import { runStitch } from '../../features/scan/stitch/run';
import { t } from '../../i18n';
import { runScan, scanMaxPhotos, type ScanStage } from '../../features/scan/run';
import {
  emptyReview,
  reviewFromScan,
  type ReviewDefaults,
  type ReviewState,
} from '../../features/scan/review';
import { useScanLimits } from '../../features/scan/status';
import { syncInputs } from '../../state/sync-status';
import { browserCamera } from '../../features/scan/camera/browser';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { CameraView } from './CameraView';
import { CaptureView, type ScanMode } from './CaptureView';
import { FailureView } from './FailureView';
import { ProgressView } from './ProgressView';
import { PhotosPanel } from './PhotosPanel';
import { ReviewView } from './ReviewView';
import { usePhotoThumbs } from './usePhotoThumbs';

type Phase =
  | { kind: 'capture' }
  /** The guided receipt camera (device path only). */
  | { kind: 'camera' }
  | {
      kind: 'working';
      path: ScanMode;
      stage: ScanStage | DeviceStage;
      share: number | null;
      /** Which photo of several is being read, or null. */
      photo: { index: number; count: number } | null;
      /** Photos of this scan on the server path, when there are several. */
      photos?: number;
    }
  | { kind: 'failed'; failure: ScanFailure; path: ScanMode }
  | { kind: 'review' };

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
  auth: { token: string; grant: string | null };
}

/** What the member edited in the lines and totals: the part that reading again would replace. */
function linesPrint(state: ReviewState): string {
  const { lines, tax, taxIncluded, taxGroups, service, tip, total } = state;
  return JSON.stringify({ lines, tax, taxIncluded, taxGroups, service, tip, total });
}

/** A failure of a photo run as one sentence for the review, which stays where it is. */
function failureSentence(failure: ScanFailure): string {
  const kind = failure.kind === 'quota' || failure.kind === 'busy' ? 'unknown' : failure.kind;
  const text = t.scan.failure[kind];
  return `${text.title}. ${text.body}`;
}

function defaultsFor(ctx: ExpenseScreenContext, byHand: boolean): ReviewDefaults {
  const selectable = selectableMembers(ctx.state);
  const payerId = selectable.some((m) => m.id === ctx.memberId)
    ? ctx.memberId
    : (selectable[0]?.id ?? '');
  return {
    date: dateInZone(ctx.timeZone),
    payerId,
    currency: byHand ? (loadLastCurrency(ctx.groupId) ?? ctx.currency) : ctx.currency,
  };
}

function ScanFlow({ ctx, auth }: FlowProps) {
  const navigate = useNavigate();
  const limits = useScanLimits();
  const online = syncInputs.use().online;
  const reader = useReaderState();
  const serverAvailable = limits !== null;
  // Photos of one receipt that the server reads in one scan. 1 keeps the one photo path.
  const serverMax = limits === null ? 1 : scanMaxPhotos(limits);
  const hosted = limits?.provider === 'anthropic';
  const [mode, setMode] = useState<ScanMode>('device');
  // The last picked photo stays in memory, so "Try the server instead" needs no new pick.
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [restored] = useState(() => loadReviewDraft(ctx.groupId));
  const [review, setReview] = useState<ReviewState | null>(restored);
  const [phase, setPhase] = useState<Phase>(() =>
    restored === null ? { kind: 'capture' } : { kind: 'review' },
  );
  // The picked photo stays in memory for "Keep the photo". It is never written to storage here.
  const [photo, setPhoto] = useState<File | null>(null);
  const abort = useRef<AbortController | null>(null);
  const { groupId } = ctx;
  // The photos of the receipt, in memory only. Each keeps the text its read left, so a photo is
  // read once. Nothing here is stored.
  const [list, setList] = useState<PhotoList>(emptyPhotoList);
  const thumbs = usePhotoThumbs(list.photos);
  const [stitchNotice, setStitchNotice] = useState<string | null>(null);
  // Why the guided camera could not start, shown above the photo inputs. Null: no problem.
  const [cameraProblem, setCameraProblem] = useState<CameraErrorCode | null>(null);
  // The lines as the scan made them, to tell whether the member edited them.
  const fresh = useRef<string | null>(null);
  // Where to go back to when a read of the photos is cancelled or fails.
  const before = useRef<{ list: PhotoList; review: ReviewState | null } | null>(null);

  // A draft that waits in the tab session is kept up to date while the member edits it.
  useEffect(() => {
    if (phase.kind === 'review' && review !== null) saveReviewDraft(groupId, review);
  }, [phase.kind, review, groupId]);

  // Leaving the screen stops the poll. The job is not cancelled on the server (it has no route).
  useEffect(
    () => () => {
      abort.current?.abort();
      void deviceEngine.terminate();
    },
    [],
  );

  // The heading takes focus when the view changes, so a screen reader hears the new view.
  useEffect(() => {
    document.getElementById('scan-title')?.focus();
  }, [phase.kind]);

  const startReview = useCallback((state: ReviewState, file: File | null) => {
    fresh.current = linesPrint(state);
    setPhoto(file);
    setReview(state);
    setPhase({ kind: 'review' });
  }, []);

  const finish = (controller: AbortController, file: File, path: ScanMode) => {
    return (
      outcome: Awaited<ReturnType<typeof runScan>> | Awaited<ReturnType<typeof runOnDevice>>,
    ) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'failed') {
        setPhase({ kind: 'failed', failure: outcome.failure, path });
        return;
      }
      const defaults = defaultsFor(ctx, false);
      if ('info' in outcome) {
        startReview(reviewFromScan(outcome.draft, outcome.warnings, defaults, outcome.info), file);
      } else {
        startReview(reviewFromScan(outcome.draft, outcome.warnings, defaults), file);
      }
    };
  };

  const scanFile = (file: File, path: ScanMode) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setLastFile(file);
    before.current = null;
    setStitchNotice(null);
    setPhase({ kind: 'working', path, stage: 'preparing', share: null, photo: null });
    if (path === 'server') {
      if (limits === null) {
        abort.current = null;
        setPhase({ kind: 'failed', failure: { kind: online ? 'unavailable' : 'offline' }, path });
        return;
      }
      void runScan({
        groupId,
        auth,
        files: [file],
        limits,
        signal: controller.signal,
        onStage: (stage) => {
          if (!controller.signal.aborted) {
            setPhase({ kind: 'working', path, stage, share: null, photo: null });
          }
        },
      }).then(finish(controller, file, path));
      return;
    }
    void runOnDevice({
      file,
      currency: ctx.currency,
      signal: controller.signal,
      onStage: (stage, share) => {
        if (!controller.signal.aborted) {
          setPhase({ kind: 'working', path, stage, share, photo: null });
        }
      },
    }).then(finish(controller, file, path));
  };

  /**
   * Reads the photos of the list that no read has seen, then joins them all into one draft. Each
   * photo is read once and keeps its text, so adding one photo reads one photo. A cancel or a
   * failure with a review on screen goes back to that review as it was.
   */
  const stitch = (next: PhotoList, dropped = 0) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const previous = { list, review };
    before.current = previous;
    // The server takes one photo: after photos were joined it has nothing to retry with.
    setLastFile(null);
    setStitchNotice(null);
    setList(next);
    setPhase({ kind: 'working', path: 'device', stage: 'preparing', share: null, photo: null });
    void runStitch({
      photos: next.photos,
      currency: ctx.currency,
      signal: controller.signal,
      onStage: (stage, share, at) => {
        if (!controller.signal.aborted) {
          setPhase({ kind: 'working', path: 'device', stage, share, photo: at });
        }
      },
      onRead: (id, read) => {
        if (!controller.signal.aborted) setList((l) => withRead(l, id, read));
      },
    }).then((outcome) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'failed') {
        if (previous.review === null) {
          setPhase({ kind: 'failed', failure: outcome.failure, path: 'device' });
          return;
        }
        // The review stays as it was; the reason shows above the photos.
        setList(previous.list);
        setStitchNotice(failureSentence(outcome.failure));
        setPhase({ kind: 'review' });
        return;
      }
      const made = reviewFromScan(outcome.draft, outcome.warnings, defaultsFor(ctx, false), {
        ...outcome.info,
        merge: outcome.merge,
      });
      // What the member typed about the expense stays; the lines are the new reading.
      const old = previous.review;
      const state =
        old === null
          ? made
          : {
              ...made,
              title: old.title,
              date: old.date,
              categoryId: old.categoryId,
              payerId: old.payerId,
            };
      startReview(state, null);
      setStitchNotice(
        dropped > 0 ? t.scan.stitch.limitDropped(next.photos.length, SCAN_MAX_PHOTOS) : null,
      );
    });
  };

  /**
   * Sends the photos of the list to the server in one scan, in the order of the list. The scan
   * keeps no photo on the server, so every change of the list sends all of them again. A cancel or
   * a failure with a review on screen goes back to that review as it was.
   */
  const sendToServer = (next: PhotoList, dropped = 0) => {
    if (limits === null) {
      const failure: ScanFailure = { kind: online ? 'unavailable' : 'offline' };
      if (review !== null && phase.kind === 'review') setStitchNotice(failureSentence(failure));
      else setPhase({ kind: 'failed', failure, path: 'server' });
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const previous = { list, review };
    before.current = previous;
    setLastFile(null);
    setStitchNotice(null);
    setList(next);
    const count = next.photos.length;
    const working = (stage: ScanStage) =>
      setPhase({ kind: 'working', path: 'server', stage, share: null, photo: null, photos: count });
    working('preparing');
    void runScan({
      groupId,
      auth,
      files: next.photos.map((p) => p.file),
      limits,
      signal: controller.signal,
      onStage: (stage) => {
        if (!controller.signal.aborted) working(stage);
      },
    }).then((outcome) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'failed') {
        if (previous.review === null) {
          setPhase({ kind: 'failed', failure: outcome.failure, path: 'server' });
          return;
        }
        // The review stays as it was; the reason shows above the photos.
        setList(previous.list);
        setStitchNotice(failureSentence(outcome.failure));
        setPhase({ kind: 'review' });
        return;
      }
      const made: ReviewState = {
        ...reviewFromScan(outcome.draft, outcome.warnings, defaultsFor(ctx, false)),
        serverPhotos: count,
      };
      // What the member typed about the expense stays; the lines are the new reading.
      const old = previous.review;
      const state =
        old === null
          ? made
          : {
              ...made,
              title: old.title,
              date: old.date,
              categoryId: old.categoryId,
              payerId: old.payerId,
            };
      const [only] = next.photos;
      startReview(state, count === 1 && only !== undefined ? only.file : null);
      // Never silent: say when photos were left out or made smaller.
      const notes = [
        dropped > 0 ? t.scan.stitch.limitDropped(count, serverMax) : null,
        outcome.shrunk === true ? t.scan.stitch.shrunk : null,
      ].filter((n): n is string => n !== null);
      setStitchNotice(notes.length > 0 ? notes.join(' ') : null);
    });
  };

  /** Photos from the gallery or the guided camera, read on the server. */
  const readOnServer = (files: File[]) => {
    const { list: first, dropped } = addPhotos(emptyPhotoList, files, serverMax);
    before.current = null;
    sendToServer(first, dropped);
  };

  const onPick = (files: File[]) => {
    const path = serverAvailable ? mode : 'device';
    if (path === 'server') {
      if (serverMax > 1) {
        readOnServer(files);
        return;
      }
      // This server reads one photo.
      setList(emptyPhotoList);
      const [file] = files;
      if (file !== undefined) scanFile(file, 'server');
      return;
    }
    readOnDevice(files);
  };

  /** Photos from the gallery or the guided camera, read on this device. */
  const readOnDevice = (files: File[]) => {
    const { list: first, dropped } = addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS);
    const [only] = first.photos;
    if (first.photos.length === 1 && only !== undefined) {
      // One photo works as it always did.
      setList(first);
      scanFile(only.file, 'device');
      return;
    }
    before.current = null;
    stitch(first, dropped);
  };

  const onCancel = () => {
    abort.current?.abort();
    abort.current = null;
    // The reader worker stops with the cancel. Its memory goes back at once.
    void deviceEngine.terminate();
    const back = before.current;
    before.current = null;
    if (back !== null && back.review !== null) {
      setList(back.list);
      setReview(back.review);
      setPhase({ kind: 'review' });
      return;
    }
    setList(emptyPhotoList);
    setPhase({ kind: 'capture' });
  };

  const tryServer =
    serverAvailable && lastFile !== null && list.photos.length <= 1
      ? () => {
          // A server that reads several photos keeps the photo in the list, so "Add another
          // photo" works on the new draft.
          if (serverMax > 1 && list.photos.length === 1) sendToServer(list);
          else scanFile(lastFile, 'server');
        }
      : undefined;

  const byHand = () => startReview(emptyReview(defaultsFor(ctx, true)), null);

  const startOver = () => {
    clearReviewDraft(groupId);
    setReview(null);
    setPhoto(null);
    setList(emptyPhotoList);
    setStitchNotice(null);
    fresh.current = null;
    setPhase({ kind: 'capture' });
  };

  const back = () => void navigate('/group/add');

  if (phase.kind === 'working') {
    return (
      <ProgressView
        stage={phase.stage}
        path={phase.path}
        share={phase.share}
        photo={phase.photo}
        photos={phase.photos ?? 1}
        provider={limits?.provider ?? 'ollama'}
        onCancel={onCancel}
      />
    );
  }
  if (phase.kind === 'failed') {
    return (
      <FailureView
        failure={phase.failure}
        onTryAgain={() => {
          setList(emptyPhotoList);
          setPhase({ kind: 'capture' });
        }}
        onByHand={byHand}
        onBack={back}
        onServer={phase.path === 'device' ? tryServer : undefined}
        hosted={hosted}
      />
    );
  }
  if (phase.kind === 'review' && review !== null) {
    // A change of the photos reads the receipt again, on the path that made the draft.
    const change = review.source === 'server' ? sendToServer : stitch;
    return (
      <ReviewView
        ctx={ctx}
        state={review}
        onChange={(update) => setReview((s) => (s === null ? s : update(s)))}
        photo={photo}
        restored={restored !== null && photo === null && review.scanned && list.photos.length === 0}
        onStartOver={startOver}
        onTryServer={tryServer}
        hosted={hosted}
        photos={
          (review.source === 'device' || (review.source === 'server' && serverMax > 1)) &&
          list.photos.length > 0 ? (
            <PhotosPanel
              photos={list.photos}
              thumbs={thumbs}
              max={review.source === 'server' ? serverMax : SCAN_MAX_PHOTOS}
              edited={fresh.current !== null && linesPrint(review) !== fresh.current}
              notice={stitchNotice}
              {...(review.source === 'server' ? { server: { hosted } } : {})}
              onAdd={(files) => {
                const cap = review.source === 'server' ? serverMax : SCAN_MAX_PHOTOS;
                const { list: next, dropped } = addPhotos(list, files, cap);
                if (next.photos.length > list.photos.length) change(next, dropped);
              }}
              onRetake={(id, file) => change(retakePhoto(list, id, file))}
              onRemove={(id) => {
                const next = removePhoto(list, id);
                if (next.photos.length === 0) startOver();
                else change(next);
              }}
            />
          ) : null
        }
      />
    );
  }
  if (phase.kind === 'camera') {
    return (
      <CameraView
        max={serverAvailable && mode === 'server' ? serverMax : SCAN_MAX_PHOTOS}
        onDone={(files) => {
          setCameraProblem(null);
          onPick(files);
        }}
        onCancel={() => setPhase({ kind: 'capture' })}
        onUnavailable={(code) => {
          setCameraProblem(code);
          setPhase({ kind: 'capture' });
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
          setPhase({ kind: 'camera' });
        },
      }}
      serverAvailable={serverAvailable}
      provider={limits?.provider ?? 'ollama'}
      serverMaxPhotos={serverMax}
      mode={mode}
      onModeChange={setMode}
      reader={reader}
      online={online}
      onPick={onPick}
      onByHand={byHand}
    />
  );
}
