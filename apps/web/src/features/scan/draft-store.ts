import { ScanWarning } from '@balance/schema';
import { restoreServiceSplit } from '../expenses/service-split';
import { SCAN_DRAFT_STORAGE_PREFIX, SCAN_DRAFT_VERSION } from './constants';
import {
  LINE_WARNINGS,
  type LineKind,
  type LineWarningCode,
  type ReviewLine,
  type ReviewMerge,
  type ReviewPieces,
  type ReviewNote,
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

/** Removes the kept review of a group. */
export function clearReviewDraft(groupId: string): void {
  try {
    storage()?.removeItem(keyOf(groupId));
  } catch {
    // Nothing to remove.
  }
}

const NOTES: readonly ReviewNote[] = [
  'low_confidence',
  'line_unparsed',
  'amount_corrected',
  'subtotal_mismatch',
  'input_truncated',
];

function sourceOf(value: unknown, scanned: unknown): ReviewSource {
  if (value === 'device' || value === 'server' || value === 'hand') return value;
  return scanned === true ? 'server' : 'hand';
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';

function lineOf(value: unknown): ReviewLine | null {
  if (!isRecord(value)) return null;
  const { key, kind, name, quantity, price, warnings } = value;
  if (!isText(key) || !isText(name) || !isText(quantity) || !isText(price)) return null;
  if (kind !== 'item' && kind !== 'discount') return null;
  const known: readonly LineWarningCode[] = LINE_WARNINGS;
  const own = Array.isArray(warnings)
    ? warnings.filter((w): w is LineWarningCode => known.includes(w as LineWarningCode))
    : [];
  return {
    key,
    kind: kind as LineKind,
    name,
    quantity,
    price,
    coupon: isText(value.coupon) ? value.coupon : '',
    taxCode: isText(value.taxCode) ? value.taxCode : '',
    warnings: own,
  };
}

function groupOf(value: unknown): ReviewTaxGroup | null {
  if (!isRecord(value)) return null;
  const { key, code, rate, tax, printedNet } = value;
  if (!isText(key) || !isText(code) || !isText(rate) || !isText(tax)) return null;
  return {
    key,
    code,
    rate,
    tax,
    printedNet:
      typeof printedNet === 'number' && Number.isSafeInteger(printedNet) ? printedNet : null,
  };
}

const wholeOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;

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
  if (pages === null || typeof image !== 'boolean' || !Array.isArray(pictured)) return null;
  const list = pictured.filter((p): p is number => wholeOrNull(p) !== null);
  return { kind: 'pdf', pages, pictured: list, image };
}

/**
 * The kept review of a group, or null. A draft that is not of this version or not the expected
 * shape is dropped: stored text is not trusted either.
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
    if (lines === null || lines.some((l) => l === null)) return null;
    // A draft kept before tax codes has no tax table: it reads as an empty one.
    const groups = Array.isArray(s.taxGroups) ? s.taxGroups.map(groupOf) : [];
    if (groups.some((g) => g === null)) return null;
    const payers = s.payers;
    if (
      !isRecord(payers) ||
      typeof payers.several !== 'boolean' ||
      (payers.entry !== undefined && payers.entry !== 'exact' && payers.entry !== 'equal') ||
      !Array.isArray(payers.included) ||
      !payers.included.every(isText) ||
      !isRecord(payers.amounts) ||
      !Object.values(payers.amounts).every(isText)
    ) {
      return null;
    }
    if (
      typeof s.nextKey !== 'number' ||
      !isText(s.currency) ||
      !isText(s.tax) ||
      typeof s.taxIncluded !== 'boolean' ||
      !isText(s.service) ||
      !isText(s.tip) ||
      !isText(s.total) ||
      !Array.isArray(s.warnings) ||
      typeof s.scanned !== 'boolean' ||
      !isText(s.title) ||
      !isText(s.date) ||
      !isText(s.categoryId) ||
      !isText(s.payerId)
    ) {
      return null;
    }
    return {
      lines: lines as ReviewLine[],
      nextKey: s.nextKey,
      currency: s.currency,
      tax: s.tax,
      taxIncluded: s.taxIncluded,
      taxGroups: groups as ReviewTaxGroup[],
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
      checkLines: Array.isArray(s.checkLines) ? s.checkLines.filter(isText) : [],
      notes: Array.isArray(s.notes)
        ? s.notes.filter((n): n is ReviewNote => NOTES.includes(n as ReviewNote))
        : [],
      suggestServer: s.suggestServer === true,
      readerNotes: Array.isArray(s.readerNotes) ? s.readerNotes.filter(isText) : [],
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
      payers: {
        several: payers.several,
        included: payers.included as string[],
        // A draft kept when "Paid equally" was a choice has no typed amounts in that mode.
        amounts: payers.entry === 'equal' ? {} : (payers.amounts as Record<string, string>),
      },
    };
  } catch {
    return null;
  }
}
