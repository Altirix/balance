import type { CompareSide } from '@balance/core';
import { loadLastCurrency } from '../../features/currency/last';
import { selectableMembers } from '../../features/expenses/members';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { dateInZone } from '../../group/events';
import type { ScanFailure } from '../../features/scan/failure';
import {
  filesKey,
  reviewMarks,
  rowPosition,
  type CompareSession,
  type Reading,
  type Readings,
} from '../../features/scan/compare';
import type { DeviceOutcome } from '../../features/scan/ocr/run';
import type { PhotoList } from '../../features/scan/stitch/photos';
import type { StitchOutcome, StitchPieces } from '../../features/scan/stitch/run';
import { previewPhoto, type PreparedPhoto } from '../../features/scan/stitch/read-page';
import {
  viewerProcessed,
  type ViewerPhoto,
  type ViewerProcessed,
} from '../../features/receipt-pictures/viewer';
import { t } from '../../i18n';
import { SCAN_MAX_PHOTOS } from '../../features/scan/constants';
import { sentImages, type ScanLimits, type ScanOutcome } from '../../features/scan/run';
import { reviewFromScan, type ReviewDefaults, type ReviewState } from '../../features/scan/review';
import type { ReviewPictures } from './ReviewView';

/*
 * What the scan flow (`ScanReceipt`) makes from a reading: the review, the reading kept for a
 * compare, the notes, and the pictures of the review. Plain functions of their inputs.
 */

