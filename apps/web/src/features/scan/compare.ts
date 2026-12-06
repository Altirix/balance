import {
  choiceOf,
  chosenItem,
  compareScanDrafts,
  defaultChoices,
  mergeScanDrafts,
  type CompareResult,
  type CompareRow,
  type CompareSide,
  type CompareTotalsField,
  type MergeChoices,
  type ItemPosition,
  type RowChoice,
} from '@balance/core';
import type { ScanDraft, ScanDraftItem, ScanWarning } from '@balance/schema';
import { amountToInputText } from '../expenses/format';
import type { DeviceReviewInfo } from './ocr/run';
import type { ScanPlaces } from './places';
import {
  reviewFromScan,
  type ReviewDefaults,
  type ReviewLine,
  type ReviewMerge,
  type ReviewState,
} from './review';

/*
 * The compare of the two readings of one receipt (the reader on the device is side `a`, the
 * reader on the server is side `b`). The state here lives in memory with the review draft: it
 * holds drafts and choices, never a photo, and it is not stored with the expense. The core
 * functions do the alignment, the checks and the merge; this file only maps them onto the review.
 */

/** Id of the totals block and the tax table in the list of marks. */
export const TOTALS_ID = 'totals';

/** One reading of the receipt, kept in memory while the review is open. */
export interface Reading {
  draft: ScanDraft;
  warnings: ScanWarning[];
  info?: DeviceReviewInfo;
  merge?: ReviewMerge | null;
  serverPhotos?: number;
  /** Where the device reading found each item (13.5). Absent for a server reading. */
  places?: ScanPlaces;
  /** Which photos this reading is of, so a reading of other photos is never compared. */
  key: string;
}

/** The two readings of the photos in memory. */
export interface Readings {
  device: Reading | null;
  server: Reading | null;
}

export const noReadings: Readings = { device: null, server: null };

/** Identity of a list of photos: a change of the photos gives another key. */
export function filesKey(files: readonly Blob[]): string {
  return files
    .map((f) =>
      f instanceof File ? `${f.name}:${f.size}:${f.lastModified}:${f.type}` : String(f.size),
    )
    .join('|');
}

/** Records a reading. A reading of other photos makes the other one stale, so it is dropped. */
export function withReading(
  readings: Readings,
  path: 'device' | 'server',
  reading: Reading,
): Readings {
  const other = path === 'device' ? 'server' : 'device';
  const kept = readings[other]?.key === reading.key ? readings[other] : null;
  return { [path]: reading, [other]: kept } as unknown as Readings;
}

/** The compare in progress. */
export interface CompareSession {
  device: Reading;
  server: Reading;
  result: CompareResult;
  choices: MergeChoices;
  /** Marks the member settled with "Looks right", or by editing the line by hand. */
  settled: readonly string[];
  /** True once the choices are in the review. Only then do the lines carry marks. */
  applied: boolean;
}

/** Starts a compare. Null when the two readings are in different currencies. */
export function startSession(readings: Readings, current: CompareSide): CompareSession | null {
  const { device, server } = readings;
  if (device === null || server === null) return null;
  if (device.draft.currency !== server.draft.currency) return null;
  const result = compareScanDrafts(device.draft, server.draft);
  return {
    device,
    server,
    result,
    choices: defaultChoices(result, current),
    settled: [],
    applied: false,
  };
}

/** True when the member has dealt with this mark. */
export function isResolved(session: CompareSession, id: string): boolean {
  return id in session.choices.rows || session.settled.includes(id);
}

/** Marks not dealt with yet, in receipt order, the totals last. */
export function unresolvedIds(session: CompareSession): string[] {
  const ids = session.result.rows
    .filter((r) => r.kind !== 'equal' && !isResolved(session, r.id))
    .map((r) => r.id);
  if (session.result.totals.differs && !session.settled.includes(TOTALS_ID)) ids.push(TOTALS_ID);
  return ids;
}

/** Lines that still differ between the readers and are not dealt with. */
export function unresolvedLines(session: CompareSession): number {
  return unresolvedIds(session).filter((id) => id !== TOTALS_ID).length;
}

/** The merged draft of the choices, or null when no valid draft comes out (no line left). */
export function mergedDraft(session: CompareSession, choices = session.choices): ScanDraft | null {
  try {
    return mergeScanDrafts(session.device.draft, session.server.draft, choices, session.result);
  } catch {
    return null;
  }
}

