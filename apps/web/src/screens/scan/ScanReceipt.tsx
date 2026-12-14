import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGoUp } from '../../features/navigation/up';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { useGroupSession } from '../../group/session';
import {
  clearReviewDraft,
  loadReviewDraft,
  saveReviewDraft,
} from '../../features/scan/draft-store';
import type { ScanFailure } from '../../features/scan/failure';
import {
  applyRow,
  applyTotals,
  attachRows,
  lineEdited,
  chooseRow,
  chooseTotals,
  filesKey,
  noReadings,
  reviewFromSession,
  settle,
  startSession,
  syncAfterEdit,
  withReading,
  type CompareSession,
  type Reading,
  type Readings,
} from '../../features/scan/compare';
import type { CompareSide, MergeChoices, RowChoice } from '@balance/core';
import { deviceReader } from '../../features/scan/ocr/device';
import { useReaderState } from '../../features/scan/ocr/device';
import { SCAN_MAX_PHOTOS } from '../../features/scan/constants';
import {
  addPhotos,
  emptyPhotoList,
  removePhoto,
  retakePhoto,
  withRead,
  type PhotoList,
} from '../../features/scan/stitch/photos';
import { runOnePhoto, runStitch } from '../../features/scan/stitch/run';
import type { StitchPieces } from '../../features/scan/stitch/draft';
import { isPdfFile, planPicked } from '../../features/scan/pdf/run';
import type { DeviceStage, PreparedPhoto } from '../../features/scan/stitch/read-page';
import { useHeldPictures } from '../../features/receipt-pictures/bitmap';
import { t } from '../../i18n';
import { runScan, scanMaxPhotos, type ScanLimits, type ScanStage } from '../../features/scan/run';
import { emptyReview, type ReviewState } from '../../features/scan/review';
import { useScanLimits } from '../../features/scan/status';
import { syncInputs } from '../../state/sync-status';
import { browserCamera } from '../../features/scan/camera/browser';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { CameraView } from './CameraView';
import { CompareConsent } from './CompareConsent';
import { CompareEntry } from './CompareEntry';
import { CompareView } from './CompareView';
import { CaptureView, type ScanMode } from './CaptureView';
import { useIsDemoGroup } from '../../features/demo';
import { FailureView } from './FailureView';
import { ProgressView } from './ProgressView';
import { PhotosPanel } from './PhotosPanel';
import { ReviewView } from './ReviewView';
import {
  appliedOf,
  cameraPathOf,
  maxPhotosOn,
  compareOffered,
  currentSide,
  marksOf,
  isEdited,
  photosGone,
  photosOffered,
  defaultsFor,
  failureSentence,
  linesPrint,
  photosInMemory,
  readingsOf,
  reviewPicturesOf,
  serverResult,
  singleResult,
  stitchResult,
  viewerPhotos,
} from './scan-flow';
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
  /** Before the photos go to the server for a compare: the words, then a tap. */
  | { kind: 'consent' }
  /** The side by side of the two readings. */
  | { kind: 'compare' }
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

/** What the review can do with the marks of an applied compare. */
function compareActions(
  session: CompareSession,
  review: ReviewState,
  to: {
    setSession: (next: CompareSession) => void;
    programmatic: (next: ReviewState) => void;
    onCompareAll: () => void;
  },
) {
  return {
    onPick: (rowId: string, choice: RowChoice) => {
      const next = chooseRow(session, rowId, choice);
      to.setSession(next);
      to.programmatic(applyRow(review, next, rowId));
    },
    isEdited: (rowId: string) => lineEdited(session, review, rowId),
    onSettle: (id: string) => to.setSession(settle(session, id)),
    onTotals: (side: CompareSide) => {
      const next = chooseTotals(session, side);
      to.setSession(next);
      to.programmatic(applyTotals(review, next));
    },
    onCompareAll: to.onCompareAll,
  };
}

/** Why a reading of a compare cannot start now: no server reader, or no consent yet. */
function blockOf(
  path: ScanMode,
  limits: ScanLimits | null,
  consented: boolean,
): 'unavailable' | 'consent' | null {
  if (path === 'device') return null;
  if (limits === null) return 'unavailable';
  return consented ? null : 'consent';
}

