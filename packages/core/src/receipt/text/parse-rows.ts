import { MAX_MINOR_AMOUNT } from '@balance/schema';
import { trailingAmount, type TextAmount } from './amount';
import type { PreparedLocale, RowFacts } from './analyze';
import { cleanName } from './clean';
import type { RowKeyword } from './locale';
import type { Row } from './rows';
import { splitWords } from './words';

/*
 * The row walk of the receipt text parser (04 Algorithms section 3.10): reads the rows in order
 * with a small state machine and collects items and extra rows (tax, tip, total, ...). parse.ts
 * then adds them up.
 */

/** Most rows of a wrapped item name above its price row. */
const MAX_NAME_ROWS = 3;

/** An item while the rows are read. `line` is signed: a negative line becomes a discount. */
export interface WorkItem {
  name: string;
  quantity: number;
  unit: number | null;
  line: number;
  lines: number[];
  confidence: number | null;
  corrected: boolean;
  row: number;
}

/** An extra row (tax, tip, total, ...). */
export interface Extra {
  readonly kind: RowKeyword;
  readonly minor: number;
  readonly order: number;
  readonly lines: readonly number[];
  readonly confidence: number | null;
  readonly corrected: boolean;
  readonly included: boolean;
  readonly code: string | null;
  /** The printed words of the row before its amount. */
  readonly label: string;
}

/** What the row walk found. */
export interface RowWalk {
  readonly items: WorkItem[];
  readonly extras: Extra[];
  /** Input lines of rows that were not read. */
  readonly unparsed: number[];
  /** Currency codes printed with the item amounts. */
  readonly codes: string[];
  /** VAT of a VAT summary table, 0 when none. */
  readonly tableVat: number;
  readonly tableSeen: boolean;
}

type Shape = RowFacts['shape'];
type ShapeOf<T extends Shape['t']> = Extract<Shape, { t: T }>;