/** Choices that take every differing row and the totals from one side, all as decisions. */
export function chooseAll(result: CompareResult, side: CompareSide): MergeChoices {
  const rows: Record<string, RowChoice> = {};
  for (const r of result.rows) if (r.kind !== 'equal') rows[r.id] = side;
  return { rows, totals: side, fallback: side };
}

/**
 * Where the device reading saw the line of a row: lines read only by the server have no position
 * of their own, so a row takes the position of its device item through the alignment. Null when
 * the row has no device item or it has no position.
 */
export function rowPosition(session: CompareSession, row: CompareRow): ItemPosition | null {
  if (row.aIndex === null || row.aIndex === undefined) return null;
  return session.device.places?.items[row.aIndex] ?? null;
}

/**
 * Gives the lines of the review their compare rows as soon as the second reading is in memory
 * (not only when the member uses a result), so the marks show on the review after the compare
 * view is closed either way. A line of the scan finds its row by its scan index on the side that
 * made the review; the discount line of the scan belongs to the totals. A line read only by the
 * server takes the position of its device item. Lines added by hand stay as they are.
 */
export function attachRows(state: ReviewState, session: CompareSession): ReviewState {
  const side: CompareSide = state.source === 'server' ? 'b' : 'a';
  const lines = state.lines.map((line): ReviewLine => {
    if (line.rowId !== undefined || line.scanIndex === undefined) return line;
    if (line.kind === 'discount')
      return line.scanIndex === -1 ? { ...line, rowId: TOTALS_ID } : line;
    const row = session.result.rows.find(
      (r) => (side === 'a' ? r.aIndex : r.bIndex) === line.scanIndex,
    );
    if (row === undefined) return line;
    const position = line.position ?? rowPosition(session, row);
    return { ...line, rowId: row.id, ...(position === null ? {} : { position }) };
  });
  return { ...state, lines };
}

/**
 * True when the line of a row was changed by hand: it differs from the reading the row shows now.
 * Taking a reader's side would then overwrite the change, so the review asks first.
 */
export function lineEdited(session: CompareSession, state: ReviewState, rowId: string): boolean {
  const line = state.lines.find((l) => l.rowId === rowId);
  const row = session.result.rows.find((r) => r.id === rowId);
  if (line === undefined || row === undefined) return false;
  const item = chosenItem(row, choiceOf(session.choices, rowId));
  return item !== null && !sameFields(fieldsOf(item, state.currency), line);
}

/** The text fields of a review line for a scan item. */
function fieldsOf(item: ScanDraftItem, currency: string) {
  return {
    name: item.name,
    quantity: item.quantity > 1 ? String(item.quantity) : '',
    price: item.line_minor === 0 ? '' : amountToInputText(item.line_minor, currency),
    coupon:
      item.coupon_minor === undefined || item.coupon_minor === 0
        ? ''
        : amountToInputText(item.coupon_minor, currency),
    taxCode: item.tax_code ?? '',
  };
}

const sideDraft = (session: CompareSession, side: CompareSide): Reading =>
  side === 'a' ? session.device : session.server;

/**
 * The review of the choices, for "Use this result". The description, date, category, payer, and
 * the photo facts of `base` stay; the lines, the tax table, and the totals are replaced. Every
 * item line carries the id of its row, so the review can show a mark on it.
 */
