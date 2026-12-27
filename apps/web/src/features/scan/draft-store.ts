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
import { defaultServiceSplit, restoreServiceSplit } from '../expenses/split';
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

// Reads a kept scan review back (draft-slot.ts keeps it): every field is checked. A field added
// after the first version reads as its default when a draft lacks it.

const whole = z.int().check(z.nonnegative());
const wholeOrNull = z.catch(z.nullable(whole), null);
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
// After a reload no original photo is left to keep.
const neverOriginals = z.pipe(
  z.optional(z.unknown()),
  z.transform(() => false),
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

/** A field that does not read drops the whole draft: stored text is not trusted either. */
const StoredReview = z.pipe(
  z.object({
    lines: z.array(StoredLine),
    nextKey: z.number(),
    currency: z.string(),
    tax: z.string(),
    taxIncluded: z.boolean(),
    taxGroups: z.pipe(
      z.transform((v): unknown[] => (Array.isArray(v) ? v : [])),
      z.array(StoredTaxGroup),
    ),
    nextGroupKey: z.catch(z.optional(z.number()), undefined),
    printedItemCount: wholeOrNull,
    printedSavings: wholeOrNull,
    service: z.string(),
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
    keepPicture: notFalse,
    keepWhole: isTrue,
    keepOriginals: neverOriginals,
    title: z.string(),
    date: z.string(),
    categoryId: z.string(),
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

const texts = z.record(z.string(), z.string());

const StoredFormLine = z.object({
  id: z.string(),
  name: z.string(),
  printed: z.optional(z.string()),
  namedBy: z.optional(z.enum(['app', 'llm', 'person'])),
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
    presetId: z.nullable(z.string()),
    presetEdited: z.boolean(),
  }),
  currency: z.string(),
  printedTotal: z.nullable(z.int()),
  lineKeys: texts,
  keptCopies: z.optional(z.array(z.string())),
  keep: z.object({ keepPicture: notFalse, keepWhole: isTrue, keepOriginals: neverOriginals }),
});

const StoredDraft = z.object({
  v: z.literal(SCAN_DRAFT_VERSION),
  state: StoredReview,
  form: z.catch(z.optional(z.nullable(StoredForm)), undefined),
  step: z.catch(z.enum(['review', 'form']), 'review'),
});

function storedDraft(groupId: string) {
  const raw = storedReviewDraft(groupId);
  if (raw === null) return undefined;
  try {
    return StoredDraft.safeParse(JSON.parse(raw)).data;
  } catch {
    return undefined;
  }
}

export function loadReviewDraft(groupId: string): ReviewState | null {
  return storedDraft(groupId)?.state ?? null;
}

export function loadScanForm(groupId: string): ScanHandOff | null {
  return storedDraft(groupId)?.form ?? null;
}

export function loadScanStep(groupId: string): 'review' | 'form' | null {
  return storedDraft(groupId)?.step ?? null;
}
