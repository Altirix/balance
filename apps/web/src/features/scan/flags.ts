import type { CompareRow } from '@balance/receipt-reader';
import { newId, type ScanDraft, type ScanWarning } from '@balance/schema';
import { amountToInputText } from '../../components/money';
import { parseAmountText } from '../expenses/money-input';
import type { ItemLineDraft, ItemsDraft } from '../expenses/split-draft';
import { partsOf } from './combine';
import type { CompareSession } from './compare';
import { copyRuns, type DuplicateGroup } from './duplicates';
import { printedTotalGap, type ScanHandOff } from './hand-off';
import { scanLineFields, type ReviewLine, type ReviewState } from './review';
import { formTaxChecks } from './tax-checks';

/*
 * Why a line of a reading needs a look, in the form (Scan into Items, board ScanItemsFlags): each
 * reason has its own colour, and tapping the line shows what each reader found. The device
 * reader (OCR) is side `a` of a compare, the server reader (LLM) side `b`. Lines are found by
 * `ItemLineDraft.id` of the place (a part of a combined line has its own); `flagsOfLine` gathers
 * the flags of every place of a line.
 */

export type Reader = 'device' | 'server';

/** What one reader found on a line, as the form's fields hold it. */
export interface ReadValue {
  name: string;
  price: string;
  /** Units on the line, 1 when none was printed. */
  quantity: number;
}

export type LineFlag =
  /** The items do not reach the printed total and this line may be why; `guess` would fix it. */
  | { reason: 'total'; guess: string }
  /** A reader could not read the line clearly. */
  | { reason: 'unsure' }
  /** The line looks like a second copy of an earlier one (a long receipt read twice). */
  | { reason: 'twice'; run: DuplicateGroup }
  /** The two readers read the line differently. */
  | { reason: 'differ'; reads: Record<Reader, ReadValue> }
  /** Only one reader found the line. */
  | { reason: 'only'; reader: Reader; value: ReadValue }
  /** The tax table does not add up, and moving the line to the group `code` fixes it. */
  | { reason: 'tax'; code: string };

/** A line only one reader found and the form does not have: shown dashed, with Add. */
export interface GhostLine {
  /** The compare row of the line, so Add takes it once. */
  rowId: string;
  reader: Reader;
  value: ReadValue;
  /** The form line it shows under, or null for the top of the list. */
  afterId: string | null;
}

export interface ScanFlags {
  /** By `ItemLineDraft.id` (of the place): the reasons of the line. */
  lines: Readonly<Record<string, readonly LineFlag[]>>;
  ghosts: readonly GhostLine[];
  /** The tax table, item count and savings checks of the lines now (`formTaxChecks`). */
  checks: readonly ScanWarning[];
}

/** Starts the `lineKeys` value of a line added from a ghost: it names the compare row. */
const ROW = 'row:';

const UNSURE = new Set(['item_check', 'item_price_invalid', 'item_name_missing']);

function readValue(item: ScanDraft['items'][number], currency: string): ReadValue {
  const fields = scanLineFields(item, currency);
  return { name: fields.name, price: fields.price, quantity: item.quantity };
}

/** What each reader found on a row; null for a side that did not find it. */
function readsOf(row: CompareRow, currency: string): Record<Reader, ReadValue | null> {
  return {
    device: row.a === null ? null : readValue(row.a, currency),
    server: row.b === null ? null : readValue(row.b, currency),
  };
}

/**
 * The flags of the form's lines. `receiptTotal` is what the items add up to now (the form's split
 * evaluation), for the total check. `compare` is the compare of the two readings, when both read.
 */
export function scanFlags(
  form: ScanHandOff,
  review: ReviewState,
  compare: CompareSession | null,
  receiptTotal: number | null,
): ScanFlags {
  const byKey = new Map(review.lines.map((l) => [l.key, l]));
  const twice = new Map(copyRuns(form, review).flatMap((g) => g.copyKeys.map((k) => [k, g])));
  const rows = new Map(compare?.result.rows.map((r) => [r.id, r]));
  const places = form.draft.split.items.lines.flatMap(partsOf);
  const lineOf = (id: string): ReviewLine | undefined => byKey.get(form.lineKeys[id] ?? '');
  const rowOf = (id: string): CompareRow | undefined => {
    const key = form.lineKeys[id] ?? '';
    return rows.get(key.startsWith(ROW) ? key.slice(ROW.length) : (lineOf(id)?.rowId ?? ''));
  };

  const lines: Record<string, LineFlag[]> = {};
  for (const place of places) {
    const flags = placeFlags(lineOf(place.id), rowOf(place.id), twice, review.currency);
    if (flags.length > 0) lines[place.id] = flags;
  }

  for (const [id, guess] of totalSuspects(form, places, lines, rowOf, receiptTotal)) {
    lines[id] = [{ reason: 'total', guess }, ...(lines[id] ?? [])];
  }
  const tax = formTaxChecks(form, review);
  for (const [id, code] of Object.entries(tax.causes)) {
    lines[id] = [...(lines[id] ?? []), { reason: 'tax', code }];
  }
  return { lines, ghosts: ghostsOf(form, compare, places, rowOf), checks: tax.checks };
}