export function reviewFromSession(
  session: CompareSession,
  base: ReviewState,
  choices: MergeChoices = session.choices,
): ReviewState {
  const merged = mergeScanDrafts(
    session.device.draft,
    session.server.draft,
    choices,
    session.result,
  );
  const origins: { row: CompareRow; side: CompareSide; index: number }[] = [];
  for (const row of session.result.rows) {
    const choice = choiceOf(choices, row.id);
    if (chosenItem(row, choice) === null) continue;
    const side: CompareSide = choice === 'a' ? 'a' : 'b';
    origins.push({ row, side, index: (side === 'a' ? row.aIndex : row.bIndex) ?? 0 });
  }
  const warnings: ScanWarning[] = origins.flatMap((o, k) =>
    sideDraft(session, o.side)
      .warnings.filter((w) => w.index === o.index)
      .map((w) => ({ ...w, index: k })),
  );
  warnings.push(
    ...sideDraft(session, choices.totals).warnings.filter((w) => w.index === undefined),
  );
  const defaults: ReviewDefaults = {
    date: base.date,
    payerId: base.payerId,
    currency: base.currency,
  };
  const fresh = reviewFromScan(merged, warnings, defaults);
  let n = 0;
  const lines = fresh.lines.map((line): ReviewLine => {
    if (line.kind === 'discount') return { ...line, rowId: TOTALS_ID };
    const origin = origins[n];
    n += 1;
    if (origin === undefined) return line;
    const position = rowPosition(session, origin.row);
    return { ...line, rowId: origin.row.id, ...(position === null ? {} : { position }) };
  });
  return {
    ...base,
    lines,
    nextKey: fresh.nextKey,
    currency: fresh.currency,
    tax: fresh.tax,
    taxIncluded: fresh.taxIncluded,
    taxGroups: fresh.taxGroups,
    nextGroupKey: fresh.nextGroupKey,
    printedItemCount: fresh.printedItemCount,
    printedSavings: fresh.printedSavings,
    service: fresh.service,
    tip: fresh.tip,
    total: fresh.total,
    warnings: fresh.warnings,
    scanned: true,
  };
}

/** Puts the reading chosen for one row into the review: changes, adds, or removes its line. */
export function applyRow(state: ReviewState, session: CompareSession, rowId: string): ReviewState {
  const row = session.result.rows.find((r) => r.id === rowId);
  if (row === undefined) return state;
  const item = chosenItem(row, choiceOf(session.choices, rowId));
  const at = state.lines.findIndex((l) => l.rowId === rowId);
  if (item === null) {
    return at < 0 ? state : { ...state, lines: state.lines.filter((_, i) => i !== at) };
  }
  const fields = fieldsOf(item, state.currency);
  const position = rowPosition(session, row);
  if (at >= 0) {
    // The line keeps its position; a line with none takes the row's.
    const lines = state.lines.map((l, i) =>
      i === at
        ? {
            ...l,
            ...fields,
            warnings: [],
            ...(l.position === undefined && position !== null ? { position } : {}),
          }
        : l,
    );
    return { ...state, lines };
  }
  // A line that came back goes after the nearest line above it that is on the screen.
  let insertAt = 0;
  for (const r of session.result.rows) {
    if (r.id === rowId) break;
    const found = state.lines.findIndex((l) => l.rowId === r.id);
    if (found >= 0) insertAt = found + 1;
  }
  const line: ReviewLine = {
    key: `l${state.nextKey}`,
    kind: 'item',
    ...fields,
    warnings: [],
    rowId,
    ...(position === null ? {} : { position }),
  };
  const lines = [...state.lines];
  lines.splice(insertAt, 0, line);
  return { ...state, lines, nextKey: state.nextKey + 1 };
}

/** Puts the totals block and the tax table of the chosen side into the review. */
export function applyTotals(state: ReviewState, session: CompareSession): ReviewState {
  const reading = sideDraft(session, session.choices.totals);
  const defaults: ReviewDefaults = {
    date: state.date,
    payerId: state.payerId,
    currency: state.currency,
  };
  const fresh = reviewFromScan(reading.draft, reading.warnings, defaults);
  const discount = fresh.lines.find((l) => l.kind === 'discount');
  const lines = state.lines.filter((l) => l.rowId !== TOTALS_ID);
  let nextKey = state.nextKey;
  if (discount !== undefined) {
    lines.push({ ...discount, key: `l${nextKey}`, rowId: TOTALS_ID });
    nextKey += 1;
  }
  return {
    ...state,
    lines,
    nextKey,
    currency: fresh.currency,
    tax: fresh.tax,
    taxIncluded: fresh.taxIncluded,
    taxGroups: fresh.taxGroups,
    nextGroupKey: fresh.nextGroupKey,
    printedItemCount: fresh.printedItemCount,
    printedSavings: fresh.printedSavings,
    service: fresh.service,
    tip: fresh.tip,
    total: fresh.total,
    warnings: fresh.warnings.filter((w) => w.index === undefined),
  };
}

/** Sets the choice of one row. */
export function chooseRow(
  session: CompareSession,
  rowId: string,
  choice: RowChoice,
): CompareSession {
  return {
    ...session,
    choices: { ...session.choices, rows: { ...session.choices.rows, [rowId]: choice } },
  };
}

