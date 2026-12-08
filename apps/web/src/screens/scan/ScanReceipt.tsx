import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGoUp } from '../../features/navigation/up';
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
import {
  applyRow,
  applyTotals,
  attachRows,
  lineEdited,
  rowPosition,
  chooseRow,
  chooseTotals,
  filesKey,
  noReadings,
  reviewFromSession,
  reviewMarks,
  settle,
  startSession,
  syncAfterEdit,
  withReading,
  type CompareSession,
  type Reading,
  type Readings,
} from '../../features/scan/compare';
import { readOnTheServer, readOnThisDevice } from '../../features/scan/compare-run';
import type { CompareSide, MergeChoices, RowChoice } from '@balance/core';
import { deviceReader } from '../../features/scan/ocr/device';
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
import { runStitch, type StitchPieces } from '../../features/scan/stitch/run';
import { isPdfFile, planPicked } from '../../features/scan/pdf/run';
import { previewPhoto, type PreparedPhoto } from '../../features/scan/stitch/read-page';
import type { ScanPlaces } from '../../features/scan/places';
import { useHeldPictures } from '../../features/receipt-pictures/bitmap';
import {
  viewerProcessed,
  type ViewerPhoto,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';
import { t } from '../../i18n';
import {
  runScan,
  scanMaxPhotos,
  sentImages,
  type ScanLimits,
  type ScanStage,
} from '../../features/scan/run';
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
import { CompareConsent } from './CompareConsent';
import { CompareEntry } from './CompareEntry';
import { CompareView } from './CompareView';
import { CaptureView, type ScanMode } from './CaptureView';
import { useIsDemoGroup } from '../../features/demo';
import { FailureView } from './FailureView';
import { ProgressView } from './ProgressView';
import { PhotosPanel } from './PhotosPanel';
import { ReviewView, type ReviewPictures } from './ReviewView';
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

/** What the member edited in the lines and totals: the part that reading again would replace. */
function linesPrint(state: ReviewState): string {
  const { lines, tax, taxIncluded, taxGroups, service, tip, total } = state;
  return JSON.stringify({ lines, tax, taxIncluded, taxGroups, service, tip, total });
}

/**
 * A new reading of the photos: the lines are new, what the member typed about the expense stays,
 * the whole "Paid by" setup included (several payers, their entry mode and amounts).
 */
export function keepExpenseFields(made: ReviewState, old: ReviewState | null): ReviewState {
  if (old === null) return made;
  return {
    ...made,
    title: old.title,
    date: old.date,
    categoryId: old.categoryId,
    payerId: old.payerId,
    payers: old.payers,
    serviceSplit: old.serviceSplit,
  };
}

/** A failure of a photo run as one sentence for the review, which stays where it is. */
function failureSentence(failure: ScanFailure): string {
  const kind = failure.kind === 'quota' || failure.kind === 'busy' ? 'unknown' : failure.kind;
  const text = t.scan.failure[kind];
  return `${text.title}. ${text.body}`;
}

/**
 * The photos as a server scan would send them, for the viewer: exactly the pictures of
 * `sentImages`, made once for the list.
 */
function sentMaker(
  files: readonly File[],
  limits: ScanLimits,
): (index: number) => Promise<ViewerProcessed | null> {
  let job: ReturnType<typeof sentImages> | null = null;
  return async (index) => {
    job ??= sentImages(files, limits);
    const upload = (await job).uploads[index];
    if (upload === undefined) return null;
    // The pipeline knows the size it made: no decode just to learn it.
    return {
      picture: { image: upload.blob, width: upload.width, height: upload.height },
      outline: null,
      photoWidth: upload.width,
      photoHeight: upload.height,
      steps: [],
    };
  };
}

/** The photos of a viewer before or after a reading, on one path. */
export function viewerPhotos(
  files: readonly File[],
  prepared: ReadonlyMap<Blob, PreparedPhoto>,
  kind: 'device' | 'server',
  limits: ScanLimits | null,
): ViewerPhoto[] {
  const sent = kind === 'server' && limits !== null ? sentMaker(files, limits) : null;
  return files.map((file, i) => {
    const known = kind === 'device' ? (prepared.get(file) ?? null) : null;
    return {
      key: `${i}:${file.name}:${file.size}:${file.lastModified}`,
      original: file,
      processed: known === null ? null : viewerProcessed(known),
      make:
        sent !== null
          ? () => sent(i)
          : () => previewPhoto(file).then((p) => (p === null ? null : viewerProcessed(p))),
    };
  });
}

/** The photos of the receipt in memory: the list, or the one picked photo. Empty after a reload. */
function photosInMemory(photos: PhotoList['photos'], photo: File | null): File[] {
  if (photos.length > 0) return photos.map((p) => p.file);
  return photo === null ? [] : [photo];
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
  const scanLimits = useScanLimits();
  // The public demo group never sends a photo to the server reader (D36): reading on this device
  // only, as on a server with the scan off. The server refuses it as well.
  const demo = useIsDemoGroup();
  const limits = demo ? null : scanLimits;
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
  // The two readings of the photos in memory, and the compare of them. Never stored, never photos.
  const [readings, setReadings] = useState<Readings>(noReadings);
  const [session, setSession] = useState<CompareSession | null>(null);
  const [compareNotes, setCompareNotes] = useState<string[]>([]);
  // "Read both ways and compare" on the capture screen. Off by default.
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
      outcome: Awaited<ReturnType<typeof runScan>> | Awaited<ReturnType<typeof runOnDevice>>,
    ) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'failed') {
        bothRef.current = false;
        setPhase({ kind: 'failed', failure: outcome.failure, path });
        return;
      }
      const defaults = defaultsFor(ctx, false);
      const places: ScanPlaces | undefined = 'places' in outcome ? outcome.places : undefined;
      const reading: Reading = {
        draft: outcome.draft,
        warnings: outcome.warnings,
        key: filesKey([file]),
        ...('info' in outcome ? { info: outcome.info } : {}),
        ...(places === undefined ? {} : { places }),
      };
      setReadings((r) => withReading(r, path, reading));
      if ('info' in outcome) {
        startReview(
          reviewFromScan(outcome.draft, outcome.warnings, defaults, {
            ...outcome.info,
            ...(places === undefined ? {} : { positions: places.items }),
          }),
          file,
        );
      } else {
        startReview(reviewFromScan(outcome.draft, outcome.warnings, defaults), file);
      }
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
    void runOnDevice({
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
      const made = reviewFromScan(outcome.draft, outcome.warnings, defaultsFor(ctx, false), {
        ...outcome.info,
        merge: outcome.merge,
        ...(outcome.places === undefined ? {} : { positions: outcome.places.items }),
      });
      const state = keepExpenseFields(made, previous.review);
      const reading: Reading = {
        draft: outcome.draft,
        warnings: outcome.warnings,
        info: outcome.info,
        merge: outcome.merge,
        key: filesKey(next.photos.map((p) => p.file)),
        ...(outcome.places === undefined ? {} : { places: outcome.places }),
      };
      setReadings((r) => withReading(r, 'device', reading));
      startReview(state, null);
      setStitchNotice(
        dropped > 0 ? t.scan.stitch.limitDropped(next.photos.length, SCAN_MAX_PHOTOS) : null,
      );
      askToSend(
        next.photos.map((p) => p.file),
        reading,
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
      const made: ReviewState = {
        ...reviewFromScan(outcome.draft, outcome.warnings, defaultsFor(ctx, false)),
        serverPhotos: count,
      };
      const state = keepExpenseFields(made, previous.review);
      const [only] = next.photos;
      setReadings((r) =>
        withReading(r, 'server', {
          draft: outcome.draft,
          warnings: outcome.warnings,
          serverPhotos: count,
          key: filesKey(next.photos.map((p) => p.file)),
        }),
      );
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

  /** The photos of the receipt that are in memory now. Empty after a reload. */
  const filesNow = (): File[] => photosInMemory(list.photos, photo);

  /** After "Read both ways" read on the device: ask before the photos go to the server. */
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
    const current: CompareSide = review.source === 'server' ? 'b' : 'a';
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
    void (async () => {
      let have = start;
      for (const path of ['device', 'server'] as const) {
        if (have[path] !== null) continue;
        if (path === 'server') {
          if (limits === null) {
            stop(failureSentence({ kind: online ? 'unavailable' : 'offline' }));
            return;
          }
          if (!consented) {
            abort.current = null;
            before.current = null;
            pending.current = { files, have };
            setPhase({ kind: 'consent' });
            return;
          }
        }
        setPhase({ kind: 'working', path, stage: 'preparing', share: null, photo: null });
        const sent = path === 'server' ? files.slice(0, serverMax) : files;
        const out =
          path === 'device'
            ? await readOnThisDevice({
                files,
                ...(sameList ? { photos: list.photos } : {}),
                currency: ctx.currency,
                signal: controller.signal,
                onStage: (stage, share, at) => {
                  if (!controller.signal.aborted) {
                    setPhase({ kind: 'working', path, stage, share, photo: at });
                  }
                },
                onPrepared: (file, picture) => {
                  if (!controller.signal.aborted) keepPrepared(file, picture);
                },
              })
            : await readOnTheServer({
                files: sent,
                groupId,
                auth,
                limits: limits as NonNullable<typeof limits>,
                signal: controller.signal,
                onStage: (stage) => {
                  if (!controller.signal.aborted) {
                    setPhase({
                      kind: 'working',
                      path,
                      stage,
                      share: null,
                      photo: null,
                      photos: sent.length,
                    });
                  }
                },
              });
        if (abort.current !== controller || out.kind === 'cancelled') return;
        if (out.kind === 'failed') {
          setReadings(have);
          stop(failureSentence(out.failure));
          return;
        }
        if (path === 'server') {
          if (sent.length < files.length)
            notes.push(t.scan.stitch.limitDropped(sent.length, serverMax));
          if (out.shrunk === true) notes.push(t.scan.stitch.shrunk);
        }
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
    const key = filesKey(files);
    const have: Readings = {
      device: readings.device?.key === key ? readings.device : null,
      server: readings.server?.key === key ? readings.server : null,
    };
    if (have.device !== null && have.server !== null) {
      openCompare(have, review?.source === 'server' ? 'b' : 'a');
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
  const reviewPictures = useMemo((): ReviewPictures | null => {
    if (review === null || !review.scanned) return null;
    const files = photosInMemory(list.photos, photo);
    if (files.length === 0) return null;
    const key = filesKey(files);
    const device = readings.device?.key === key ? readings.device : null;
    const places = device?.places ?? null;
    const strips = files.map((f) => {
      const p = prepared.get(f);
      return p === undefined ? null : { image: p.image, width: p.width, height: p.height };
    });
    const kind = review.source === 'server' ? 'server' : 'device';
    return {
      strips,
      viewer: {
        photos: viewerPhotos(files, prepared, kind, limits),
        placements: places?.placements ?? null,
        kind,
      },
      save:
        places !== null && strips.some((x) => x !== null)
          ? { strips, placements: places.placements, totalsEnd: places.totalsEnd }
          : null,
      originals: files,
      ...(session === null
        ? {}
        : {
            rowPosition: (rowId: string) => {
              const row = session.result.rows.find((r) => r.id === rowId);
              return row === undefined ? null : rowPosition(session, row);
            },
          }),
    };
  }, [review?.scanned, review?.source, list.photos, photo, readings, prepared, limits, session]);

  if (phase.kind === 'working') {
    return (
      <ProgressView
        stage={phase.stage}
        path={phase.path}
        share={phase.share}
        photo={phase.photo}
        photos={phase.photos ?? 1}
        provider={limits?.provider}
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
        edited={fresh.current !== null && linesPrint(review) !== fresh.current}
        notes={compareNotes}
        onUse={useResult}
        onBack={() => setPhase({ kind: 'review' })}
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
        onChange={(update) => {
          if (session === null || !session.applied) {
            setReview((s) => (s === null ? s : update(s)));
            return;
          }
          // A hand edit settles the mark of the line it changes.
          const next = update(review);
          setReview(next);
          setSession(syncAfterEdit(session, review, next));
        }}
        marks={session !== null && session.applied ? reviewMarks(session, review) : null}
        compare={
          session !== null && session.applied
            ? {
                onPick: (rowId: string, choice: RowChoice) => {
                  const next = chooseRow(session, rowId, choice);
                  setSession(next);
                  programmatic(applyRow(review, next, rowId));
                },
                isEdited: (rowId: string) => lineEdited(session, review, rowId),
                onSettle: (id: string) => setSession(settle(session, id)),
                onTotals: (side: CompareSide) => {
                  const next = chooseTotals(session, side);
                  setSession(next);
                  programmatic(applyTotals(review, next));
                },
                onCompareAll: () => setPhase({ kind: 'compare' }),
              }
            : undefined
        }
        compareEntry={
          review.scanned &&
          (review.source === 'server' || (review.source === 'device' && serverAvailable)) ? (
            <CompareEntry
              toward={review.source === 'device' ? 'server' : 'device'}
              hasPhotos={filesNow().length > 0}
              ready={false}
              onStart={startCompare}
              onPick={compareWithPhotos}
            />
          ) : null
        }
        photo={photo}
        pictures={reviewPictures}
        restored={restored !== null && photo === null && review.scanned && list.photos.length === 0}
        onStartOver={startOver}
        onTryServer={tryServer}
        hosted={hosted}
        photos={
          (review.source === 'device' || (review.source === 'server' && serverMax > 1)) &&
          list.photos.length > 0 &&
          pieces === null ? (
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
        max={serverAvailable && mode === 'server' && !both ? serverMax : SCAN_MAX_PHOTOS}
        onDone={(files) => {
          setCameraProblem(null);
          onPick(files);
        }}
        onCancel={() => setPhase({ kind: 'capture' })}
        viewer={{
          kind: serverAvailable && mode === 'server' && !both ? 'server' : 'device',
          photos: (files) =>
            viewerPhotos(
              files,
              new Map(),
              serverAvailable && mode === 'server' && !both ? 'server' : 'device',
              limits,
            ),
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
      note={demo && scanLimits !== null ? t.demo.refused.serverReader : null}
    />
  );
}
