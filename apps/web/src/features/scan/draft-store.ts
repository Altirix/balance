import { ScanWarning } from '@balance/schema';
import { restoreServiceSplit } from '../expenses/service-split';
import { SCAN_DRAFT_STORAGE_PREFIX, SCAN_DRAFT_VERSION } from './constants';
import {
  LINE_WARNINGS,
  REVIEW_NOTES,
  type ReviewLine,
  type ReviewMerge,
  type ReviewPieces,
  type ReviewSource,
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

type Fields = Record<string, unknown>;

const isRecord = (v: unknown): v is Fields =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isFlag = (v: unknown): v is boolean => typeof v === 'boolean';
const wholeOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;

/** True when every named field passes `is`. */
function hasAll<K extends string, T>(
  value: Fields,
  keys: readonly K[],
  is: (v: unknown) => v is T,
): value is Fields & Record<K, T> {
  return keys.every((k) => is(value[k]));
}

/** The members of a stored list that are one of `known`, or none when it is not a list. */
function knownOf<T extends string>(value: unknown, known: readonly T[]): T[] {
  return Array.isArray(value) ? value.filter((v): v is T => known.includes(v as T)) : [];
}

const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText) : []);

function lineOf(value: unknown): ReviewLine | null {
  if (!isRecord(value) || !hasAll(value, ['key', 'name', 'quantity', 'price'], isText)) return null;
  const { kind } = value;
  if (kind !== 'item' && kind !== 'discount') return null;
  return {
    key: value.key,
    kind,
    name: value.name,
    quantity: value.quantity,
    price: value.price,
    coupon: isText(value.coupon) ? value.coupon : '',
    taxCode: isText(value.taxCode) ? value.taxCode : '',
    warnings: knownOf(value.warnings, LINE_WARNINGS),
  };
}

function groupOf(value: unknown): ReviewTaxGroup | null {
  if (!isRecord(value) || !hasAll(value, ['key', 'code', 'rate', 'tax'], isText)) return null;
  const { printedNet } = value;
  return {
    key: value.key,
    code: value.code,
    rate: value.rate,
    tax: value.tax,
    printedNet:
      typeof printedNet === 'number' && Number.isSafeInteger(printedNet) ? printedNet : null,
  };
}

function mergeOf(value: unknown): ReviewMerge | null {
  if (!isRecord(value)) return null;
  const { photos, unreadable, messages } = value;
  if (typeof photos !== 'number' || !Number.isSafeInteger(photos) || photos < 1) return null;
  if (!Array.isArray(messages) || !messages.every(isText)) return null;
  if (!Array.isArray(unreadable)) return null;
  const bad: ReviewMerge['unreadable'] = [];
  for (const u of unreadable) {
    if (!isRecord(u) || typeof u.photo !== 'number' || !isText(u.reason)) return null;
    bad.push({ photo: u.photo, reason: u.reason });
  }
  const pieces = piecesOf(value.pieces);
  return {
    photos,
    unreadable: bad,
    messages: [...messages],
    ...(pieces === null ? {} : { pieces }),
  };
}

function piecesOf(value: unknown): ReviewPieces | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'screenshot') {
    const strips = wholeOrNull(value.strips);
    return strips === null ? null : { kind: 'screenshot', strips };
  }
  if (value.kind !== 'pdf') return null;
  const pages = wholeOrNull(value.pages);
  const { pictured, image } = value;
  if (pages === null || !isFlag(image) || !Array.isArray(pictured)) return null;
  const list = pictured.filter((p): p is number => wholeOrNull(p) !== null);
  return { kind: 'pdf', pages, pictured: list, image };
}

function payersOf(value: unknown): ReviewState['payers'] | null {
  if (
    !isRecord(value) ||
    !isFlag(value.several) ||
    (value.entry !== undefined && value.entry !== 'exact' && value.entry !== 'equal') ||
    !Array.isArray(value.included) ||
    !value.included.every(isText) ||
    !isRecord(value.amounts) ||
    !Object.values(value.amounts).every(isText)
  ) {
    return null;
  }
  return {
    several: value.several,
    included: value.included,
    // A draft kept when "Paid equally" was a choice has no typed amounts in that mode.
    amounts: value.entry === 'equal' ? {} : (value.amounts as Record<string, string>),
  };
}

function sourceOf(value: unknown, scanned: boolean): ReviewSource {
  if (value === 'device' || value === 'server' || value === 'hand') return value;
  return scanned ? 'server' : 'hand';
}

const TEXT_FIELDS = [
  'currency',
  'tax',
  'service',
  'tip',
  'total',
  'title',
  'date',
  'categoryId',
  'payerId',
] as const;

/**
 * The kept review of a group, or null. A draft that is not of this version or not the expected
 * shape is dropped: stored text is not trusted either. Fields added after the first version read
 * as their default when a draft lacks them.
 */
export function loadReviewDraft(groupId: string): ReviewState | null {
  try {
    const raw = storage()?.getItem(keyOf(groupId));
    if (raw === null || raw === undefined) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.v !== SCAN_DRAFT_VERSION || !isRecord(parsed.state)) {
      return null;
    }
    const s = parsed.state;
    const lines = Array.isArray(s.lines) ? s.lines.map(lineOf) : null;
    // A draft kept before tax codes has no tax table: it reads as an empty one.
    const groups = Array.isArray(s.taxGroups) ? s.taxGroups.map(groupOf) : [];
    const payers = payersOf(s.payers);
    if (
      lines === null ||
      !lines.every((l) => l !== null) ||
      !groups.every((g) => g !== null) ||
      payers === null ||
      !hasAll(s, TEXT_FIELDS, isText) ||
      !hasAll(s, ['taxIncluded', 'scanned'], isFlag) ||
      typeof s.nextKey !== 'number' ||
      !Array.isArray(s.warnings)
    ) {
      return null;
    }
    return {
      lines,
      nextKey: s.nextKey,
      currency: s.currency,
      tax: s.tax,
      taxIncluded: s.taxIncluded,
      taxGroups: groups,
      nextGroupKey: typeof s.nextGroupKey === 'number' ? s.nextGroupKey : groups.length + 1,
      printedItemCount: wholeOrNull(s.printedItemCount),
      printedSavings: wholeOrNull(s.printedSavings),
      service: s.service,
      // A draft kept before the fee choice existed reads as the default: in proportion.
      serviceSplit: restoreServiceSplit(s.serviceSplit),
      tip: s.tip,
      total: s.total,
      warnings: s.warnings.flatMap((w) => {
        const read = ScanWarning.safeParse(w);
        return read.success ? [read.data] : [];
      }),
      scanned: s.scanned,
      source: sourceOf(s.source, s.scanned),
      checkLines: textsOf(s.checkLines),
      notes: knownOf(s.notes, REVIEW_NOTES),
      suggestServer: s.suggestServer === true,
      readerNotes: textsOf(s.readerNotes),
      merge: mergeOf(s.merge),
      serverPhotos: wholeOrNull(s.serverPhotos) ?? 0,
      // The pictures are not kept with the draft: after a reload there is none to keep.
      keepPicture: s.keepPicture !== false,
      keepWhole: s.keepWhole === true,
      keepOriginals: false,
      title: s.title,
      date: s.date,
      categoryId: s.categoryId,
      // A draft kept before the suggestion (D41) keeps its category as if chosen by hand.
      categoryTouched: s.categoryTouched !== false,
      payerId: s.payerId,
      payers,
    };
  } catch {
    return null;
  }
}
