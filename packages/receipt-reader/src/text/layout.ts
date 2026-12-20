import { at, currencyExponent, isCurrencyCode, ReceiptError } from '@balance/core';
import { MAX_MINOR_AMOUNT, SCAN_MAX_ITEMS } from '@balance/schema';
import { cleanName } from './clean';
import {
  keywordAmount,
  nameText,
  printedCurrency,
  readLayoutRow,
  type ExtraKind,
  type KeywordHead,
  type LayoutRow,
  type LineRead,
} from './layout-row';
import {
  EMPTY_TOTALS,
  type LayoutLine,
  type LayoutTaxGroup,
  type LayoutTotals,
  type ReceiptLayoutPage,
} from './layout-types';
import { lexiconOf, type RowContext } from './locale';
import { normaliseBox, unionBox, type LinePlace, type NormBox } from './position';
import { buildRows, readSource, type Row } from './rows';
import type { OcrBox, OcrPage, ReceiptTextOptions } from './types';
import { lowerConfidence } from './words';

export { readPriceWord } from './layout-row';

/*
 * The receipt layout reader (D33, 04 Algorithms 3.10), the one reader for every receipt: it reads
 * each row (layout-row.ts) and walks the rows in order.
 */

/** Rows between a name row and its code row (a stray pen stroke row may sit between). */
const NAME_REACH = 2;
const MAX_NAME_ROWS = 3;
/** Share of the taller height two rows share when they are pieces of one printed line. */
const SAME_LINE_SHARE = 0.8;

type MutableTotals = { -readonly [K in keyof LayoutTotals]: LayoutTotals[K] };
type QtyRead = Extract<LayoutRow, { t: 'qty' }>;
type ExtraRead = Extract<LayoutRow, { t: 'extra' }>;
type Span = { y0: number; y1: number };

interface PendingName {
  readonly name: string;
  readonly row: number;
  readonly noise: boolean;
}

type LineFields = Partial<Omit<LayoutLine, 'lineMinor'>> & { lineMinor: number };

const aligned = (a: Row, b: Row): boolean =>
  a.x0 !== null &&
  b.x0 !== null &&
  a.height !== null &&
  b.height !== null &&
  Math.abs(a.x0 - b.x0) <= Math.max(a.height, b.height);

const indented = (child: Row, parent: Row): boolean =>
  child.x0 !== null &&
  parent.x0 !== null &&
  parent.height !== null &&
  child.x0 - parent.x0 > parent.height / 2;

/** A shop name or heading is often all capitals over an item that is not ("CORNER CAFE"). */
const headingAbove = (above: string, item: string): boolean =>
  above === above.toUpperCase() && item !== item.toUpperCase();

/** Reads the rows of one page in order: the lines, and the totals block. */
class LayoutWalker {
  readonly kinds: LayoutRow['t'][] = [];
  readonly totalRows: { row: number; minor: number }[] = [];
  readonly lines: LayoutLine[] = [];
  readonly totals: MutableTotals = { ...EMPTY_TOTALS, taxGroups: [] };
  readonly extras: { kind: ExtraKind; minor: number; row: number; summary: boolean }[] = [];
  /** OCR lines of rows in or under the item list that were not read. */
  readonly unread: number[] = [];
  readonly currencies: string[] = [];
  hasEnd = false;
  firstLineRow: number | null = null;
  /** D11: the split readings (`45 4.75`) of the total and the payment that were kept. */
  totalSplit: number | null = null;
  paymentSplit: number | null = null;

  private closed = false;
  private inTable = false;
  private inSuggest = false;
  /** A column header was read: the item list has begun. */
  private header = false;
  private pendingNames: PendingName[] = [];
  /** Names of a run of name rows that the next price rows take in order. */
  private pairedNames: PendingName[] = [];
  private reads: LayoutRow[] = [];
  /** `2 x 1.50` on the row above its item, waiting for it. */
  private pendingQuantity: {
    quantity: number;
    unit: number | null;
    product: number;
    row: number;
  } | null = null;
  private lastItem = -1;
  private lastLine = { row: -2, coded: false };
  private pendingKw: { kw: KeywordHead; row: number } | null = null;

  constructor(
    private readonly rows: readonly Row[],
    private readonly cx: RowContext,
    private readonly page: number,
    private readonly placeOf: (indexes: readonly number[]) => LinePlace | null,
  ) {}

