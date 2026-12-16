import type { CompareSide } from '@balance/receipt-reader';
import { loadLastCurrency } from '../currency/last';
import { selectableMembers } from '../expenses/members';
import type { ExpenseScreenContext } from '../expenses/state';
import { dateInZone } from '../../group/events';
import { t } from '../../i18n';
import { filesKey, type CompareSession, type Reading, type Readings } from './compare';
import type { ScanFailure } from './failure';
import { reviewFromScan, type ReviewDefaults, type ReviewState } from './review';
import type { ScanOutcome } from './run';
import type { PhotoList } from './stitch/photos';
import type { StitchOutcome } from './stitch/run';

/*
 * What a scan session makes from a reading: the review, the reading kept for a compare, and the
 * notes. Plain functions of their inputs.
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
function keepExpenseFields(made: ReviewState, old: ReviewState | null): ReviewState {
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
  outcome: Done<ScanOutcome> | Done<StitchOutcome>,
  file: File,
  defaults: ReviewDefaults,
): { state: ReviewState; reading: Reading } {
  const places = 'places' in outcome ? outcome.places : undefined;
  const ocr = 'ocr' in outcome ? outcome.ocr : undefined;
  const reading: Reading = {
    draft: outcome.draft,
    warnings: outcome.warnings,
    key: filesKey([file]),
    ...('info' in outcome ? { info: outcome.info } : {}),
    ...(places === undefined ? {} : { places }),
    ...(ocr === undefined ? {} : { ocr }),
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
  const { places, ocr } = outcome;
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
    ...(ocr === undefined ? {} : { ocr }),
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

/** True when the member changed the lines since the last reading. */
export function isEdited(review: ReviewState, fresh: string | null): boolean {
  return fresh !== null && linesPrint(review) !== fresh;
}

/** True for a scanned review whose photos are no longer in the list (after a reload). */
export function photosGone(review: ReviewState, list: PhotoList): boolean {
  return review.scanned && list.photos.length === 0;
}

/** The compare session once its choices are in the review, or null. */
export function appliedOf(session: CompareSession | null): CompareSession | null {
  return session?.applied === true ? session : null;
}
