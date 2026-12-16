import { ScanWarning } from '@balance/schema';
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

type Fields = Record<string, unknown>;

const isRecord = (v: unknown): v is Fields =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const text = (v: unknown): string | undefined => (isText(v) ? v : undefined);
const flag = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const wholeOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
const textsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isText) : []);

/** The members of a stored list that are one of `known`, or none when it is not a list. */
function knownOf<T extends string>(value: unknown, known: readonly T[]): T[] {
  return Array.isArray(value) ? value.filter((v): v is T => known.includes(v as T)) : [];
}

/** Every item of a stored list read by `read`, or undefined when one does not read. */
function allOf<T>(value: unknown, read: (item: unknown) => T | null): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.map(read);
  return out.every((item) => item !== null) ? (out as T[]) : undefined;
}

/** A record whose named fields are all text, or null. */
function texts<K extends string>(value: unknown, keys: readonly K[]): Record<K, string> | null {
  if (!isRecord(value) || !keys.every((k) => isText(value[k]))) return null;
  return value as Record<K, string>;
}

function lineOf(value: unknown): ReviewLine | null {
  const fields = texts(value, ['key', 'name', 'quantity', 'price']);
  const kind = isRecord(value) ? value.kind : undefined;
  if (fields === null || !isRecord(value) || (kind !== 'item' && kind !== 'discount')) return null;
  const { key, name, quantity, price } = fields;
  const coupon = text(value.coupon) ?? '';
  const taxCode = text(value.taxCode) ?? '';
  const warnings = knownOf(value.warnings, LINE_WARNINGS);
  return { key, kind, name, quantity, price, coupon, taxCode, warnings };
}

function groupOf(value: unknown): ReviewTaxGroup | null {
  const fields = texts(value, ['key', 'code', 'rate', 'tax']);
  if (fields === null || !isRecord(value)) return null;
  const net = value.printedNet;
  const printedNet = typeof net === 'number' && Number.isSafeInteger(net) ? net : null;
  return { key: fields.key, code: fields.code, rate: fields.rate, tax: fields.tax, printedNet };
}

function piecesOf(value: unknown): ReviewPieces | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'screenshot') {
    const strips = wholeOrNull(value.strips);
    return strips === null ? null : { kind: 'screenshot', strips };
  }
  const pages = wholeOrNull(value.pages);
  const image = flag(value.image);
  if (value.kind !== 'pdf' || pages === null || image === undefined) return null;
  if (!Array.isArray(value.pictured)) return null;
  const pictured = value.pictured.filter((p): p is number => wholeOrNull(p) !== null);
  return { kind: 'pdf', pages, pictured, image };
}

function mergeOf(value: unknown): ReviewMerge | null {
  if (!isRecord(value)) return null;
  const photos = wholeOrNull(value.photos);
  const messages = allOf(value.messages, (m) => text(m) ?? null);
  const unreadable = allOf(value.unreadable, (u) =>
    isRecord(u) && typeof u.photo === 'number' && isText(u.reason)
      ? { photo: u.photo, reason: u.reason }
      : null,
  );
  if (photos === null || photos < 1 || messages === undefined || unreadable === undefined) {
    return null;
  }
  const pieces = piecesOf(value.pieces);
  return { photos, unreadable, messages, ...(pieces === null ? {} : { pieces }) };
}

function payersOf(value: unknown): ReviewState['payers'] | undefined {
  if (!isRecord(value) || typeof value.several !== 'boolean') return undefined;
  const { entry, amounts } = value;
  const included = allOf(value.included, (id) => text(id) ?? null);
  if (entry !== undefined && entry !== 'exact' && entry !== 'equal') return undefined;
  if (included === undefined || !isRecord(amounts) || !Object.values(amounts).every(isText)) {
    return undefined;
  }
  // A draft kept when "Paid equally" was a choice has no typed amounts in that mode.
  const typed = entry === 'equal' ? {} : (amounts as Record<string, string>);
  return { several: value.several, included, amounts: typed };
}

/**
 * How each field of a stored review is read back: its value, or undefined when the draft is not
 * the expected shape (the whole draft is then dropped: stored text is not trusted either).
 * Fields added after the first version read as their default when a draft lacks them.
 */
const RESTORE: {
  [K in keyof ReviewState]-?: (value: unknown, stored: Fields) => ReviewState[K] | undefined;
} = {
  lines: (v) => allOf(v, lineOf),
  nextKey: (v) => (typeof v === 'number' ? v : undefined),
  currency: text,
  tax: text,
  taxIncluded: flag,
  // A draft kept before tax codes has no tax table: it reads as an empty one.
  taxGroups: (v) => (Array.isArray(v) ? allOf(v, groupOf) : []),
  nextGroupKey: (v, s) =>
    typeof v === 'number' ? v : (Array.isArray(s.taxGroups) ? s.taxGroups.length : 0) + 1,
  printedItemCount: wholeOrNull,
  printedSavings: wholeOrNull,
  service: text,
  // A draft kept before the fee choice existed reads as the default: in proportion.
  serviceSplit: restoreServiceSplit,
  tip: text,
  total: text,
  warnings: (v) =>
    Array.isArray(v)
      ? v.flatMap((w) => {
          const read = ScanWarning.safeParse(w);
          return read.success ? [read.data] : [];
        })
      : undefined,
  scanned: flag,
  source: (v, s) =>
    v === 'device' || v === 'server' || v === 'hand' ? v : s.scanned === true ? 'server' : 'hand',
  checkLines: textsOf,
  notes: (v) => knownOf(v, REVIEW_NOTES),
  suggestServer: (v) => v === true,
  readerNotes: textsOf,
  merge: mergeOf,
  serverPhotos: (v) => wholeOrNull(v) ?? 0,
  // The pictures are not kept with the draft: after a reload there is none to keep.
  keepPicture: (v) => v !== false,
  keepWhole: (v) => v === true,
  keepOriginals: () => false,
  title: text,
  date: text,
  categoryId: text,
  // A draft kept before the suggestion keeps its category as if chosen by hand.
  categoryTouched: (v) => v !== false,
  payerId: text,
  payers: payersOf,
};

/** The kept review of a group, or null when there is none or it is not of this version. */
export function loadReviewDraft(groupId: string): ReviewState | null {
  try {
    const raw = storage()?.getItem(keyOf(groupId));
    if (raw === null || raw === undefined) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.v !== SCAN_DRAFT_VERSION || !isRecord(parsed.state)) {
      return null;
    }
    const stored = parsed.state;
    const state: Fields = {};
    for (const [key, restore] of Object.entries(RESTORE)) {
      const value: unknown = restore(stored[key], stored);
      if (value === undefined) return null;
      state[key] = value;
    }
    return state as unknown as ReviewState;
  } catch {
    return null;
  }
}
