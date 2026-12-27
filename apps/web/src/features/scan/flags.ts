import { type KnownNames, inferTaxCodes, scanTaxWarnings, parseAmountText } from '@balance/core';
import type { CompareRow } from '@balance/receipt-reader';
import { newId, type ScanDraft, type ScanWarning } from '@balance/schema';
import { amountToInputText } from '../../components/money';
import { type ItemLineDraft, type ItemsDraft } from '../expenses/split';
import { partsOf } from './combine';
import type { CompareSession } from './compare';
import { copyRuns, type DuplicateGroup } from './duplicates';
import { namesOfRead, printedTotalGap, type ScanHandOff } from './hand-off';
import { LIVE_TAX_WARNINGS, scanLineFields, type ReviewLine, type ReviewState } from './review';

// Why a line of a reading needs a look, in the form (board ScanItemsFlags). The device reader is
// side `a` of a compare, the server reader side `b`. Flags are by `ItemLineDraft.id` of the place.

export type Reader = 'device' | 'server';

export interface ReadValue {
  name: string;
  price: string;
  quantity: number;
}

export type LineFlag =
  /** The items miss the printed total and this line may be why; `guess` would fix it. */
  | { reason: 'total'; guess: string }
  | { reason: 'unsure' }
  | { reason: 'twice'; run: DuplicateGroup }
  | { reason: 'differ'; reads: Record<Reader, ReadValue> }
  | { reason: 'only'; reader: Reader; value: ReadValue }
  /** Moving the line to the tax group `code` makes the tax table add up. */
  | { reason: 'tax'; code: string };

export interface GhostLine {
  rowId: string;
  reader: Reader;
  value: ReadValue;
  afterId: string | null;
}

export interface ScanFlags {
  lines: Readonly<Record<string, readonly LineFlag[]>>;
  ghosts: readonly GhostLine[];
  checks: readonly ScanWarning[];
}

/** Starts the `lineKeys` value of a line added from a ghost: it names the compare row. */
const ROW = 'row:';

const UNSURE = new Set(['item_check', 'item_price_invalid', 'item_name_missing']);

function readValue(item: ScanDraft['items'][number], currency: string): ReadValue {
  const fields = scanLineFields(item, currency);
  return { name: fields.name, price: fields.price, quantity: item.quantity };
}

function readsOf(row: CompareRow, currency: string): Record<Reader, ReadValue | null> {
  return {
    device: row.a === null ? null : readValue(row.a, currency),
    server: row.b === null ? null : readValue(row.b, currency),
  };
}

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
 * The lines that may be why the items miss the printed total, with the price that closes the gap:
 * a line read differently whose other reading closes it, else the one line read with doubt.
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

export function flagsOfLine(flags: ScanFlags, line: ItemLineDraft): LineFlag[] {
  return partsOf(line).flatMap((p) => flags.lines[p.id] ?? []);
}

export function useRead(
  items: ItemsDraft,
  lineId: string,
  value: ReadValue,
  names: KnownNames,
): ItemsDraft {
  const patch = {
    ...namesOfRead(value.name, names),
    price: value.price,
    ...(value.quantity > 1 ? { quantity: value.quantity } : {}),
  };
  const lines = items.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l));
  return { ...items, lines };
}

export function addGhost(form: ScanHandOff, ghost: GhostLine, names: KnownNames): ScanHandOff {
  const id = newId();
  const line: ItemLineDraft = {
    id,
    ...namesOfRead(ghost.value.name, names),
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

interface TaxChecks {
  checks: ScanWarning[];
  causes: Record<string, string>;
}

function scanOf(form: ScanHandOff, review: ReviewState) {
  const { currency } = form;
  const minor = (text: string) => {
    const parsed = parseAmountText(text, currency, { allowNegative: true, emptyIsZero: true });
    return parsed.ok ? parsed.amount : null;
  };
  const { items: draft } = form.draft.split;
  const prices = draft.lines.map((line) => minor(line.price));
  const tax = minor(draft.tax);
  const discount = minor(draft.discount);
  const tip = minor(draft.tip);
  if (prices.includes(null) || tax === null || discount === null || tip === null) return null;
  const lines = draft.lines.filter((_, i) => (prices[i] ?? 0) > 0);
  const off = prices.reduce<number>((n, p) => n + Math.min(p ?? 0, 0), 0);
  const items = lines.map((line) => {
    const price = minor(line.price) ?? 0;
    return {
      name: line.name,
      quantity: line.quantity ?? 1,
      unit_minor: null,
      line_minor: price + (line.coupon ?? 0),
      ...(line.taxCode === undefined ? {} : { tax_code: line.taxCode }),
      ...(line.coupon === undefined ? {} : { coupon_minor: line.coupon }),
    };
  });
  const amounts = new Map(draft.taxGroups?.map((g) => [g.code, g.amount]));
  const groups = review.taxGroups.map((g) => ({
    code: g.code,
    ...(g.rate === '' ? {} : { rate: g.rate }),
    ...(g.printedNet === null ? {} : { net_minor: g.printedNet }),
    ...(amounts.has(g.code) ? { tax_minor: amounts.get(g.code) } : {}),
  }));
  const scan: ScanDraft = {
    currency,
    items,
    tax_minor: tax,
    tax_included: draft.taxIncluded,
    tip_minor: tip,
    discount_minor: discount - off,
    total_minor: form.printedTotal,
    ...(groups.length === 0 ? {} : { tax_groups: groups }),
    ...(review.printedItemCount === null ? {} : { item_count: review.printedItemCount }),
    ...(review.printedSavings === null ? {} : { savings_minor: review.printedSavings }),
  };
  return { scan, lines };
}

const live = (scan: ScanDraft) =>
  scanTaxWarnings(scan).filter((w) => LIVE_TAX_WARNINGS.includes(w.code));

const groupProblem = (w: ScanWarning) =>
  w.code === 'tax_group_net_mismatch' || w.code === 'tax_group_empty';

export function formTaxChecks(form: ScanHandOff, review: ReviewState): TaxChecks {
  const made = scanOf(form, review);
  if (made === null) return { checks: [], causes: {} };
  const { scan, lines } = made;
  const checks = live(scan);
  if (!checks.some(groupProblem)) return { checks, causes: {} };
  const groups = scan.tax_groups ?? [];
  const causes: Record<string, string> = {};
  scan.items.forEach((item, i) => {
    const open = scan.items.map((it, k) => (k === i ? { ...it, tax_code: null } : it));
    const code = inferTaxCodes(open, groups, scan.tax_included === true).codes[i];
    if (code === null || code === undefined || code === item.tax_code) return;
    const moved = scan.items.map((it, k) => (k === i ? { ...it, tax_code: code } : it));
    if (live({ ...scan, items: moved }).some(groupProblem)) return;
    const line = lines[i];
    if (line === undefined) return;
    causes[(partsOf(line)[0] ?? line).id] = code;
  });
  return { checks, causes };
}