export function lowest(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

/** Adds two amounts in the money range, or returns null when the sum leaves it. */
export function addMinor(a: number, b: number): number | null {
  const sum = a + b;
  return Math.abs(sum) <= MAX_MINOR_AMOUNT ? sum : null;
}

function aligned(a: Row, b: Row): boolean {
  if (a.x0 === null || b.x0 === null || a.height === null || b.height === null) return false;
  return Math.abs(a.x0 - b.x0) <= Math.max(a.height, b.height);
}

/**
 * A shop name or a heading is often all capitals, while the item under it is not ("CORNER CAFE",
 * then "Latte 3.50"). A wrapped item name keeps one style. So an all capitals row above a row
 * with lower case letters is not the start of that item name.
 */
function headingAbove(above: string, item: string): boolean {
  const lower = (text: string): boolean => text !== text.toUpperCase();
  return !lower(above) && lower(item);
}

function indented(child: Row, parent: Row): boolean {
  if (child.x0 === null || parent.x0 === null || parent.height === null) return false;
  return child.x0 - parent.x0 > parent.height / 2;
}

function startsLower(text: string): boolean {
  const first = text[0];
  return first !== undefined && first >= 'a' && first <= 'z';
}

/** The names of name rows, joined with spaces. */
function joinNames(rowIndexes: readonly number[], facts: readonly RowFacts[]): string {
  const parts: string[] = [];
  for (const r of rowIndexes) {
    const shape = facts[r]?.shape;
    if (shape?.t === 'name' && shape.name !== '') parts.push(shape.name);
  }
  return cleanName(parts.join(' '));
}

/** The VAT of a VAT summary row: with net, VAT, and gross, the VAT is the smaller addend. */
function tableRowVat(f: RowFacts): number | null {
  if (f.folded.includes('total')) return null;
  const n = f.amounts.length;
  if (n < 3) return null;
  const a = f.amounts[n - 3] ?? -1;
  const b = f.amounts[n - 2] ?? -1;
  const c = f.amounts[n - 1] ?? -1;
  if (a < 0 || b < 0 || c < 0) return null;
  if (a + b === c) return Math.min(a, b);
  if (a + c === b) return Math.min(a, c);
  return null;
}

/** Reads the rows of a receipt in order (R1 to R8). */
export class RowWalker {
  private readonly items: WorkItem[] = [];
  private readonly extras: Extra[] = [];
  private readonly unparsed: number[] = [];
  private readonly codes: string[] = [];

  private pendingNames: number[] = [];
  private pendingKeyword: { kind: RowKeyword; included: boolean; row: number } | null = null;
  private pendingQuantity: { quantity: number; unit: number; product: number; row: number } | null =
    null;
  private keyword: { kind: RowKeyword; included: boolean; row: number } | null = null;
  private quantityAbove: { quantity: number; unit: number; product: number; row: number } | null =
    null;
  private inTable = false;
  private inSuggest = false;
  private closed = false;
  private header = false;
  private lastItemRow = -2;
  private discountSeen = false;
  private tableVat = 0;
  private tableSeen = false;

  constructor(
    private readonly rows: readonly Row[],
    private readonly facts: readonly RowFacts[],
    private readonly exponent: number,
    private readonly locale: PreparedLocale,
  ) {}

  walk(): RowWalk {
    for (let r = 0; r < this.rows.length; r += 1) r += this.readRow(r);
    this.flushNames();
    return {
      items: this.items,
      extras: this.extras,
      unparsed: this.unparsed,
      codes: this.codes,
      tableVat: this.tableVat,
      tableSeen: this.tableSeen,
    };
  }

  /** Reads row `r`. Returns how many rows after it were read with it. */
  private readRow(r: number): number {
    const f = this.facts[r] as RowFacts;
    this.keyword = this.pendingKeyword;
    this.pendingKeyword = null;
    this.quantityAbove = this.pendingQuantity;
    this.pendingQuantity = null;
    if (this.readContext(f)) return 0;
    const shape = f.shape;
    switch (shape.t) {
      case 'sep':
      case 'pct':
        this.flushNames();
        return 0;
      case 'colhead':
        this.flushNames();
        this.header = true;
        return 0;
      case 'kw':
        this.keywordRow(r, shape);
        return 0;
      case 'price':
        return this.priceRow(r, shape);
      case 'name':
        this.nameRow(r, shape);
        return 0;
      case 'item':
        this.itemRow(r, shape);
        return 0;
      case 'qty':
      case 'weight':
        this.quantityRow(r, shape);
        return 0;
      default:
        return 0;
    }
  }

  /** Blank rows, the VAT table (R8) and suggested tips (R6). True when the row is done. */
  private readContext(f: RowFacts): boolean {
    const shape = f.shape;
    if (shape.t === 'blank') {
      this.flushNames();
      return true;
    }
    if (shape.t === 'vathead') {
      this.flushNames();
      this.inTable = true;
      this.tableSeen = true;
      if (this.items.length > 0) this.closed = true;
      return true;
    }
    if (this.inTable || (f.percent && f.amounts.length >= 3)) {
      if (f.amounts.length >= 2 || (f.percent && f.amounts.length >= 1)) {
        this.flushNames();
        this.inTable = true;
        this.tableRow(f);
        return true;
      }
      this.inTable = false;
    }
    if (this.inSuggest) {
      if (f.percent) return true;
      this.inSuggest = false;
    }
    return false;
  }

  private markUnparsed(r: number): void {
    for (const line of this.rows[r]?.lines ?? []) this.unparsed.push(line);
  }

  /** Name rows that found no price: header text before the items, else unparsed. */
  private flushNames(): void {
    if (this.items.length > 0 && !this.closed)
      for (const r of this.pendingNames) this.markUnparsed(r);
    this.pendingNames = [];
  }

  /** Marks the name rows as unparsed, once there are items. */
  private dropNames(rowIndexes: readonly number[]): void {
    for (const n of rowIndexes) if (this.items.length > 0) this.markUnparsed(n);
  }

  private rowsInfo(rowIndexes: readonly number[]): { lines: number[]; confidence: number | null } {
    const lines: number[] = [];
    let confidence: number | null = null;
    for (const r of rowIndexes) {
      const row = this.rows[r];
      if (row === undefined) continue;
      lines.push(...row.lines);
      confidence = lowest(confidence, row.confidence);
    }
    return { lines, confidence };
  }

  private addItem(
    name: string,
    quantity: number,
    unit: number | null,
    amount: TextAmount,
    rowIndexes: readonly number[],
    at: number,
  ): void {
    const info = this.rowsInfo(rowIndexes);
    this.items.push({
      name,
      quantity,
      unit,
      line: amount.minor,
      lines: info.lines,
      confidence: info.confidence,
      corrected: amount.corrected,
      row: at,
    });
    if (amount.code !== null) this.codes.push(amount.code);
    this.lastItemRow = at;
  }

  /** Adds row `r` to the last item: the rest of its name, its quantity or its weight. */
  private extendLast(last: WorkItem, r: number): void {
    const row = this.rows[r] as Row;
    last.lines.push(...row.lines);
    last.confidence = lowest(last.confidence, row.confidence);
    this.lastItemRow = r;
  }

  /** The keyword of an extra row, or null when the row does not count. */
  private extraKind(kind: RowKeyword): RowKeyword | null {
    if (kind === 'info' || kind === 'noise' || kind === 'suggest') return null;
    // D1: a total printed above the items (a digital receipt's summary) does not close the list.
    if (kind === 'payment' || (kind === 'total' && this.items.length > 0)) this.closed = true;
    if (kind === 'payment') return null;
    if (kind === 'discount_summary') {
      if (this.discountSeen) return null;
      this.discountSeen = true;
      return 'discount';
    }
    if (kind === 'discount') this.discountSeen = true;
    return kind;
  }

  private addKeyword(
    kind: RowKeyword,
    amount: TextAmount,
    included: boolean,
    rowIndexes: readonly number[],
    order: number,
  ): void {
    const effective = this.extraKind(kind);
    if (effective === null) return;
    const info = this.rowsInfo(rowIndexes);
    const words = splitWords(this.rows[rowIndexes[0] ?? -1]?.text ?? '');
    const at =
      trailingAmount(words, this.exponent, this.locale.table.decimalMarks)?.start ?? words.length;
    this.extras.push({
      label: words.slice(0, at).join(' '),
      kind: effective,
      minor: amount.minor,
      order,
      lines: info.lines,
      confidence: info.confidence,
      corrected: amount.corrected,
      included,
      code: amount.code,
    });
  }

  private tableRow(f: RowFacts): void {
    this.tableSeen = true;
    if (this.items.length > 0) this.closed = true;
    const vat = tableRowVat(f);
    if (vat !== null) this.tableVat = addMinor(this.tableVat, vat) ?? this.tableVat;
  }

  private keywordRow(r: number, shape: ShapeOf<'kw'>): void {
    this.flushNames();
    if (shape.kw === 'suggest') this.inSuggest = true;
    else if (shape.amount === null) {
      this.pendingKeyword = { kind: shape.kw, included: shape.included, row: r };
    } else this.addKeyword(shape.kw, shape.amount, shape.included, [r], r);
  }

  private priceRow(r: number, shape: ShapeOf<'price'>): number {
    const keyword = this.keyword;
    if (keyword !== null) {
      // R5: a keyword row and its amount on the next row (`TOTAL` / `36.00`).
      this.addKeyword(keyword.kind, shape.amount, keyword.included, [keyword.row, r], r);
      return 0;
    }
    if (this.pendingNames.length > 0 && !this.closed) return this.namesThenPrices(r, shape);
    this.flushNames();
    if (this.closed) return 0;
    if (shape.amount.minor < 0 && this.items.length > 0) {
      // A discount amount under an item, with no text.
      this.addItem('', 1, null, shape.amount, [r], r);
    } else if (this.items.length > 0) this.markUnparsed(r);
    return 0;
  }

  /** The number of price rows from row `r` on. */
  private priceRun(r: number): number {
    let m = 0;
    while (r + m < this.rows.length && this.facts[r + m]?.shape.t === 'price') m += 1;
    return m;
  }

  /** Pairs name rows with price rows in order: `names[i]` with row `r + i`. */
  private pairNames(names: readonly number[], r: number): void {
    names.forEach((nameRow, i) => {
      const next = this.facts[r + i]?.shape;
      const nameShape = this.facts[nameRow]?.shape;
      if (next?.t !== 'price' || nameShape?.t !== 'name') return;
      this.addItem(nameShape.name, 1, null, next.amount, [nameRow, r + i], r + i);
    });
  }

  /** R2: names and prices in two runs (split columns read one after the other). */
  private namesThenPrices(r: number, shape: ShapeOf<'price'>): number {
    const m = this.priceRun(r);
    const names = this.pendingNames;
    this.pendingNames = [];
    if (m === names.length) {
      this.pairNames(names, r);
      return m - 1;
    }
    if (m === 1) {
      this.wrappedNameAbovePrice(r, shape, names);
      return 0;
    }
    const k = Math.min(names.length, m);
    this.dropNames(names.slice(0, names.length - k));
    this.pairNames(names.slice(names.length - k), r);
    for (let i = k; i < m; i += 1) if (this.items.length > 0) this.markUnparsed(r + i);
    return m - 1;
  }

  /** One price row under name rows: the rows of one wrapped name. */
  private wrappedNameAbovePrice(r: number, shape: ShapeOf<'price'>, names: number[]): void {
    const row = this.rows[r] as Row;
    const joinable =
      this.header ||
      this.items.length > 0 ||
      names.every((n) => this.facts[n]?.shape.t === 'name' && aligned(this.rows[n] as Row, row));
    const take = joinable ? Math.min(names.length, MAX_NAME_ROWS) : 1;
    this.dropNames(names.slice(0, names.length - take));
    const used = names.slice(names.length - take);
    this.addItem(joinNames(used, this.facts), 1, null, shape.amount, [...used, r], r);
  }

  private nameRow(r: number, shape: ShapeOf<'name'>): void {
    if (shape.noise) {
      this.flushNames();
      return;
    }
    const last = this.items[this.items.length - 1];
    if (last !== undefined && this.continuesItem(r, shape, last)) {
      // R2: a modifier or the rest of a wrapped name under its item.
      last.name = cleanName(`${last.name} ${shape.name}`);
      this.extendLast(last, r);
      return;
    }
    this.pendingNames.push(r);
  }

  /** The name row `r` goes on with the item just above it. */
  private continuesItem(r: number, shape: ShapeOf<'name'>, last: WorkItem): boolean {
    const lastRow = this.rows[last.row];
    if (this.lastItemRow !== r - 1 || this.closed || lastRow === undefined) return false;
    return shape.modifier || shape.lowerStart || indented(this.rows[r] as Row, lastRow);
  }

  private itemRow(r: number, shape: ShapeOf<'item'>): void {
    if (this.closed) {
      this.flushNames();
      this.markUnparsed(r);
      return;
    }
    const used: number[] = [];
    const name = this.itemName(r, shape, used);
    this.flushNames();
    let quantity = shape.quantity;
    let unit = shape.unit;
    const above = this.quantityAbove;
    if (
      above !== null &&
      quantity === 1 &&
      above.row === r - 1 &&
      above.product === shape.amount.minor
    ) {
      // R3: `2 x 1.50` on the row above its item.
      quantity = above.quantity;
      unit = above.unit;
      used.push(above.row);
    }
    this.addItem(name, quantity, unit, shape.amount, [...used, r], r);
  }

  /**
   * R2: a name that wraps onto the price row. In the item list (or under a column header) up to 2
   * rows join. Before it, only the row just above joins, when its box lines up or the price row
   * goes on in lower case. Adds the joined rows to `used`.
   */
  private itemName(r: number, shape: ShapeOf<'item'>, used: number[]): string {
    if (this.pendingNames.length === 0) return shape.name;
    const lastName = this.pendingNames[this.pendingNames.length - 1] as number;
    const above = this.rows[lastName] as Row;
    const inList = this.header || this.items.length > 0;
    const joinable =
      inList ||
      (aligned(above, this.rows[r] as Row) && !headingAbove(above.text, shape.name)) ||
      (startsLower(shape.name) && lastName === r - 1);
    if (!joinable) return shape.name;
    const take = inList ? Math.min(this.pendingNames.length, MAX_NAME_ROWS - 1) : 1;
    used.push(...this.pendingNames.slice(this.pendingNames.length - take));
    this.pendingNames = this.pendingNames.slice(0, this.pendingNames.length - take);
    return cleanName(`${joinNames(used, this.facts)} ${shape.name}`);
  }

  private quantityRow(r: number, shape: ShapeOf<'qty'> | ShapeOf<'weight'>): void {
    if (this.closed) {
      this.flushNames();
      return;
    }
    const quantity = shape.t === 'qty' ? shape.quantity : 1;
    const unit = shape.t === 'qty' ? shape.unit : null;
    if (this.pendingNames.length > 0) {
      this.namesThenQuantity(r, shape, quantity, unit);
      return;
    }
    if (this.quantityOfLast(r, shape, quantity, unit)) return;
    if (shape.t === 'qty' && !shape.printed) {
      this.pendingQuantity = { quantity, unit: shape.unit, product: shape.amount.minor, row: r };
      return;
    }
    if (shape.printed) {
      // A quantity row with a total and no name: an item without a name.
      this.addItem('', quantity, unit, shape.amount, [r], r);
      return;
    }
    if (this.items.length > 0) this.markUnparsed(r);
  }

  /** R3, R4: the quantity or weight of the item above. True when the row was used. */
  private quantityOfLast(
    r: number,
    shape: ShapeOf<'qty'> | ShapeOf<'weight'>,
    quantity: number,
    unit: number | null,
  ): boolean {
    const last = this.items[this.items.length - 1];
    if (last === undefined || this.lastItemRow !== r - 1 || last.line !== shape.amount.minor) {
      return false;
    }
    if (shape.t === 'qty' && last.quantity === 1) {
      last.quantity = quantity;
      last.unit = unit !== null && unit * quantity === last.line ? unit : null;
    }
    this.extendLast(last, r);
    return true;
  }

  /** R3: the name row, then `2 x 3.50  7.00` under it. */
  private namesThenQuantity(
    r: number,
    shape: ShapeOf<'qty'> | ShapeOf<'weight'>,
    quantity: number,
    unit: number | null,
  ): void {
    const take = Math.min(this.pendingNames.length, MAX_NAME_ROWS);
    const used = this.pendingNames.slice(this.pendingNames.length - take);
    this.pendingNames = this.pendingNames.slice(0, this.pendingNames.length - take);
    this.flushNames();
    const lineUnit = unit !== null && unit * quantity === shape.amount.minor ? unit : null;
    this.addItem(joinNames(used, this.facts), quantity, lineUnit, shape.amount, [...used, r], r);
  }
}
