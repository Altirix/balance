import type { CompareSide } from '@balance/receipt-reader';
import { loadLastCurrency } from '../currency/last';
import { selectableMembers } from '../expenses/data';
import { dateInZone } from '../../group/events';
import { t } from '../../i18n';
import { filesKey, type CompareSession, type Reading, type Readings } from './compare';
import type { ScanFailure } from './failure';
import { reviewFromScan, type ReviewDefaults, type ReviewState } from './review';
import type { ScanOutcome } from './run';
import type { ScanEnv } from './session';
import type { PhotoList } from './stitch/photos';
import type { StitchOutcome } from './stitch/run';

/** What the member edited in the lines and totals: the part that reading again would replace. */
export function linesPrint(state: ReviewState): string {
  const { lines, tax, taxIncluded, taxGroups, service, tip, total } = state;
  return JSON.stringify({ lines, tax, taxIncluded, taxGroups, service, tip, total });
}

/** A new reading of the photos: the lines are new, what the member typed about the expense stays. */
function keepExpenseFields(made: ReviewState, old: ReviewState | null): ReviewState {
  if (old === null) return made;
  const { title, date, categoryId, payerId, payers, serviceSplit } = old;
  return { ...made, title, date, categoryId, payerId, payers, serviceSplit };
}

export function failureSentence(failure: ScanFailure): string {
  const kind = failure.kind === 'quota' || failure.kind === 'busy' ? 'unknown' : failure.kind;
  const text = t.scan.failure[kind];
  return `${text.title}. ${text.body}`;
}

export function photosInMemory(photos: PhotoList['photos'], photo: File | null): File[] {
  if (photos.length > 0) return photos.map((p) => p.file);
  return photo === null ? [] : [photo];
}

export function defaultsFor(ctx: ScanEnv['ctx'], byHand: boolean): ReviewDefaults {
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
type Made = { state: ReviewState; reading: Reading };

function deviceResult(
  outcome: Done<StitchOutcome>,
  files: readonly File[],
  defaults: ReviewDefaults,
): Made {
  const { draft, warnings, info, merge, places, ocr } = outcome;
  const state = reviewFromScan(draft, warnings, defaults, {
    ...info,
    merge,
    ...(places === undefined ? {} : { positions: places.items }),
  });
  const found = {
    ...(merge === undefined ? {} : { merge }),
    ...(places === undefined ? {} : { places }),
  };
  const reading = { draft, warnings, info, ...found, ...(ocr === undefined ? {} : { ocr }) };
  return { state, reading: { ...reading, key: filesKey(files) } };
}

export function singleResult(
  outcome: Done<ScanOutcome> | Done<StitchOutcome>,
  file: File,
  defaults: ReviewDefaults,
): Made {
  if ('info' in outcome) return deviceResult(outcome, [file], defaults);
  const { draft, warnings } = outcome;
  return {
    state: reviewFromScan(draft, warnings, defaults),
    reading: { draft, warnings, key: filesKey([file]) },
  };
}

export function stitchResult(
  outcome: Done<StitchOutcome>,
  files: readonly File[],
  old: ReviewState | null,
  defaults: ReviewDefaults,
): Made {
  const made = deviceResult(outcome, files, defaults);
  return { ...made, state: keepExpenseFields(made.state, old) };
}

export function serverResult(
  outcome: Done<ScanOutcome>,
  files: readonly File[],
  old: ReviewState | null,
  defaults: ReviewDefaults,
  limit: { dropped: number; max: number },
): Made & { notice: string | null } {
  const { draft, warnings } = outcome;
  const serverPhotos = files.length;
  const made = { ...reviewFromScan(draft, warnings, defaults), serverPhotos };
  // Never silent: say when photos were left out or made smaller.
  const notes = [
    limit.dropped > 0 ? t.scan.stitch.limitDropped(serverPhotos, limit.max) : null,
    outcome.shrunk === true ? t.scan.stitch.shrunk : null,
  ].filter((n): n is string => n !== null);
  return {
    state: keepExpenseFields(made, old),
    reading: { draft, warnings, serverPhotos, key: filesKey(files) },
    notice: notes.length > 0 ? notes.join(' ') : null,
  };
}

export function readingsOf(readings: Readings, files: readonly File[]): Readings {
  const key = filesKey(files);
  return {
    device: readings.device?.key === key ? readings.device : null,
    server: readings.server?.key === key ? readings.server : null,
  };
}

export function currentSide(review: ReviewState | null): CompareSide {
  return review?.source === 'server' ? 'b' : 'a';
}

export function isEdited(review: ReviewState, fresh: string | null): boolean {
  return fresh !== null && linesPrint(review) !== fresh;
}

export function photosGone(review: ReviewState, list: PhotoList): boolean {
  return review.scanned && list.photos.length === 0;
}

export function appliedOf(session: CompareSession | null): CompareSession | null {
  return session?.applied === true ? session : null;
}