  walk(): this {
    this.reads = this.rows.map((row) => readLayoutRow(row.text, this.cx));
    for (let r = 0; r < this.rows.length; r += 1) this.readRow(r);
    return this;
  }

  /** Ends the item list once it has lines; `hasEnd` when the row is part of the totals block. */
  private close(end: boolean): void {
    this.hasEnd ||= end;
    this.closed ||= this.lines.length > 0;
  }

  private readRow(r: number): void {
    const row = at(this.rows, r);
    let read = at(this.reads, r);
    // R5: a keyword label, and its amount on the next row.
    const kw = this.pendingKw;
    this.pendingKw = null;
    if (kw !== null && kw.row === r - 1 && read.t === 'line' && read.name === null && !read.coded) {
      read = keywordAmount(kw.kw, read.line) ?? read;
    }
    this.kinds[r] = read.t;
    // R6: the rows of a suggested tip block (`18% = 14.89`).
    if (this.inSuggest && row.text.includes('%')) return;
    this.inSuggest = false;
    if (read.t === 'total') this.totalRows.push({ row: r, minor: read.minor });
    if (read.t === 'total' || (read.t === 'line' && !this.closed)) {
      const code = printedCurrency(row.text, this.cx);
      if (code !== null && !this.currencies.includes(code)) this.currencies.push(code);
    }
    if (read.t === 'line') this.lineRow(r, read);
    else if (read.t === 'qty') this.quantityRow(r, read);
    else if (read.t === 'extra') this.extraRow(r, read);
    else if (!this.structureRow(r, read)) {
      this.flushNames();
      this.totalsRow(read);
    }
  }

  /** Rows that shape the list: headings, names, markers, the tax table. False for other rows. */
  private structureRow(r: number, read: LayoutRow): boolean {
    switch (read.t) {
      case 'kwhead':
        this.pendingKw = { kw: read.kw, row: r };
        if (read.kw === 'payment') this.close(false);
        this.flushNames();
        return true;
      case 'skip':
        return true;
      case 'block':
        this.close(this.lines.length > 0);
        this.flushNames();
        return true;
      case 'marker':
        this.flushNames();
        return true;
      case 'colhead':
        // B3: rows right above a column header are headings of the table (`Talk`), never names.
        this.header = true;
        this.pendingNames = [];
        return true;
      case 'balance':
        this.close(true);
        this.flushNames();
        if (read.which === 'open') this.totals.openingBalanceMinor = read.minor;
        else this.totals.closingBalanceMinor = read.minor;
        return true;
      case 'suggest':
        this.inSuggest = true;
        this.flushNames();
        return true;
      case 'name':
        this.nameRow(r, read);
        return true;
      case 'taxhead':
        this.inTable = true;
        this.close(true);
        return true;
      case 'taxrow':
        // Outside a tax table a row is a tax row only when its amounts agree with its rate:
        // "21.9% 32.52" is an item row read badly.
        if (!this.inTable && read.group.taxMinor === null) return true;
        this.close(true);
        this.totals.taxGroups = [...this.totals.taxGroups, read.group];
        return true;
      default:
        return false;
    }
  }

  private totalsRow(read: LayoutRow): void {
    const totals = this.totals;
    const endNow = (): void => {
      this.hasEnd = true;
      this.closed = true;
    };
    switch (read.t) {
      case 'total':
        // D1: a total above the first line (the summary of a digital receipt) leaves the list open.
        this.close(true);
        // The largest total, the last of equals: a card slip may repeat it.
        if (totals.totalMinor === null || read.minor >= totals.totalMinor) {
          totals.totalMinor = read.minor;
          this.totalSplit = read.split;
        }
        break;
      case 'excl':
        this.close(true);
        totals.totalExclMinor = read.minor;
        break;
      case 'tax':
        if (this.lines.length === 0 && !this.closed) break;
        endNow();
        totals.taxMinor = read.minor;
        if (read.included === true) totals.taxIncludedStated = true;
        break;
      case 'payment':
        endNow();
        if (read.minor <= 0) break;
        totals.paymentMinor = read.minor;
        this.paymentSplit = read.split;
        break;
      case 'count':
        if (read.count === null) break;
        endNow();
        totals.itemsSold = read.count;
        break;
      case 'savings':
        endNow();
        totals.savingsMinor = read.minor;
        if (read.coupons !== null) totals.couponCount = read.coupons;
        break;
      default:
        break;
    }
  }