interface SideInput {
  files: File[];
  /** Photos the server reads in one scan: the rest are left out. */
  serverMax: number;
  /** The photos of the review with their reads, when the list is the same photos. */
  photos: PhotoList['photos'] | null;
  currency: string;
  groupId: string;
  auth: FlowProps['auth'];
  limits: ScanLimits | null;
  signal: AbortSignal;
  onProgress: (progress: Partial<Extract<Phase, { kind: 'working' }>>) => void;
  onPrepared: (file: Blob, picture: PreparedPhoto) => void;
}

/** One reading of a compare: on this device, or on the server with the photos it takes. */
async function readSide(path: ScanMode, input: SideInput) {
  const { files, signal } = input;
  const key = filesKey(files);
  if (path === 'device') {
    const [only] = files;
    const photos = input.photos ?? addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS).list.photos;
    const out =
      files.length === 1 && only !== undefined
        ? await runOnePhoto({
            file: only,
            currency: input.currency,
            signal,
            onStage: (stage, share) => input.onProgress({ stage, share, photo: null }),
            onPrepared: (picture) => input.onPrepared(only, picture),
          })
        : await runStitch({
            photos,
            currency: input.currency,
            signal,
            onStage: (stage, share, at) => input.onProgress({ stage, share, photo: at }),
            onPrepared: (id, picture) => {
              const photo = photos.find((p) => p.id === id);
              if (photo !== undefined) input.onPrepared(photo.file, picture);
            },
          });
    return out.kind === 'done' ? { kind: out.kind, reading: { ...out, key }, shrunk: false } : out;
  }
  const sent = files.slice(0, input.serverMax);
  const out = await runScan({
    files: sent,
    groupId: input.groupId,
    auth: input.auth,
    limits: input.limits as ScanLimits,
    signal,
    onStage: (stage) => input.onProgress({ stage, photos: sent.length }),
  });
  if (out.kind !== 'done') return out;
  const reading: Reading = { ...out, key: filesKey(sent), serverPhotos: sent.length };
  return { kind: out.kind, reading, shrunk: out.shrunk === true };
}

/** Never silent: say when photos were left out of the server reading or made smaller. */
function sideNotes(
  path: ScanMode,
  all: number,
  out: { shrunk?: boolean },
  serverMax: number,
): string[] {
  if (path === 'device') return [];
  const sent = Math.min(all, serverMax);
  return [
    sent < all ? t.scan.stitch.limitDropped(sent, serverMax) : null,
    out.shrunk === true ? t.scan.stitch.shrunk : null,
  ].filter((n): n is string => n !== null);
}

/**
 * The server reader as this group may use it. The public demo group never sends a photo to the
 * server reader (D36): reading on this device only, as on a server with the scan off. The server
 * refuses it as well.
 */
function serverReaderOf(scanLimits: ScanLimits | null, demo: boolean) {
  const limits = demo ? null : scanLimits;
  return {
    limits,
    // Photos of one receipt that the server reads in one scan. 1 keeps the one photo path.
    serverMax: limits === null ? 1 : scanMaxPhotos(limits),
    hosted: limits?.provider === 'anthropic',
    note: demo && scanLimits !== null ? t.demo.refused.serverReader : null,
  };
}

