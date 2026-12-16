import { ScanWarning } from '@balance/schema';
import { z } from 'zod/mini';
import { restoreServiceSplit } from '../expenses/service-split';
import { SCAN_DRAFT_STORAGE_PREFIX, SCAN_DRAFT_VERSION } from './constants';
import {
  LINE_WARNINGS,
  REVIEW_NOTES,
  type ReviewLine,
  type ReviewMerge,
  type ReviewPieces,
  type ReviewState,
  type ReviewTaxGroup,
} from './review';

/*
 * The review of a scan waits in the session storage of the tab, so a reload or a step back does
 * not lose a draft that the server gave only once. It holds plain text fields only: never the
 * image. It ends with the tab, and is removed when the expense is saved or the person discards it.
 */

const keyOf = (groupId: string): string => `${SCAN_DRAFT_STORAGE_PREFIX}${groupId}`;

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Keeps the review of a group. Storage that is full or blocked is ignored. */
export function saveReviewDraft(groupId: string, state: ReviewState): void {
  try {
    storage()?.setItem(keyOf(groupId), JSON.stringify({ v: SCAN_DRAFT_VERSION, state }));
  } catch {
    // The review still works in memory.
  }
}

export function clearReviewDraft(groupId: string): void {
  try {
    storage()?.removeItem(keyOf(groupId));
  } catch {
    // Nothing to remove.
  }
}

/** A whole number of 0 or more, or null when the stored value is not one. */
const whole = z.int().check(z.nonnegative());
const wholeOrNull = z.catch(z.nullable(whole), null);
/** The known members of a stored list, or none when it is not a list. */
const knownOf = <T extends string>(known: readonly T[]) =>
  z.pipe(
    z.catch(z.array(z.unknown()), []),
    z.transform((list) => list.filter((v): v is T => known.includes(v as T))),
  );
const textsOf = z.pipe(
  z.catch(z.array(z.unknown()), []),
  z.transform((list) => list.filter((v) => typeof v === 'string')),
);
const isTrue = z.pipe(
  z.optional(z.unknown()),
  z.transform((v) => v === true),
);
const notFalse = z.pipe(
  z.optional(z.unknown()),
  z.transform((v) => v !== false),
);

const StoredLine = z.object({
  key: z.string(),
  kind: z.enum(['item', 'discount']),
  name: z.string(),
  quantity: z.string(),
  price: z.string(),
  coupon: z.catch(z.string(), ''),
  taxCode: z.catch(z.string(), ''),
  warnings: knownOf(LINE_WARNINGS),
}) satisfies z.ZodMiniType<ReviewLine>;

const StoredTaxGroup = z.object({
  key: z.string(),
  code: z.string(),
  rate: z.string(),
  tax: z.string(),
  printedNet: z.catch(z.nullable(z.int()), null),
}) satisfies z.ZodMiniType<ReviewTaxGroup>;

const StoredPieces = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('screenshot'), strips: whole }),
  z.object({
    kind: z.literal('pdf'),
    pages: whole,
    pictured: z.pipe(
      z.array(z.unknown()),
      z.transform((list) => list.filter((p): p is number => whole.safeParse(p).success)),
    ),
    image: z.boolean(),
  }),
]) satisfies z.ZodMiniType<ReviewPieces>;

const StoredMerge = z.pipe(
  z.object({
    photos: whole.check(z.gte(1)),
    unreadable: z.array(z.object({ photo: z.number(), reason: z.string() })),
    messages: z.array(z.string()),
    pieces: z.catch(z.nullable(StoredPieces), null),
  }),
  z.transform(({ pieces, ...merge }): ReviewMerge =>
    pieces === null ? merge : { ...merge, pieces },
  ),
);

const StoredPayers = z.pipe(
  z.object({
    several: z.boolean(),
    included: z.array(z.string()),
    entry: z.optional(z.enum(['exact', 'equal'])),
    amounts: z.record(z.string(), z.string()),
  }),
  z.transform(({ several, included, entry, amounts }) => ({
    several,
    included,
    amounts: entry === 'equal' ? {} : amounts,
  })),
);

/**
 * A stored review. A field that does not read drops the whole draft (stored text is not trusted
 * either); fields added after the first version read as their default when a draft lacks them.
 */
const StoredReview = z.pipe(
  z.object({
    lines: z.array(StoredLine),
    nextKey: z.number(),
    currency: z.string(),
    tax: z.string(),
    taxIncluded: z.boolean(),
    // A draft kept before tax codes has no tax table: it reads as an empty one.
    taxGroups: z.pipe(
      z.transform((v) => (Array.isArray(v) ? v : [])),
      z.array(StoredTaxGroup),
    ),
    nextGroupKey: z.catch(z.optional(z.number()), undefined),
    printedItemCount: wholeOrNull,
    printedSavings: wholeOrNull,
    service: z.string(),
    // A draft kept before the fee choice existed reads as the default: in proportion.
    serviceSplit: z.pipe(z.optional(z.unknown()), z.transform(restoreServiceSplit)),
    tip: z.string(),
    total: z.string(),
    warnings: z.pipe(
      z.array(z.unknown()),
      z.transform((list) => list.flatMap((w) => ScanWarning.safeParse(w).data ?? [])),
    ),
    scanned: z.boolean(),
    source: z.catch(z.optional(z.enum(['device', 'server', 'hand'])), undefined),
    checkLines: textsOf,
    notes: knownOf(REVIEW_NOTES),
    suggestServer: isTrue,
    readerNotes: textsOf,
    merge: z.catch(z.nullable(StoredMerge), null),
    serverPhotos: z.catch(whole, 0),
    // The pictures are not kept with the draft: after a reload there is none to keep.
    keepPicture: notFalse,
    keepWhole: isTrue,
    keepOriginals: z.pipe(
      z.optional(z.unknown()),
      z.transform(() => false),
    ),
    title: z.string(),
    date: z.string(),
    categoryId: z.string(),
    // A draft kept before the suggestion keeps its category as if chosen by hand.
    categoryTouched: notFalse,
    payerId: z.string(),
    payers: StoredPayers,
  }),
  z.transform((s): ReviewState => ({
    ...s,
    nextGroupKey: s.nextGroupKey ?? s.taxGroups.length + 1,
    source: s.source ?? (s.scanned ? 'server' : 'hand'),
  })),
);

const StoredDraft = z.object({ v: z.literal(SCAN_DRAFT_VERSION), state: StoredReview });

/** The kept review of a group, or null when there is none or it is not of this version. */
export function loadReviewDraft(groupId: string): ReviewState | null {
  try {
    const raw = storage()?.getItem(keyOf(groupId));
    if (raw === null || raw === undefined) return null;
    return StoredDraft.safeParse(JSON.parse(raw)).data?.state ?? null;
  } catch {
    return null;
  }
}