  /**
   * R2: a name row. Under a plain line, a modifier or the rest of its name (`+ mushy peas`, a
   * lower case start, an indent) goes on with it; else it waits for its amount.
   */
  private nameRow(r: number, read: Extract<LayoutRow, { t: 'name' }>): void {
    if (this.closed) return;
    const last = this.lines[this.lines.length - 1];
    const lastRow = this.rows[this.lastLine.row];
    const goesOn =
      last !== undefined &&
      lastRow !== undefined &&
      this.lastLine.row === r - 1 &&
      !this.lastLine.coded &&
      (read.more || indented(at(this.rows, r), lastRow));
    if (goesOn) {
      this.extendLast({ name: cleanName(`${last.name} ${read.name}`) }, r);
      return;
    }
    const names = [...this.pendingNames, { name: read.name, row: r, noise: read.noise }];
    this.dropNames(names.slice(0, -MAX_NAME_ROWS));
    this.pendingNames = names.slice(-MAX_NAME_ROWS);
  }

  /** Replaces fields of the last line and adds row `r` to it. */
  private extendLast(fields: Partial<LayoutLine>, r: number): void {
    const lastIndex = this.lines.length - 1;
    const last = at(this.lines, lastIndex);
    const row = at(this.rows, r);
    const sourceLines = [...last.sourceLines, ...row.lines];
    const confidence = lowerConfidence(last.confidence, row.confidence);
    this.lines[lastIndex] = {
      ...last,
      ...fields,
      sourceLines,
      confidence,
      place: this.placeOf(sourceLines),
    };
    this.lastLine = { ...this.lastLine, row: r };
  }

  /** The name rows above row `r` that belong to its line; the others were not read. */
  private namesFor(r: number, read: LineRead | QtyRead): PendingName[] {
    const names = this.pendingNames;
    this.pendingNames = [];
    const used = this.chooseNames(r, read, names);
    this.dropNames(names.filter((n) => !used.includes(n)));
    return used;
  }

  /**
   * R2: a line with no name takes the rows right above it (a coded line only the one row), and a
   * run of name rows over a run of as many price rows pairs them in order (split columns).
   */
  private chooseNames(
    r: number,
    read: LineRead | QtyRead,
    names: readonly PendingName[],
  ): PendingName[] {
    const own = read.t === 'line' ? read.name : null;
    const paired = this.pairedNames.shift();
    if (paired !== undefined && own === null) return [paired];
    this.pairedNames = [];
    const last = names[names.length - 1];
    if (last === undefined || r - last.row > NAME_REACH) return [];
    let from = names.length - 1;
    while (from > 0 && at(names, from).row - at(names, from - 1).row === 1) from -= 1;
    const run = names.slice(from);
    const inList = this.header || this.lines.length > 0;
    if (own === null) return this.namesOfUnnamed(r, read, run, inList);
    if (read.t !== 'line' || read.coded || last.row !== r - 1 || last.noise) return [];
    const above = at(this.rows, last.row);
    const lower = own[0] !== undefined && own[0] >= 'a' && own[0] <= 'z';
    const joins =
      inList || (aligned(above, at(this.rows, r)) && !headingAbove(above.text, own)) || lower;
    if (!joins) return [];
    return inList ? run.slice(-(MAX_NAME_ROWS - 1)) : run.slice(-1);
  }

  private namesOfUnnamed(
    r: number,
    read: LineRead | QtyRead,
    run: PendingName[],
    inList: boolean,
  ): PendingName[] {
    // A coded row's name is the one row above it; rows over that are a heading or not read.
    if (read.t === 'line' && read.coded) return run.slice(-1);
    if (run.length > 1 && this.priceRun(r) === run.length) {
      this.pairedNames = run.slice(1);
      return run.slice(0, 1);
    }
    const row = at(this.rows, r);
    const joins =
      !run.some((n) => n.noise) && (inList || run.every((n) => aligned(at(this.rows, n.row), row)));
    return joins ? run : run.slice(-1);
  }

  /** How many rows from `r` on are only an amount. */
  private priceRun(r: number): number {
    let k = r;
    while (k < this.rows.length) {
      const read = this.reads[k];
      if (read?.t !== 'line' || read.name !== null || read.coded) break;
      k += 1;
    }
    return k - r;
  }

  private flushNames(): void {
    this.dropNames(this.pendingNames);
    this.pendingNames = [];
  }

  /** Name rows that found no amount: inside the item list or under it, rows that were not read. */
  private dropNames(names: readonly PendingName[]): void {
    for (const n of names) this.markUnread(n.row);
  }

