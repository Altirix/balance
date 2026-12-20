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
} from '@balance/receipt-reader';
import type { ScanDraft, ScanWarning } from '@balance/schema';
import type { DeviceReviewInfo, ScanOcr, ScanPlaces } from './stitch/draft';
import {
  reviewFromScan,
  scanLineFields,
  type ReviewLine,
  type ReviewMerge,
  type ReviewState,
} from './review';

// The compare of the two readings of one receipt: the device reader is side `a`, the server
// reader side `b`. In memory only. The reader package aligns, checks and merges; this file maps
// that onto the review.

export const TOTALS_ID = 'totals';

const LINE_FIELDS = ['name', 'quantity', 'price', 'coupon', 'taxCode'] as const;

export interface Reading {
  draft: ScanDraft;
  warnings: ScanWarning[];
  info?: DeviceReviewInfo;
  merge?: ReviewMerge | null;
  serverPhotos?: number;
  /** A server reading has them only when it named the OCR lines of the device reading. */
  places?: ScanPlaces;
  ocr?: ScanOcr;
  /** Which photos this reading is of, so a reading of other photos is never compared. */
  key: string;
}

export interface Readings {
  device: Reading | null;
  server: Reading | null;
}

export const noReadings: Readings = { device: null, server: null };

export function filesKey(files: readonly Blob[]): string {
  return files
    .map((f) =>
      f instanceof File ? `${f.name}:${f.size}:${f.lastModified}:${f.type}` : String(f.size),
    )
    .join('|');
}

export function withReading(
  readings: Readings,
  path: 'device' | 'server',
  reading: Reading,
): Readings {
  const other = path === 'device' ? readings.server : readings.device;
  const kept = other?.key === reading.key ? other : null;
  return path === 'device' ? { device: reading, server: kept } : { device: kept, server: reading };
}

export interface CompareSession {
  device: Reading;
  server: Reading;
  result: CompareResult;
  choices: MergeChoices;
  settled: readonly string[];
  applied: boolean;
}

/** Null when the two readings are in different currencies. */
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

function isResolved(session: CompareSession, id: string): boolean {
  return id in session.choices.rows || session.settled.includes(id);
}

export function unresolvedIds(session: CompareSession): string[] {
  const ids = session.result.rows
    .filter((r) => r.kind !== 'equal' && !isResolved(session, r.id))
    .map((r) => r.id);
  if (session.result.totals.differs && !session.settled.includes(TOTALS_ID)) ids.push(TOTALS_ID);
  return ids;
}

export function mergedDraft(session: CompareSession, choices = session.choices): ScanDraft | null {
  try {
    return mergeScanDrafts(session.device.draft, session.server.draft, choices, session.result);
  } catch {
    return null;
  }
}

export function chooseAll(result: CompareResult, side: CompareSide): MergeChoices {
  const rows: Record<string, RowChoice> = {};
  for (const r of result.rows) if (r.kind !== 'equal') rows[r.id] = side;
  return { rows, totals: side, fallback: side };
}

/** Where the device reading saw the line of a row (server-only lines have no position). */
function rowPosition(session: CompareSession, row: CompareRow): ItemPosition | null {
  if (row.aIndex === null || row.aIndex === undefined) return null;
  return session.device.places?.items[row.aIndex] ?? null;
}

/**
 * Gives the scanned lines their compare rows (by scan index on the side that made the review) as
 * soon as the second reading is in memory, so the marks show after the compare closes either way.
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

/** True when the line of a row differs from the reading the row shows now (a hand edit). */
export function lineEdited(session: CompareSession, state: ReviewState, rowId: string): boolean {
  const line = state.lines.find((l) => l.rowId === rowId);
  return line !== undefined && differsFromRow(session, line, state.currency);
}

function differsFromRow(session: CompareSession, line: ReviewLine, currency: string): boolean {
  const row = session.result.rows.find((r) => r.id === line.rowId);
  const item = row === undefined ? null : chosenItem(row, choiceOf(session.choices, row.id));
  if (item === null) return false;
  const fields = scanLineFields(item, currency);
  return LINE_FIELDS.some((k) => fields[k] !== line[k]);
}