/** Settles a mark with "Looks right": what the review shows now stays. */
export function settle(session: CompareSession, id: string): CompareSession {
  return session.settled.includes(id) ? session : { ...session, settled: [...session.settled, id] };
}

/** Sets the side of the totals block and the tax table. */
export function chooseTotals(session: CompareSession, side: CompareSide): CompareSession {
  return settle({ ...session, choices: { ...session.choices, totals: side } }, TOTALS_ID);
}

function totalsPrint(state: ReviewState): string {
  const { tax, taxIncluded, service, tip, total, taxGroups } = state;
  const groups = taxGroups.map((g) => [g.code, g.rate, g.tax]);
  return JSON.stringify({ tax, taxIncluded, service, tip, total, groups });
}

function sameFields(a: ReturnType<typeof fieldsOf>, line: ReviewLine): boolean {
  return (
    a.name === line.name &&
    a.quantity === line.quantity &&
    a.price === line.price &&
    a.coupon === line.coupon &&
    a.taxCode === line.taxCode
  );
}

/**
 * What a hand edit of the review does to the marks. A line the member changed or removed is
 * settled (the member decided); a change of the totals or the tax table settles the totals mark.
 */
export function syncAfterEdit(
  session: CompareSession,
  before: ReviewState,
  after: ReviewState,
): CompareSession {
  let next = session;
  for (const line of before.lines) {
    if (line.rowId === undefined || line.rowId === TOTALS_ID) continue;
    if (!after.lines.some((l) => l.key === line.key) && !isResolved(next, line.rowId)) {
      next = chooseRow(next, line.rowId, 'drop');
    }
  }
  for (const line of after.lines) {
    if (line.rowId === undefined || line.rowId === TOTALS_ID || isResolved(next, line.rowId)) {
      continue;
    }
    const row = next.result.rows.find((r) => r.id === line.rowId);
    const item = row === undefined ? null : chosenItem(row, choiceOf(next.choices, row.id));
    if (item !== null && !sameFields(fieldsOf(item, after.currency), line)) {
      next = settle(next, line.rowId);
    }
  }
  if (totalsPrint(before) !== totalsPrint(after)) next = settle(next, TOTALS_ID);
  return next;
}

/** A mark of the review: one differing row and where the member stands on it. */
export interface MarkInfo {
  row: CompareRow;
  resolved: boolean;
  /** True when the member chose a side or dropped the line (not just a default or a hand edit). */
  explicit: boolean;
  /** True when the review has a line for the row. */
  present: boolean;
  choice: RowChoice;
}

/** What the review needs to draw the marks. */
export interface ReviewMarks {
  /** By row id: the differing rows. */
  marks: ReadonlyMap<string, MarkInfo>;
  /** Marks of rows that have no line on the screen, by the key of the line above ('' for none). */
  ghosts: Readonly<Record<string, readonly MarkInfo[]>>;
  /** Ids to visit, in order: lines, then the totals. */
  unresolved: readonly string[];
  unresolvedLines: number;
  totals: {
    differs: boolean;
    resolved: boolean;
    fields: readonly CompareTotalsField[];
    side: CompareSide;
  };
  device: ScanDraft;
  server: ScanDraft;
}

/** The marks for the review as it is now. */
export function reviewMarks(session: CompareSession, state: ReviewState): ReviewMarks {
  const marks = new Map<string, MarkInfo>();
  const ghosts: Record<string, MarkInfo[]> = {};
  let anchor = '';
  for (const row of session.result.rows) {
    const line = state.lines.find((l) => l.rowId === row.id);
    if (line !== undefined) anchor = line.key;
    if (row.kind === 'equal') continue;
    const info: MarkInfo = {
      row,
      resolved: isResolved(session, row.id),
      explicit: row.id in session.choices.rows,
      present: line !== undefined,
      choice: choiceOf(session.choices, row.id),
    };
    marks.set(row.id, info);
    if (line === undefined) (ghosts[anchor] ??= []).push(info);
  }
  const unresolved = unresolvedIds(session);
  return {
    marks,
    ghosts,
    unresolved,
    unresolvedLines: unresolved.filter((id) => id !== TOTALS_ID).length,
    totals: {
      differs: session.result.totals.differs,
      resolved: session.settled.includes(TOTALS_ID),
      fields: session.result.totals.fields,
      side: session.choices.totals,
    },
    device: session.device.draft,
    server: session.server.draft,
  };
}