function ScanFlow({ ctx, auth }: FlowProps) {
  const { limits, serverMax, hosted, note } = serverReaderOf(useScanLimits(), useIsDemoGroup());
  const online = syncInputs.use().online;
  const reader = useReaderState();
  const serverAvailable = limits !== null;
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
  // The two readings of the photos in memory, and the compare of them. Never stored, never photos.
  const [readings, setReadings] = useState<Readings>(noReadings);
  const [session, setSession] = useState<CompareSession | null>(null);
  const [compareNotes, setCompareNotes] = useState<string[]>([]);
  // Both readers on at the capture screen: read both ways and compare. Off by default.
  const [both, setBoth] = useState(false);
  const bothRef = useRef(false);
  // What waits for the tap on the consent step.
  const pending = useRef<{ files: File[]; have: Readings } | null>(null);
  // The photos of the receipt, in memory only. Each keeps the text its read left, so a photo is
  // read once. Nothing here is stored.
  const [list, setList] = useState<PhotoList>(emptyPhotoList);
  const thumbs = usePhotoThumbs(list.photos);
  const [stitchNotice, setStitchNotice] = useState<string | null>(null);
  // Set when the list holds the parts of one PDF or one long screenshot (13.6), not photos.
  const [pieces, setPieces] = useState<StitchPieces | null>(null);
  // Why the guided camera could not start, shown above the photo inputs. Null: no problem.
  const [cameraProblem, setCameraProblem] = useState<CameraErrorCode | null>(null);
  // The lines as the scan made them, to tell whether the member edited them.
  const fresh = useRef<string | null>(null);
  // Where to go back to when a read of the photos is cancelled or fails.
  const before = useRef<{ list: PhotoList; review: ReviewState | null } | null>(null);
  // The pictures the reader read of each photo, by the photo's file. In memory only: never stored,
  // never sent. Kept with the expense only when the member keeps the receipt picture.
  const [prepared, setPrepared] = useState<ReadonlyMap<Blob, PreparedPhoto>>(() => new Map());
  const keepPrepared = useCallback((file: Blob, picture: PreparedPhoto) => {
    setPrepared((m) => new Map(m).set(file, picture));
  }, []);
  // Their decodes stay for the peeks while the flow is open. A picture that is replaced, "Start
  // over", and leaving the screen close them at once.
  useHeldPictures([...prepared.values()].map((p) => p.image));

  // A draft that waits in the tab session is kept up to date while the member edits it.
  useEffect(() => {
    if (phase.kind === 'review' && review !== null) saveReviewDraft(groupId, review);
  }, [phase.kind, review, groupId]);

  // Leaving the screen stops the poll. The job is not cancelled on the server (it has no route).
  useEffect(
    () => () => {
      abort.current?.abort();
      void deviceReader.terminate();
    },
    [],
  );

  // The heading takes focus when the view changes, so a screen reader hears the new view.
  useEffect(() => {
    document.getElementById('scan-title')?.focus();
  }, [phase.kind]);

  /** Starts a read of the photos: a read still running is cancelled first. */
  const beginRun = (): AbortController => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    return controller;
  };

  /**
   * A read of the photos failed. With no review yet the failure view shows; else the review stays
   * as it was and the reason shows above the photos.
   */
  const failBack = (
    previous: { list: PhotoList; review: ReviewState | null },
    failure: ScanFailure,
    path: ScanMode,
  ) => {
    if (previous.review === null) {
      setPhase({ kind: 'failed', failure, path });
      return;
    }
    setList(previous.list);
    setStitchNotice(failureSentence(failure));
    setPhase({ kind: 'review' });
  };

  const startReview = useCallback((state: ReviewState, file: File | null) => {
    fresh.current = linesPrint(state);
    // A new reading ends the compare of the old one.
    setSession(null);
    setPhoto(file);
    setReview(state);
    setPhase({ kind: 'review' });
  }, []);

  const finish = (controller: AbortController, file: File, path: ScanMode) => {
    return (
      outcome: Awaited<ReturnType<typeof runScan>> | Awaited<ReturnType<typeof runOnePhoto>>,
    ) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'failed') {
        bothRef.current = false;
        setPhase({ kind: 'failed', failure: outcome.failure, path });
        return;
      }
      const { state, reading } = singleResult(outcome, file, defaultsFor(ctx, false));
      setReadings((r) => withReading(r, path, reading));
      startReview(state, file);
      if (path === 'device') askToSend([file], reading);
    };
  };

  const scanFile = (file: File, path: ScanMode) => {
    const controller = beginRun();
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
    void runOnePhoto({
      file,
      currency: ctx.currency,
      signal: controller.signal,
      onStage: (stage, share) => {
        if (!controller.signal.aborted) {
          setPhase({ kind: 'working', path, stage, share, photo: null });
        }
      },
      onPrepared: (picture) => {
        if (!controller.signal.aborted) keepPrepared(file, picture);
      },
    }).then(finish(controller, file, path));
  };

  /**
   * Reads the photos of the list that no read has seen, then joins them all into one draft. Each
   * photo is read once and keeps its text, so adding one photo reads one photo. A cancel or a
   * failure with a review on screen goes back to that review as it was.
   */
  const stitch = (next: PhotoList, dropped = 0, from: StitchPieces | null = null) => {
    const controller = beginRun();
    const previous = { list, review };
    before.current = previous;
    // The server takes one photo: after photos were joined it has nothing to retry with.
    setLastFile(null);
    setStitchNotice(null);
    setList(next);
    setPhase({ kind: 'working', path: 'device', stage: 'preparing', share: null, photo: null });
    setPieces(from);
    void runStitch({
      ...(from === null ? {} : { pieces: from }),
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
      onPrepared: (id, picture) => {
        const photo = next.photos.find((p) => p.id === id);
        if (!controller.signal.aborted && photo !== undefined) keepPrepared(photo.file, picture);
      },
    }).then((outcome) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'failed') {
        failBack(previous, outcome.failure, 'device');
        return;
      }
      const files = next.photos.map((p) => p.file);
      const { state, reading } = stitchResult(
        outcome,
        files,
        previous.review,
        defaultsFor(ctx, false),
      );
      setReadings((r) => withReading(r, 'device', reading));
      startReview(state, null);
      setStitchNotice(
        dropped > 0 ? t.scan.stitch.limitDropped(next.photos.length, SCAN_MAX_PHOTOS) : null,
      );
      askToSend(files, reading);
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
    const controller = beginRun();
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
        failBack(previous, outcome.failure, 'server');
        return;
      }
      const result = serverResult(
        outcome,
        next.photos.map((p) => p.file),
        previous.review,
        defaultsFor(ctx, false),
        { dropped, max: serverMax },
      );
      const [only] = next.photos;
      setReadings((r) => withReading(r, 'server', result.reading));
      startReview(result.state, count === 1 && only !== undefined ? only.file : null);
      setStitchNotice(result.notice);
    });
  };

  /** Photos from the gallery or the guided camera, read on the server. */
  const readOnServer = (files: File[]) => {
    const { list: first, dropped } = addPhotos(emptyPhotoList, files, serverMax);
    before.current = null;
    sendToServer(first, dropped);
  };

  /** The photos of the receipt that are in memory now. Empty after a reload. */
  const filesNow = (): File[] => photosInMemory(list.photos, photo);

  /** After both readers were on and the device read: ask before the photos go to the server. */
  const askToSend = (files: File[], reading: Reading) => {
    if (!bothRef.current) return;
    bothRef.current = false;
    pending.current = { files, have: { device: reading, server: null } };
    setPhase({ kind: 'consent' });
  };

  /** Opens the side by side of two readings. */
  const openCompare = (have: Readings, current: CompareSide) => {
    const next =
      session !== null && session.device === have.device && session.server === have.server
        ? session
        : startSession(have, current);
    if (next === null) {
      setStitchNotice(t.scan.compare.currencyDiffers);
      setPhase({ kind: 'review' });
      return;
    }
    if (next !== session && review !== null) {
      // The lines get their rows now, so the marks show on the review after Back as well as
      // after "Use this result". The review is the reading of the current side, so it holds the
      // default choices already.
      const attached = attachRows(review, next);
      programmatic(attached);
      setSession({ ...next, applied: true });
    } else setSession(next);
    setPhase({ kind: 'compare' });
  };

  /**
   * Reads the photos the other way and opens the compare. The device reading comes first (it needs
   * no consent), then the server reading after the member has seen the words and tapped. The
   * server reading is a normal scan: limits, progress, cancel, and failures are the same. A cancel
   * or a failure goes back to the review as it was, with the reason above the photos.
   */
  const runCompare = (files: File[], start: Readings, consented: boolean) => {
    if (review === null || files.length === 0) return;
    const controller = beginRun();
    before.current = { list, review };
    setStitchNotice(null);
    const key = filesKey(files);
    const current = currentSide(review);
    const sameList =
      list.photos.length === files.length && list.photos.every((p, i) => p.file === files[i]);
    const notes: string[] = [];
    const stop = (sentence: string | null) => {
      if (abort.current !== controller) return;
      abort.current = null;
      before.current = null;
      setStitchNotice(sentence);
      setPhase({ kind: 'review' });
    };
    const working = (path: ScanMode, progress: Partial<Extract<Phase, { kind: 'working' }>>) => {
      if (controller.signal.aborted) return;
      setPhase({
        kind: 'working',
        path,
        stage: 'preparing',
        share: null,
        photo: null,
        ...progress,
      });
    };
    const unavailable = failureSentence({ kind: online ? 'unavailable' : 'offline' });
    const photos = sameList ? list.photos : null;
    void (async () => {
      let have = start;
      for (const path of ['device', 'server'] as const) {
        if (have[path] !== null) continue;
        const block = blockOf(path, limits, consented);
        if (block === 'unavailable') {
          stop(unavailable);
          return;
        }
        if (block === 'consent') {
          abort.current = null;
          before.current = null;
          pending.current = { files, have };
          setPhase({ kind: 'consent' });
          return;
        }
        working(path, {});
        const out = await readSide(path, {
          files,
          serverMax,
          photos,
          currency: ctx.currency,
          groupId,
          auth,
          limits,
          signal: controller.signal,
          onProgress: (progress) => working(path, progress),
          onPrepared: (file, picture) => {
            if (!controller.signal.aborted) keepPrepared(file, picture);
          },
        });
        if (abort.current !== controller || out.kind === 'cancelled') return;
        if (out.kind === 'failed') {
          setReadings(have);
          stop(failureSentence(out.failure));
          return;
        }
        notes.push(...sideNotes(path, files.length, out, serverMax));
        have = withReading(have, path, { ...out.reading, key });
      }
      abort.current = null;
      before.current = null;
      setReadings(have);
      setCompareNotes(notes);
      openCompare(have, current);
    })();
  };

  /** The compare button of the review. */
  const startCompare = () => {
    const files = filesNow();
    const have = readingsOf(readings, files);
    if (have.device !== null && have.server !== null) {
      openCompare(have, currentSide(review));
      return;
    }
    runCompare(files, have, false);
  };

  /** Photos chosen again after a reload: nothing in memory is of them, so both are read. */
  const compareWithPhotos = (files: File[]) => {
    const { list: next } = addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS);
    setList(next);
    setReadings(noReadings);
    setSession(null);
    runCompare(
      next.photos.map((p) => p.file),
      noReadings,
      false,
    );
  };

  const sendForCompare = () => {
    const p = pending.current;
    pending.current = null;
    if (p === null) {
      setPhase({ kind: 'review' });
      return;
    }
    runCompare(p.files, p.have, true);
  };

  /** "Use this result": the choices go into the review. */
  const useResult = (choices: MergeChoices, totalsChosen: boolean) => {
    if (session === null || review === null) return;
    const next: CompareSession = {
      ...session,
      choices,
      settled: totalsChosen || session.settled.includes('totals') ? ['totals'] : [],
      applied: true,
    };
    try {
      const state = reviewFromSession(next, review, choices);
      setSession(next);
      setReview(state);
      fresh.current = linesPrint(state);
      setStitchNotice(null);
      setPhase({ kind: 'review' });
    } catch {
      setPhase({ kind: 'review' });
    }
  };

  /** A change that the compare makes to the review. It keeps the "edited" mark of the member. */
  const programmatic = (next: ReviewState) => {
    const edited =
      review !== null && fresh.current !== null && linesPrint(review) !== fresh.current;
    setReview(next);
    if (!edited) fresh.current = linesPrint(next);
  };

  const onPick = (files: File[]) => {
    // A PDF or a long screenshot is split into parts first (13.6). A PDF is read on this device.
    if (serverAvailable && !both && mode === 'server' && !files.some(isPdfFile)) {
      pickPhotos(files);
      return;
    }
    const controller = beginRun();
    setPhase({ kind: 'working', path: 'device', stage: 'preparing', share: null, photo: null });
    void planPicked(files, { currency: ctx.currency, signal: controller.signal }).then((plan) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (plan.kind === 'cancelled') return;
      if (plan.kind === 'failed') {
        setPhase({ kind: 'failed', failure: plan.failure, path: 'device' });
        return;
      }
      if (plan.kind === 'pieces') {
        for (const [file, picture] of plan.prepared) keepPrepared(file, picture);
        before.current = null;
        stitch(plan.list, 0, plan.pieces);
        return;
      }
      pickPhotos(files);
    });
  };

  const pickPhotos = (files: File[]) => {
    const path = serverAvailable && !both ? mode : 'device';
    bothRef.current = serverAvailable && both;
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
    bothRef.current = false;
    // The reader worker stops with the cancel. Its memory goes back at once.
    void deviceReader.terminate();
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
    setReadings(noReadings);
    setSession(null);
    setPrepared(new Map());
    setPieces(null);
    bothRef.current = false;
    pending.current = null;
    fresh.current = null;
    setPhase({ kind: 'capture' });
  };

  // Up to the form it was opened from (features/navigation/up.ts): a pop, so the form keeps what
  // was typed and its own Back still leads to where it was opened from.
  const back = useGoUp('/group/add');

  // The pictures of the receipt for the review: the peek of each line, the viewer, and what the
  // save can keep. Made again only when the photos, the pictures, or the readings change.
  const reviewPictures = useMemo(
    () =>
      reviewPicturesOf({
        review,
        files: photosInMemory(list.photos, photo),
        readings,
        prepared,
        limits,
        session,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `review` is new on each render; its scan and source say what changed
    [review?.scanned, review?.source, list.photos, photo, readings, prepared, limits, session],
  );

  if (phase.kind === 'working') {
    return (
      <ProgressView
        stage={phase.stage}
        path={phase.path}
        share={phase.share}
        photo={phase.photo}
        photos={phase.photos ?? 1}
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
  if (phase.kind === 'consent') {
    const have = (pending.current?.files ?? filesNow()).length;
    return (
      <CompareConsent
        photos={Math.min(have, serverMax)}
        have={have}
        hosted={hosted}
        onSend={sendForCompare}
        onCancel={() => {
          pending.current = null;
          setPhase({ kind: 'review' });
        }}
      />
    );
  }
  if (phase.kind === 'compare' && session !== null && review !== null) {
    return (
      <CompareView
        session={session}
        edited={isEdited(review, fresh.current)}
        notes={compareNotes}
        onUse={useResult}
        onBack={() => setPhase({ kind: 'review' })}
      />
    );
  }
  if (phase.kind === 'review' && review !== null) {
    const applied = appliedOf(session);
    return (
      <ReviewView
        ctx={ctx}
        state={review}
        onChange={(update) => {
          if (applied === null) {
            setReview((s) => (s === null ? s : update(s)));
            return;
          }
          // A hand edit settles the mark of the line it changes.
          const next = update(review);
          setReview(next);
          setSession(syncAfterEdit(applied, review, next));
        }}
        marks={marksOf(applied, review)}
        compare={
          applied === null
            ? undefined
            : compareActions(applied, review, {
                setSession,
                programmatic,
                onCompareAll: () => setPhase({ kind: 'compare' }),
              })
        }
        compareEntry={
          <ReviewCompareEntry
            review={review}
            serverAvailable={serverAvailable}
            hasPhotos={filesNow().length > 0}
            onStart={startCompare}
            onPick={compareWithPhotos}
          />
        }
        photo={photo}
        pictures={reviewPictures}
        restored={restored !== null && photo === null && photosGone(review, list)}
        onStartOver={startOver}
        onTryServer={tryServer}
        hosted={hosted}
        photos={
          <ReviewPhotos
            review={review}
            list={list}
            pieces={pieces}
            thumbs={thumbs}
            serverMax={serverMax}
            hosted={hosted}
            edited={isEdited(review, fresh.current)}
            notice={stitchNotice}
            onStitch={stitch}
            onSend={sendToServer}
            onEmpty={startOver}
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
        onCancel={() => setPhase({ kind: 'capture' })}
        viewer={{
          kind: cameraPath,
          photos: (files) => viewerPhotos(files, new Map(), cameraPath, limits),
        }}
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
      provider={limits?.provider}
      serverMaxPhotos={serverMax}
      mode={mode}
      onModeChange={setMode}
      reader={reader}
      online={online}
      onPick={onPick}
      onByHand={byHand}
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