const TOTALS_FIELDS = [
  'currency',
  'tax',
  'taxIncluded',
  'taxGroups',
  'nextGroupKey',
  'printedItemCount',
  'printedSavings',
  'service',
  'tip',
  'total',
] as const satisfies readonly (keyof ReviewState)[];

function withTotalsOf(state: ReviewState, fresh: ReviewState): ReviewState {
  return { ...state, ...Object.fromEntries(TOTALS_FIELDS.map((k) => [k, fresh[k]])) };
}

const sideReading = (session: CompareSession, side: CompareSide): Reading =>
  side === 'a' ? session.device : session.server;

/** "Use this result": the lines and totals of the choices, the rest of `base` as it was. */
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
    sideReading(session, o.side)
      .warnings.filter((w) => w.index === o.index)
      .map((w) => ({ ...w, index: k })),
  );
  warnings.push(
    ...sideReading(session, choices.totals).warnings.filter((w) => w.index === undefined),
  );
  const fresh = reviewFromScan(merged, warnings, base);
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
    ...withTotalsOf(base, fresh),
    lines,
    nextKey: fresh.nextKey,
    warnings: fresh.warnings,
    scanned: true,
  };
}

export function applyRow(state: ReviewState, session: CompareSession, rowId: string): ReviewState {
  const row = session.result.rows.find((r) => r.id === rowId);
  if (row === undefined) return state;
  const item = chosenItem(row, choiceOf(session.choices, rowId));
  const at = state.lines.findIndex((l) => l.rowId === rowId);
  if (item === null) {
    return at < 0 ? state : { ...state, lines: state.lines.filter((_, i) => i !== at) };
  }
  const fields = scanLineFields(item, state.currency);
  const position = rowPosition(session, row);
  if (at >= 0) {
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

export function applyTotals(state: ReviewState, session: CompareSession): ReviewState {
  const reading = sideReading(session, session.choices.totals);
  const fresh = reviewFromScan(reading.draft, reading.warnings, state);
  const discount = fresh.lines.find((l) => l.kind === 'discount');
  const lines = state.lines.filter((l) => l.rowId !== TOTALS_ID);
  let nextKey = state.nextKey;
  if (discount !== undefined) {
    lines.push({ ...discount, key: `l${nextKey}`, rowId: TOTALS_ID });
    nextKey += 1;
  }
  return {
    ...withTotalsOf(state, fresh),
    lines,
    nextKey,
    warnings: fresh.warnings.filter((w) => w.index === undefined),
  };
}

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

export function settle(session: CompareSession, id: string): CompareSession {
  return session.settled.includes(id) ? session : { ...session, settled: [...session.settled, id] };
}

export function chooseTotals(session: CompareSession, side: CompareSide): CompareSession {
  return settle({ ...session, choices: { ...session.choices, totals: side } }, TOTALS_ID);
}

function totalsPrint(state: ReviewState): string {
  const { tax, taxIncluded, service, tip, total, taxGroups } = state;
  const groups = taxGroups.map((g) => [g.code, g.rate, g.tax]);
  return JSON.stringify({ tax, taxIncluded, service, tip, total, groups });
}

/** A hand edit settles the marks of the lines it changed or removed, and of the totals. */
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
    if (differsFromRow(next, line, after.currency)) next = settle(next, line.rowId);
  }
  if (totalsPrint(before) !== totalsPrint(after)) next = settle(next, TOTALS_ID);
  return next;
}

interface MarkInfo {
  row: CompareRow;
  resolved: boolean;
  /** True when the member chose a side or dropped the line (not just a default or a hand edit). */
  explicit: boolean;
  present: boolean;
  choice: RowChoice;
}

export interface ReviewMarks {
  marks: ReadonlyMap<string, MarkInfo>;
  /** Marks of rows that have no line on the screen, by the key of the line above ('' for none). */
  ghosts: Readonly<Record<string, readonly MarkInfo[]>>;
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