  private markUnread(r: number): void {
    if (this.lines.length > 0) this.unread.push(...(this.rows[r]?.lines ?? []));
  }

  private lineRow(r: number, read: LineRead): void {
    if (this.closed) this.markUnread(r);
    if (this.closed || this.lines.length >= SCAN_MAX_ITEMS * 2) return;
    const names = this.namesFor(r, read);
    // An amount alone above the first item is a summary figure, not a line.
    if (names.length === 0 && read.name === null && !read.coded && this.lines.length === 0) return;
    if (names.length === 0 && read.name === null && this.repeatsLast(r, read.line)) {
      // R3: the number row of the named line above, with the same amount (`HOTDOG 1.50` and
      // `82218 1x 1.50` under it).
      this.extendLast(
        { itemNumber: read.itemNumber, quantity: read.quantity, unitMinor: read.unit },
        r,
      );
      this.lastLine = { row: r, coded: read.coded };
      return;
    }
    let { quantity, unit } = read;
    const extraRows = names.map((n) => n.row);
    const above = this.pendingQuantity;
    this.pendingQuantity = null;
    if (above !== null && quantity === 1 && above.row === r - 1 && above.product === read.line) {
      // R3: `2 x 1.50` on the row above its item.
      quantity = above.quantity;
      unit = above.unit;
      extraRows.push(above.row);
    }
    this.addLine(r, extraRows, {
      name: cleanName([...names.map((n) => n.name), read.name ?? ''].join(' ')),
      itemNumber: read.itemNumber,
      quantity,
      unitMinor: unit,
      lineMinor: read.line,
      altLineMinor: read.alt,
      taxCode: read.code,
      corrected: read.corrected === true,
    });
    this.lastLine = { row: r, coded: read.coded };
  }

  private addLine(r: number, extraRows: readonly number[], fields: LineFields): void {
    const row = at(this.rows, r);
    const sourceLines: number[] = [];
    let confidence = row.confidence;
    for (const k of [...extraRows].sort((a, b) => a - b)) {
      const extra = at(this.rows, k);
      sourceLines.push(...extra.lines);
      confidence = lowerConfidence(confidence, extra.confidence);
    }
    sourceLines.push(...row.lines);
    const { corrected = false, ...rest } = fields;
    const negative = fields.lineMinor < 0;
    this.lines.push({
      name: '',
      itemNumber: null,
      quantity: 1,
      unitMinor: null,
      altLineMinor: null,
      taxCode: null,
      ...rest,
      discountOf: negative && this.lastItem >= 0 ? this.lastItem : null,
      confidence,
      sourceLines,
      page: this.page,
      doubtful: false,
      place: this.placeOf(sourceLines),
      ...(corrected ? { corrected } : {}),
    });
    if (!negative) this.lastItem = this.lines.length - 1;
    this.lastLine = { row: r, coded: false };
    this.firstLineRow ??= r;
  }

  /** True when row `r` repeats the amount of the line just above it, a named line with no number. */
  private repeatsLast(r: number, line: number): boolean {
    const last = this.lines[this.lines.length - 1];
    return (
      last !== undefined &&
      this.lastLine.row === r - 1 &&
      last.itemNumber === null &&
      last.name !== '' &&
      last.lineMinor === line
    );
  }

  /** R3, R4: a quantity or weight form with no name. */
  private quantityRow(r: number, read: QtyRead): void {
    if (this.closed) return;
    const unit = read.unit !== null && read.unit * read.quantity === read.line ? read.unit : null;
    const fields = {
      quantity: read.quantity,
      unitMinor: unit,
      lineMinor: read.line,
      corrected: read.corrected,
    };
    // The name row, then `2 x 3.50  7.00` under it.
    const names = this.pendingNames.length > 0 ? this.namesFor(r, read) : [];
    if (names.length > 0) {
      const name = cleanName(names.map((n) => n.name).join(' '));
      this.addLine(
        r,
        names.map((n) => n.row),
        { ...fields, name },
      );
    } else if (this.repeatsLast(r, read.line)) {
      // The quantity or weight of the line above.
      const counted = read.unit !== null && this.lines[this.lines.length - 1]?.quantity === 1;
      this.extendLast(counted ? { quantity: read.quantity, unitMinor: unit } : {}, r);
    } else if (read.printed) {
      this.addLine(r, [], fields);
    } else if (read.unit !== null) {
      this.pendingQuantity = { quantity: read.quantity, unit, product: read.line, row: r };
    }
  }