/** What the member edited in the lines and totals: the part that reading again would replace. */
export function linesPrint(state: ReviewState): string {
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
export function failureSentence(failure: ScanFailure): string {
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
export function photosInMemory(photos: PhotoList['photos'], photo: File | null): File[] {
  if (photos.length > 0) return photos.map((p) => p.file);
  return photo === null ? [] : [photo];
}

export function defaultsFor(ctx: ExpenseScreenContext, byHand: boolean): ReviewDefaults {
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

type Done<T> = Extract<T, { kind: 'done' }>;

/** A reading of one photo, on this device or on the server, as a review and a kept reading. */
export function singleResult(
  outcome: Done<ScanOutcome> | Done<DeviceOutcome>,
  file: File,
  defaults: ReviewDefaults,
): { state: ReviewState; reading: Reading } {
  const places = 'places' in outcome ? outcome.places : undefined;
  const reading: Reading = {
    draft: outcome.draft,
    warnings: outcome.warnings,
    key: filesKey([file]),
    ...('info' in outcome ? { info: outcome.info } : {}),
    ...(places === undefined ? {} : { places }),
  };
  const state =
    'info' in outcome
      ? reviewFromScan(outcome.draft, outcome.warnings, defaults, {
          ...outcome.info,
          ...(places === undefined ? {} : { positions: places.items }),
        })
      : reviewFromScan(outcome.draft, outcome.warnings, defaults);
  return { state, reading };
}

/** Several photos joined on this device, as a review that keeps the expense fields. */
export function stitchResult(
  outcome: Done<StitchOutcome>,
  files: readonly File[],
  old: ReviewState | null,
  defaults: ReviewDefaults,
): { state: ReviewState; reading: Reading } {
  const { places } = outcome;
  const made = reviewFromScan(outcome.draft, outcome.warnings, defaults, {
    ...outcome.info,
    merge: outcome.merge,
    ...(places === undefined ? {} : { positions: places.items }),
  });
  const reading: Reading = {
    draft: outcome.draft,
    warnings: outcome.warnings,
    info: outcome.info,
    merge: outcome.merge,
    key: filesKey(files),
    ...(places === undefined ? {} : { places }),
  };
  return { state: keepExpenseFields(made, old), reading };
}

/** Photos read on the server in one scan, as a review, a reading, and the note to show. */
export function serverResult(
  outcome: Done<ScanOutcome>,
  files: readonly File[],
  old: ReviewState | null,
  defaults: ReviewDefaults,
  limit: { dropped: number; max: number },
): { state: ReviewState; reading: Reading; notice: string | null } {
  const count = files.length;
  const made: ReviewState = {
    ...reviewFromScan(outcome.draft, outcome.warnings, defaults),
    serverPhotos: count,
  };
  // Never silent: say when photos were left out or made smaller.
  const notes = [
    limit.dropped > 0 ? t.scan.stitch.limitDropped(count, limit.max) : null,
    outcome.shrunk === true ? t.scan.stitch.shrunk : null,
  ].filter((n): n is string => n !== null);
  return {
    state: keepExpenseFields(made, old),
    reading: {
      draft: outcome.draft,
      warnings: outcome.warnings,
      serverPhotos: count,
      key: filesKey(files),
    },
    notice: notes.length > 0 ? notes.join(' ') : null,
  };
}

/** The readings of these photos that are in memory. */
export function readingsOf(readings: Readings, files: readonly File[]): Readings {
  const key = filesKey(files);
  return {
    device: readings.device?.key === key ? readings.device : null,
    server: readings.server?.key === key ? readings.server : null,
  };
}

/** The side of a compare that the review shows now. */
export function currentSide(review: ReviewState | null): CompareSide {
  return review?.source === 'server' ? 'b' : 'a';
}

interface PicturesInput {
  review: ReviewState | null;
  files: readonly File[];
  readings: Readings;
  prepared: ReadonlyMap<Blob, PreparedPhoto>;
  limits: ScanLimits | null;
  session: CompareSession | null;
}

/**
 * The pictures of the receipt for the review: the peek of each line, the viewer, and what the
 * save can keep. Null for a review typed by hand or with no photo in memory.
 */
export function reviewPicturesOf({
  review,
  files,
  readings,
  prepared,
  limits,
  session,
}: PicturesInput): ReviewPictures | null {
  if (review === null || !review.scanned || files.length === 0) return null;
  const device = readingsOf(readings, files).device;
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
}

/** True when the member changed the lines since the last reading. */
export function isEdited(review: ReviewState, fresh: string | null): boolean {
  return fresh !== null && linesPrint(review) !== fresh;
}

/** "Compare with ...": a scanned receipt that the other reader can read too. */
export function compareOffered(review: ReviewState, serverAvailable: boolean): boolean {
  if (!review.scanned) return false;
  return review.source === 'server' || (review.source === 'device' && serverAvailable);
}

/** True for a scanned review whose photos are no longer in the list (after a reload). */
export function photosGone(review: ReviewState, list: PhotoList): boolean {
  return review.scanned && list.photos.length === 0;
}

/** The photos panel of the review: photos of a path that reads several, and not parts of a PDF. */
export function photosOffered(
  review: ReviewState,
  serverMax: number,
  list: PhotoList,
  pieces: StitchPieces | null,
): boolean {
  const several = review.source === 'device' || (review.source === 'server' && serverMax > 1);
  return several && list.photos.length > 0 && pieces === null;
}

/** The marks of an applied compare on the review, or null. */
export function marksOf(applied: CompareSession | null, review: ReviewState) {
  return applied === null ? null : reviewMarks(applied, review);
}

/** The reader the guided camera takes photos for. */
export function cameraPathOf(
  serverAvailable: boolean,
  mode: 'device' | 'server',
  both: boolean,
): 'device' | 'server' {
  return serverAvailable && mode === 'server' && !both ? 'server' : 'device';
}

/** The compare session once its choices are in the review, or null. */
export function appliedOf(session: CompareSession | null): CompareSession | null {
  return session?.applied === true ? session : null;
}

/** Most photos of one receipt on a path. */
export function maxPhotosOn(path: 'device' | 'server' | 'hand', serverMax: number): number {
  return path === 'server' ? serverMax : SCAN_MAX_PHOTOS;
}