/** The flags of one place, from its review line and its compare row. */
function placeFlags(
  line: ReviewLine | undefined,
  row: CompareRow | undefined,
  twice: ReadonlyMap<string, DuplicateGroup>,
  currency: string,
): LineFlag[] {
  const flags: LineFlag[] = [];
  if (line?.warnings.some((w) => UNSURE.has(w))) flags.push({ reason: 'unsure' });
  const run = line === undefined ? undefined : twice.get(line.key);
  if (run !== undefined) flags.push({ reason: 'twice', run });
  if (row === undefined) return flags;
  const { device, server } = readsOf(row, currency);
  if (row.kind === 'different' && device !== null && server !== null) {
    flags.push({ reason: 'differ', reads: { device, server } });
  }
  if (row.kind === 'only_a' && device !== null) {
    flags.push({ reason: 'only', reader: 'device', value: device });
  }
  if (row.kind === 'only_b' && server !== null) {
    flags.push({ reason: 'only', reader: 'server', value: server });
  }
  return flags;
}

/**
 * The lines that may be why the items miss the printed total, each with the price that would
 * close the gap. First the lines the readers read differently, where the other reading closes it;
 * when none does, the one line read with doubt, if there is exactly one.
 */
function totalSuspects(
  form: ScanHandOff,
  places: readonly ItemLineDraft[],
  flags: Record<string, readonly LineFlag[]>,
  rowOf: (id: string) => CompareRow | undefined,
  receiptTotal: number | null,
): [string, string][] {
  const gap = printedTotalGap(form, receiptTotal);
  if (gap.kind === 'even') return [];
  const needed = gap.kind === 'left' ? gap.gap : -gap.gap;
  const priceOf = (line: ItemLineDraft) => {
    const parsed = parseAmountText(line.price, form.currency, { allowNegative: true });
    return parsed.ok ? parsed.amount : null;
  };
  const text = (minor: number) => amountToInputText(minor, form.currency);
  const byReads = places.flatMap((place): [string, string][] => {
    const row = rowOf(place.id);
    const now = priceOf(place);
    if (row?.kind !== 'different' || now === null) return [];
    const reads = [row.a?.line_minor, row.b?.line_minor];
    return reads.includes(now + needed) ? [[place.id, text(now + needed)]] : [];
  });
  if (byReads.length > 0) return byReads;
  const unsure = places.filter((p) => flags[p.id]?.some((f) => f.reason === 'unsure'));
  const [only] = unsure;
  const now = only === undefined ? null : priceOf(only);
  if (unsure.length !== 1 || only === undefined || now === null || now + needed <= 0) return [];
  return [[only.id, text(now + needed)]];
}

/** The rows only one reader found whose line is in neither the review nor the form. */
function ghostsOf(
  form: ScanHandOff,
  compare: CompareSession | null,
  places: readonly ItemLineDraft[],
  rowOf: (id: string) => CompareRow | undefined,
): GhostLine[] {
  if (compare === null) return [];
  const shown = new Set(places.map((p) => rowOf(p.id)?.id));
  const ghosts: GhostLine[] = [];
  let afterId: string | null = null;
  for (const row of compare.result.rows) {
    const place = places.find((p) => rowOf(p.id)?.id === row.id);
    if (place !== undefined) afterId = place.id;
    if (shown.has(row.id) || (row.kind !== 'only_a' && row.kind !== 'only_b')) continue;
    const reader: Reader = row.kind === 'only_a' ? 'device' : 'server';
    const value = readsOf(row, form.currency)[reader];
    if (value !== null) ghosts.push({ rowId: row.id, reader, value, afterId });
  }
  return ghosts;
}

/** The flags of a line and of each of its places. */
export function flagsOfLine(flags: ScanFlags, line: ItemLineDraft): LineFlag[] {
  return partsOf(line).flatMap((p) => flags.lines[p.id] ?? []);
}

/** Puts what one reader found into the line ("Use" under What each reader found). */
export function useRead(items: ItemsDraft, lineId: string, value: ReadValue): ItemsDraft {
  const patch = {
    name: value.name,
    price: value.price,
    ...(value.quantity > 1 ? { quantity: value.quantity } : {}),
  };
  const lines = items.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l));
  return { ...items, lines };
}

/** Adds a ghost line to the form, under the line it showed under. */
export function addGhost(form: ScanHandOff, ghost: GhostLine): ScanHandOff {
  const id = newId();
  const line: ItemLineDraft = {
    id,
    name: ghost.value.name,
    price: ghost.value.price,
    assignees: [],
    ...(ghost.value.quantity > 1 ? { quantity: ghost.value.quantity } : {}),
  };
  const { items } = form.draft.split;
  const at = items.lines.findIndex((l) => partsOf(l).some((p) => p.id === ghost.afterId)) + 1;
  const lines = [...items.lines.slice(0, at), line, ...items.lines.slice(at)];
  return {
    ...form,
    draft: { ...form.draft, split: { ...form.draft.split, items: { ...items, lines } } },
    lineKeys: { ...form.lineKeys, [id]: `${ROW}${ghost.rowId}` },
  };
}