  /** A tip, fee, or discount. A discount with a minus right under an item is that item's. */
  private extraRow(r: number, read: ExtraRead): void {
    this.flushNames();
    if (read.kind === 'discount' && read.negative && !this.closed && this.lines.length > 0) {
      this.addLine(r, [], {
        name: nameText(read.label),
        lineMinor: -read.minor,
        taxCode: read.code,
      });
      return;
    }
    if (read.kind !== 'discount') this.close(true);
    this.extras.push({ kind: read.kind, minor: read.minor, row: r, summary: read.summary });
    // D6: the sum of the discounts is checked against the coupons like printed savings.
    if (read.summary) this.totals.savingsMinor = read.minor;
  }
}

/**
 * R5a: the tips, fees, and discounts above the chosen total, added up: the rows under it are copies
 * (a card slip), unless the total is above the first line (D1).
 */
function extraTotals(
  walker: LayoutWalker,
): Pick<LayoutTotals, 'tipMinor' | 'serviceMinor' | 'discountMinor'> {
  const total = walker.totals.totalMinor;
  const chosen = walker.totalRows.filter((t) => t.minor === total).pop()?.row ?? null;
  const firstLine = walker.firstLineRow ?? Number.POSITIVE_INFINITY;
  const cutoff = chosen === null || chosen < firstLine ? Number.POSITIVE_INFINITY : chosen;
  const counted = walker.extras.filter((e) => e.row < cutoff);
  const discounted =
    walker.lines.some((l) => l.lineMinor < 0) ||
    counted.some((e) => e.kind === 'discount' && !e.summary);
  const sum = (kind: ExtraKind): number | null => {
    const rows = counted.filter((e) => e.kind === kind && !(e.summary && discounted));
    return rows.length === 0
      ? null
      : Math.min(
          MAX_MINOR_AMOUNT,
          rows.reduce((n, e) => n + e.minor, 0),
        );
  };
  return { tipMinor: sum('tip'), serviceMinor: sum('service'), discountMinor: sum('discount') };
}

/**
 * B2: a row that prints a price before and after its discounts (`£49.00 £25.00`), with discount
 * rows under it that add up to the gap: its line is the price before them, and neither amount
 * is a second reading to choose from.
 */
function withWasPrices(lines: readonly LayoutLine[]): LayoutLine[] {
  return lines.map((line, i) => {
    const was = line.altLineMinor;
    if (was === null || line.lineMinor <= 0 || was <= line.lineMinor) return line;
    let off = 0;
    for (let k = i + 1; k < lines.length && at(lines, k).lineMinor < 0; k += 1)
      off -= at(lines, k).lineMinor;
    return off === was - line.lineMinor ? { ...line, lineMinor: was, altLineMinor: null } : line;
  });
}

type Source = readonly { box: OcrBox | null }[];
type Size = { width: number; height: number };

function joinedBox(indexes: readonly number[], source: Source, size: Size): NormBox | null {
  let box: NormBox | null = null;
  for (const i of indexes) {
    const b = source[i]?.box ?? null;
    const norm = b === null ? null : normaliseBox(b, size.width, size.height);
    if (norm !== null) box = box === null ? norm : unionBox(box, norm);
  }
  return box;
}

/** D11: totals with tax that the printed parts give, before tax plus tax and the group grosses. */
function confirmedTotals(totals: LayoutTotals): number[] {
  const out: number[] = [];
  const groups = totals.taxGroups;
  const sum = (pick: (g: LayoutTaxGroup) => number | null): number | null =>
    groups.every((g) => pick(g) !== null) ? groups.reduce((a, g) => a + (pick(g) ?? 0), 0) : null;
  const tax = totals.taxMinor ?? (groups.length > 0 ? sum((g) => g.taxMinor) : null);
  if (totals.totalExclMinor !== null && tax !== null) out.push(totals.totalExclMinor + tax);
  const gross = groups.length > 0 ? sum((g) => g.grossMinor) : null;
  if (gross !== null) out.push(gross);
  return out;
}

/**
 * Reads one photo of a receipt: the item and coupon lines (a coupon is linked to the item above
 * it) and the totals block. Throws ReceiptError `RECEIPT_CURRENCY_UNKNOWN` for an unknown currency.
 */
