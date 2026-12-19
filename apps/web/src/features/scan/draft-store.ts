import {
  ItemTaxGroup,
  ReceiptLinePosition,
  ReceiptPicture,
  ScanWarning,
  ServiceSplit,
  SplitMethod,
  newId,
} from '@balance/schema';
import { z } from 'zod/mini';
import { defaultServiceSplit, restoreServiceSplit } from '../expenses/service-split';
import { SCAN_DRAFT_VERSION } from './constants';
import { storedReviewDraft } from './draft-slot';
import type { ScanHandOff } from './hand-off';
import {
  LINE_WARNINGS,
  REVIEW_NOTES,
  type ReviewLine,
  type ReviewMerge,
  type ReviewPieces,
  type ReviewState,
  type ReviewTaxGroup,
} from './review';

/* Reads a kept scan review back (draft-slot.ts keeps it): every field is checked. */

/** A whole number of 0 or more, or null when the stored value is not one. */
const whole = z.int().check(z.nonnegative());
const wholeOrNull = z.catch(z.nullable(whole), null);
/** The known members of a stored list, or none when it is not a list. */
const knownOf = <T extends string>(known: readonly T[]) =>
  z.pipe(
    z.catch(z.array(z.unknown()), []),
    z.transform((list) => list.filter((v): v is T => known.some((k) => k === v))),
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
      z.transform((v): unknown[] => (Array.isArray(v) ? v : [])),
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
    unreadLines: textsOf,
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

/** Typed text by member ID. */
const texts = z.record(z.string(), z.string());

const StoredFormLine = z.object({
  id: z.string(),
  name: z.string(),
  price: z.string(),
  assignees: z.array(z.string()),
  weights: z.optional(z.record(z.string(), whole)),
  quantity: z.optional(whole),
  taxCode: z.optional(z.string()),
  coupon: z.optional(whole),
  position: z.optional(ReceiptLinePosition),
  positions: z.optional(z.array(ReceiptLinePosition)),
  apart: z.optional(z.boolean()),
});
const StoredItemLine = z.extend(StoredFormLine, { parts: z.optional(z.array(StoredFormLine)) });

const StoredFee = z.object({
  id: z.string(),
  name: z.string(),
  amount: z.string(),
  split: ServiceSplit,
});

const StoredItems = z.pipe(
  z.object({
    lines: z.array(StoredItemLine),
    discount: z.string(),
    tax: z.string(),
    taxIncluded: z.boolean(),
    tip: z.string(),
    tipSplit: z.optional(ServiceSplit),
    discountSplit: z.optional(ServiceSplit),
    fees: z.optional(z.array(StoredFee)),
    // A form kept before named fees has one service charge: it reads as one unnamed fee.
    service: z.optional(z.string()),
    serviceSplit: z.optional(ServiceSplit),
    taxGroups: z.optional(z.array(ItemTaxGroup)),
    receiptPictures: z.optional(z.array(ReceiptPicture)),
  }),
  z.transform(({ service, serviceSplit, ...items }) => ({
    ...items,
    fees:
      items.fees ??
      (service === undefined || service.trim() === ''
        ? []
        : [
            {
              id: newId(),
              name: '',
              amount: service,
              split: serviceSplit ?? defaultServiceSplit(),
            },
          ]),
  })),
);

const StoredSplit = z.object({
  method: SplitMethod,
  included: z.array(z.string()),
  exact: texts,
  percent: texts,
  weight: texts,
  items: StoredItems,
  fromPercent: z.optional(texts),
});

/** The expense form's draft of the reading, as the person edited it (Scan into Items). */
const StoredForm = z.object({
  draft: z.object({
    amount: z.string(),
    refund: z.boolean(),
    title: z.string(),
    payerId: z.string(),
    payers: StoredPayers,
    date: z.string(),
    categoryId: z.string(),
    categoryTouched: z.boolean(),
    split: StoredSplit,
    splitTouched: z.boolean(),
    presetId: z.nullable(z.string()),
    presetEdited: z.boolean(),
  }),
  currency: z.string(),
  printedTotal: z.nullable(z.int()),
  lineKeys: texts,
  keptCopies: z.optional(z.array(z.string())),
  // As in the review: after a reload no original photo is left to keep.
  keep: z.object({
    keepPicture: notFalse,
    keepWhole: isTrue,
    keepOriginals: z.pipe(
      z.optional(z.unknown()),
      z.transform(() => false),
    ),
  }),
});

const StoredDraft = z.object({
  v: z.literal(SCAN_DRAFT_VERSION),
  state: StoredReview,
  // A draft kept before Scan into Items has no form: the session makes it from the review.
  form: z.catch(z.optional(z.nullable(StoredForm)), undefined),
  // Which step the scan was on: the review, or the expense form ("Use these items").
  step: z.catch(z.enum(['review', 'form']), 'review'),
});

/** The kept draft of a group's scan, or undefined when there is none or it does not read. */
function storedDraft(groupId: string) {
  const raw = storedReviewDraft(groupId);
  if (raw === null) return undefined;
  try {
    return StoredDraft.safeParse(JSON.parse(raw)).data;
  } catch {
    return undefined;
  }
}

/** The kept review of a group, or null when there is none or it is not of this version. */
export function loadReviewDraft(groupId: string): ReviewState | null {
  return storedDraft(groupId)?.state ?? null;
}

/** The kept form draft of a group's scan, or null when there is none or it does not read. */
export function loadScanForm(groupId: string): ScanHandOff | null {
  return storedDraft(groupId)?.form ?? null;
}

/** The step a group's kept scan was on, or null when none is kept. */
export function loadScanStep(groupId: string): 'review' | 'form' | null {
  return storedDraft(groupId)?.step ?? null;
}