export function readReceiptLayout(
  input: OcrPage | string,
  options: ReceiptTextOptions,
  page = 0,
): ReceiptLayoutPage {
  if (!isCurrencyCode(options.currency)) {
    throw new ReceiptError('RECEIPT_CURRENCY_UNKNOWN', `unknown currency ${options.currency}`);
  }
  const source = readSource(input).lines;
  const rows = buildRows(source);
  const size = pictureSize(input);
  const placeOf = (indexes: readonly number[]): LinePlace | null => {
    const box = size === null ? null : joinedBox(indexes, source, size);
    return box === null ? null : { page, box };
  };
  const cx = { exponent: currencyExponent(options.currency), lex: lexiconOf(options.locale) };
  const walker = new LayoutWalker(rows, cx, page, placeOf).walk();
  const totals: MutableTotals = { ...walker.totals, ...extraTotals(walker) };
  // D8: a "subtotal" equal to the total on a receipt with tax is a total with the tax in it.
  if (
    totals.totalExclMinor !== null &&
    totals.totalExclMinor === totals.totalMinor &&
    (totals.taxMinor ?? 0) > 0
  ) {
    totals.totalExclMinor = null;
  }
  // D11: a total read with a gap inside its number is kept when the printed parts confirm it.
  const confirmed = confirmedTotals(totals);
  const better = (split: number | null, read: number | null): split is number =>
    split !== null && confirmed.includes(split) && !confirmed.includes(read ?? -1);
  if (better(walker.totalSplit, totals.totalMinor)) totals.totalMinor = walker.totalSplit;
  if (better(walker.paymentSplit, totals.paymentMinor)) totals.paymentMinor = walker.paymentSplit;
  return {
    lines: withWasPrices(walker.lines),
    totals,
    hasEnd: walker.hasEnd,
    unread: walker.unread,
    currencies: walker.currencies,
    aspect: size === null ? null : size.height / size.width,
    totalsEnd: totalsEndOf(rows, source, walker, totals.totalMinor, size),
  };
}

function pictureSize(input: OcrPage | string): Size | null {
  if (typeof input !== 'object' || input === null) return null;
  const { width, height } = input;
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width, height }
    : null;
}

/** The height a row's OCR lines cover, in picture pixels. Null when no line has a box. */
function rowSpan(row: Row | undefined, source: Source): Span | null {
  const boxes = (row?.lines ?? []).flatMap((i) => source[i]?.box ?? []);
  if (boxes.length === 0) return null;
  return { y0: Math.min(...boxes.map((b) => b.y0)), y1: Math.max(...boxes.map((b) => b.y1)) };
}

function sameHeight(a: Span, b: Span): boolean {
  const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const taller = Math.max(a.y1 - a.y0, b.y1 - b.y0);
  return taller > 0 && shared >= taller * SAME_LINE_SHARE;
}

/** Rows that belong to the totals block when they come right under the total. */
const TOTALS_BLOCK: ReadonlySet<LayoutRow['t']> = new Set([
  'total',
  'excl',
  'tax',
  'taxhead',
  'taxrow',
  'count',
  'savings',
]);

/**
 * 04 Algorithms 3.12: the bottom of the totals block, normalised: the first row that printed the
 * total and the totals rows right under it.
 */
function totalsEndOf(
  rows: readonly Row[],
  source: Source,
  walker: LayoutWalker,
  total: number | null,
  size: Size | null,
): number | null {
  const first = walker.totalRows.find((t) => t.minor === total);
  if (size === null || total === null || first === undefined) return null;
  let last = first.row;
  // A printed line the reader cut into pieces gives several rows on one height (`TOTAL NUMBER
  // ITEMS` and `R OF SOLD = 6`): it is in the block when one of its pieces is.
  while (last + 1 < rows.length) {
    const top = rowSpan(rows[last + 1], source);
    let end = last + 1;
    for (; top !== null && end + 1 < rows.length; end += 1) {
      const next = rowSpan(rows[end + 1], source);
      if (next === null || !sameHeight(top, next)) break;
    }
    if (!walker.kinds.slice(last + 1, end + 1).some((kind) => TOTALS_BLOCK.has(kind))) break;
    last = end;
  }
  let bottom: number | null = null;
  for (let r = first.row; r <= last; r += 1) {
    const box = joinedBox(rows[r]?.lines ?? [], source, size);
    if (box !== null) bottom = Math.max(bottom ?? box.y1, box.y1);
  }
  return bottom;
}
