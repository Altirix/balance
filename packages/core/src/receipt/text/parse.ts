import {
  MAX_MINOR_AMOUNT,
  SCAN_MAX_ITEMS,
  SCAN_MAX_WARNINGS,
  SCAN_TEXT_LOW_CONFIDENCE,
  ScanDraft,
  type ScanDraftItem,
} from '@balance/schema';
import { currencyExponent, isCurrencyCode } from '../../money/currency';
import { ReceiptError } from '../errors';
import { trailingAmount, type TextAmount } from './amount';
import { analyzeRow, prepareLocale, type RowFacts } from './analyze';
import { cleanName } from './clean';
import { readReceiptLayout } from './layout';
import { localeTable, type RowKeyword } from './locale';
import { positionFromOcrLines } from './position';
import { buildRows, readSource, type Row } from './rows';
import { splitWords } from './words';
import type {
  OcrPage,
  ReceiptTextConfidence,
  ReceiptTextOptions,
  ReceiptTextResult,
  ReceiptTextWarning,
} from './types';

/*
 * Receipt text parser (D33, 04 Algorithms section 3.10). Pure: no I/O, no clock, no random.
 * Input: the lines that an OCR engine read on the device, or plain text. Output: the same draft
 * shape as the server scan, with warnings and a confidence summary. Never throws on any text.
 *
 * Steps: read and cap the input, build visual rows (boxes or text order), read each row on its
 * own (analyze.ts), then walk the rows in order with a small state machine (this file), then the
 * sum check of the server.
 */

/** Most rows of a wrapped item name above its price row. */
const MAX_NAME_ROWS = 3;

/** An item while the rows are read. `line` is signed: a negative line becomes a discount. */
interface WorkItem {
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
interface Extra {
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

function lowest(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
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

/** Adds two amounts in the money range, or returns null when the sum leaves it. */
function addMinor(a: number, b: number): number | null {
  const sum = a + b;
  return Math.abs(sum) <= MAX_MINOR_AMOUNT ? sum : null;
}

/** Whole mean of the confidences, or null. */
function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return Math.round(sum / values.length);
}

/**
 * Reads a receipt from OCR text (D33). `input` is an OCR page (lines with an optional confidence
 * and box) or plain text (split on line breaks). Returns the draft in the shape of the server
 * scan draft, warnings, a confidence summary, and the input lines of each item.
 *
 * Throws ReceiptError `RECEIPT_CURRENCY_UNKNOWN` only for an unknown `options.currency`: that is
 * a bug of the caller, not bad text. Any text, of any length, gives a result.
 */
export function parseReceiptText(
  input: OcrPage | string,
  options: ReceiptTextOptions,
): ReceiptTextResult {
  if (!isCurrencyCode(options.currency)) {
    throw new ReceiptError('RECEIPT_CURRENCY_UNKNOWN', `unknown currency ${options.currency}`);
  }
  const currency = options.currency;
  const exponent = currencyExponent(currency);
  const locale = prepareLocale(localeTable(options.locale));
  const source = readSource(input);
  const rows = buildRows(source.lines);
  const facts: RowFacts[] = rows.map((row) => analyzeRow(row.text, exponent, locale));

  const warnings: ReceiptTextWarning[] = [];
  const items: WorkItem[] = [];
  const extras: Extra[] = [];
  const unparsed: number[] = [];
  const amountLines: { line: number; confidence: number | null }[] = [];
  /** Currency codes printed with the amounts that were used. */
  const codes: string[] = [];

  let pendingNames: number[] = [];
  let pendingKeyword: { kind: RowKeyword; included: boolean; row: number } | null = null;
  let pendingQuantity: { quantity: number; unit: number; product: number; row: number } | null =
    null;
  let inTable = false;
  let inSuggest = false;
  let closed = false;
  let header = false;
  let lastItemRow = -2;
  let discountSeen = false;
  let tableVat = 0;
  let tableSeen = false;

  const markUnparsed = (r: number): void => {
    for (const line of rows[r]?.lines ?? []) unparsed.push(line);
  };

  /** Name rows that found no price: header text before the items, else unparsed. */
  const flushNames = (): void => {
    if (items.length > 0 && !closed) for (const r of pendingNames) markUnparsed(r);
    pendingNames = [];
  };

  const rowsInfo = (rowIndexes: readonly number[]) => {
    const lines: number[] = [];
    let confidence: number | null = null;
    for (const r of rowIndexes) {
      const row = rows[r];
      if (row === undefined) continue;
      lines.push(...row.lines);
      confidence = lowest(confidence, row.confidence);
    }
    return { lines, confidence };
  };

  const addItem = (
    name: string,
    quantity: number,
    unit: number | null,
    amount: TextAmount,
    rowIndexes: readonly number[],
    at: number,
  ): void => {
    const info = rowsInfo(rowIndexes);
    items.push({
      name,
      quantity,
      unit,
      line: amount.minor,
      lines: info.lines,
      confidence: info.confidence,
      corrected: amount.corrected,
      row: at,
    });
    if (amount.code !== null) codes.push(amount.code);
    lastItemRow = at;
  };

  const addKeyword = (
    kind: RowKeyword,
    amount: TextAmount,
    included: boolean,
    rowIndexes: readonly number[],
    order: number,
  ): void => {
    if (kind === 'info' || kind === 'noise' || kind === 'suggest') return;
    // D1: a total printed above the items (a digital receipt's summary) does not close the list.
    if (kind === 'payment' || (kind === 'total' && items.length > 0)) closed = true;
    if (kind === 'payment') return;
    let effective: RowKeyword = kind;
    if (kind === 'discount_summary') {
      if (discountSeen) return;
      effective = 'discount';
    }
    if (effective === 'discount') discountSeen = true;
    const info = rowsInfo(rowIndexes);
    const words = splitWords(rows[rowIndexes[0] ?? -1]?.text ?? '');
    const at = trailingAmount(words, exponent, locale.table.decimalMarks)?.start ?? words.length;
    extras.push({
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
  };

  /** VAT summary row: with net, VAT, and gross, the VAT is the smaller addend. */
  const tableRow = (f: RowFacts): void => {
    tableSeen = true;
    if (items.length > 0) closed = true;
    if (f.folded.includes('total')) return;
    const n = f.amounts.length;
    if (n < 3) return;
    const a = f.amounts[n - 3] ?? -1;
    const b = f.amounts[n - 2] ?? -1;
    const c = f.amounts[n - 1] ?? -1;
    if (a < 0 || b < 0 || c < 0) return;
    let vat: number | null = null;
    if (a + b === c) vat = Math.min(a, b);
    else if (a + c === b) vat = Math.min(a, c);
    if (vat !== null) tableVat = addMinor(tableVat, vat) ?? tableVat;
  };

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r] as Row;
    const f = facts[r] as RowFacts;
    const shape = f.shape;
    const keyword = pendingKeyword;
    pendingKeyword = null;
    const quantityAbove = pendingQuantity;
    pendingQuantity = null;

    if (shape.t === 'blank') {
      flushNames();
      continue;
    }
    // R8: VAT summary table.
    if (shape.t === 'vathead') {
      flushNames();
      inTable = true;
      tableSeen = true;
      if (items.length > 0) closed = true;
      continue;
    }
    if (inTable || (f.percent && f.amounts.length >= 3)) {
      if (f.amounts.length >= 2 || (f.percent && f.amounts.length >= 1)) {
        flushNames();
        inTable = true;
        tableRow(f);
        continue;
      }
      inTable = false;
    }
    // R6: suggested tips are not part of the bill.
    if (inSuggest) {
      if (f.percent) continue;
      inSuggest = false;
    }

    switch (shape.t) {
      case 'sep':
      case 'pct':
        flushNames();
        break;
      case 'colhead':
        flushNames();
        header = true;
        break;
      case 'kw': {
        flushNames();
        if (shape.kw === 'suggest') inSuggest = true;
        else if (shape.amount === null) {
          pendingKeyword = { kind: shape.kw, included: shape.included, row: r };
        } else addKeyword(shape.kw, shape.amount, shape.included, [r], r);
        break;
      }
      case 'price': {
        if (keyword !== null) {
          // R5: a keyword row and its amount on the next row (`TOTAL` / `36.00`).
          addKeyword(keyword.kind, shape.amount, keyword.included, [keyword.row, r], r);
          break;
        }
        if (pendingNames.length > 0 && !closed) {
          // R2: names and prices in two runs (split columns read one after the other).
          let m = 0;
          while (r + m < rows.length) {
            const next = facts[r + m]?.shape;
            if (next === undefined || next.t !== 'price') break;
            m += 1;
          }
          const names = pendingNames;
          pendingNames = [];
          if (m === names.length) {
            for (let k = 0; k < m; k += 1) {
              const nameRow = names[k] as number;
              const next = facts[r + k]?.shape;
              const nameShape = facts[nameRow]?.shape;
              if (next?.t !== 'price' || nameShape?.t !== 'name') continue;
              addItem(nameShape.name, 1, null, next.amount, [nameRow, r + k], r + k);
            }
            r += m - 1;
            break;
          }
          if (m === 1) {
            const joinable =
              header ||
              items.length > 0 ||
              names.every((n) => facts[n]?.shape.t === 'name' && aligned(rows[n] as Row, row));
            const take = joinable ? Math.min(names.length, MAX_NAME_ROWS) : 1;
            for (const n of names.slice(0, names.length - take)) {
              if (items.length > 0) markUnparsed(n);
            }
            const used = names.slice(names.length - take);
            const name = joinNames(used, facts);
            addItem(name, 1, null, shape.amount, [...used, r], r);
            break;
          }
          const k = Math.min(names.length, m);
          for (const n of names.slice(0, names.length - k)) {
            if (items.length > 0) markUnparsed(n);
          }
          const used = names.slice(names.length - k);
          for (let i = 0; i < k; i += 1) {
            const nameRow = used[i] as number;
            const next = facts[r + i]?.shape;
            const nameShape = facts[nameRow]?.shape;
            if (next?.t !== 'price' || nameShape?.t !== 'name') continue;
            addItem(nameShape.name, 1, null, next.amount, [nameRow, r + i], r + i);
          }
          for (let i = k; i < m; i += 1) if (items.length > 0) markUnparsed(r + i);
          r += m - 1;
          break;
        }
        flushNames();
        if (closed) break;
        if (shape.amount.minor < 0 && items.length > 0) {
          // A discount amount under an item, with no text.
          addItem('', 1, null, shape.amount, [r], r);
        } else if (items.length > 0) markUnparsed(r);
        break;
      }
      case 'name': {
        if (shape.noise) {
          flushNames();
          break;
        }
        const last = items[items.length - 1];
        const lastRow = last === undefined ? undefined : rows[last.row];
        const follows = last !== undefined && lastItemRow === r - 1 && !closed;
        if (
          follows &&
          lastRow !== undefined &&
          (shape.modifier || shape.lowerStart || indented(row, lastRow))
        ) {
          // R2: a modifier or the rest of a wrapped name under its item.
          last.name = cleanName(`${last.name} ${shape.name}`);
          last.lines.push(...row.lines);
          last.confidence = lowest(last.confidence, row.confidence);
          lastItemRow = r;
          break;
        }
        pendingNames.push(r);
        break;
      }
      case 'item': {
        if (closed) {
          flushNames();
          markUnparsed(r);
          break;
        }
        let name = shape.name;
        const used: number[] = [];
        if (pendingNames.length > 0) {
          // R2: a name that wraps onto the price row.
          // In the item list (or under a column header) up to 2 rows join. Before it, only the
          // row just above joins, when its box lines up or the price row goes on in lower case.
          const lastName = pendingNames[pendingNames.length - 1] as number;
          const inList = header || items.length > 0;
          const joinable =
            inList ||
            (aligned(rows[lastName] as Row, row) &&
              !headingAbove((rows[lastName] as Row).text, shape.name)) ||
            (shape.name[0] !== undefined &&
              shape.name[0] >= 'a' &&
              shape.name[0] <= 'z' &&
              lastName === r - 1);
          if (joinable) {
            const take = inList ? Math.min(pendingNames.length, MAX_NAME_ROWS - 1) : 1;
            used.push(...pendingNames.slice(pendingNames.length - take));
            pendingNames = pendingNames.slice(0, pendingNames.length - take);
            name = cleanName(`${joinNames(used, facts)} ${name}`);
          }
        }
        flushNames();
        let quantity = shape.quantity;
        let unit = shape.unit;
        if (
          quantityAbove !== null &&
          quantity === 1 &&
          quantityAbove.row === r - 1 &&
          quantityAbove.product === shape.amount.minor
        ) {
          // R3: `2 x 1.50` on the row above its item.
          quantity = quantityAbove.quantity;
          unit = quantityAbove.unit;
          used.push(quantityAbove.row);
        }
        addItem(name, quantity, unit, shape.amount, [...used, r], r);
        break;
      }
      case 'qty':
      case 'weight': {
        if (closed) {
          flushNames();
          break;
        }
        const quantity = shape.t === 'qty' ? shape.quantity : 1;
        const unit = shape.t === 'qty' ? shape.unit : null;
        if (pendingNames.length > 0) {
          // R3: the name row, then `2 x 3.50  7.00` under it.
          const take = Math.min(pendingNames.length, MAX_NAME_ROWS);
          const used = pendingNames.slice(pendingNames.length - take);
          pendingNames = pendingNames.slice(0, pendingNames.length - take);
          flushNames();
          const lineUnit = unit !== null && unit * quantity === shape.amount.minor ? unit : null;
          addItem(joinNames(used, facts), quantity, lineUnit, shape.amount, [...used, r], r);
          break;
        }
        const last = items[items.length - 1];
        if (last !== undefined && lastItemRow === r - 1 && last.line === shape.amount.minor) {
          // R3, R4: the quantity or weight of the item above.
          if (shape.t === 'qty' && last.quantity === 1) {
            last.quantity = quantity;
            last.unit = unit !== null && unit * quantity === last.line ? unit : null;
          }
          last.lines.push(...row.lines);
          last.confidence = lowest(last.confidence, row.confidence);
          lastItemRow = r;
          break;
        }
        if (shape.t === 'qty' && !shape.printed) {
          pendingQuantity = {
            quantity,
            unit: shape.unit,
            product: shape.amount.minor,
            row: r,
          };
          break;
        }
        if (shape.printed) {
          // A quantity row with a total and no name: an item without a name.
          addItem('', quantity, unit, shape.amount, [r], r);
          break;
        }
        if (items.length > 0) markUnparsed(r);
        break;
      }
    }
  }
  flushNames();

  // Total: the largest, the last of equals (R5). Extras after it are copies (a card slip).
  let chosen: Extra | null = null;
  for (const e of extras) {
    if (e.kind !== 'total') continue;
    if (e.minor < 0) {
      warnings.push({ code: 'amount_invalid', field: 'total', line: e.lines[0] });
      continue;
    }
    if (chosen === null || e.minor >= chosen.minor) chosen = e;
  }
  // D1: a total above the first item is a summary: the fees and discounts under the items count.
  const firstItemRow = items[0]?.row ?? Number.POSITIVE_INFINITY;
  const cutoff =
    chosen === null || chosen.order < firstItemRow ? Number.POSITIVE_INFINITY : chosen.order;
  // A tax row under the total ("incl. VAT 1.68") counts when no tax row is above it.
  const taxAbove = extras.some((e) => e.kind === 'tax' && e.order <= cutoff);

  let tax = 0;
  let service = 0;
  let tip = 0;
  let discount = 0;
  let subtotal: number | null = null;
  let subtotalOrder = -1;
  let includedHint = false;
  let taxRows = 0;
  const usedExtras: Extra[] = chosen === null ? [] : [chosen];
  for (const e of extras) {
    if (e.kind === 'total') continue;
    if (e.order > cutoff && (e.kind !== 'tax' || taxAbove)) continue;
    if (e.kind === 'subtotal') {
      if (e.minor >= 0) {
        subtotal = e.minor;
        subtotalOrder = e.order;
      }
      usedExtras.push(e);
      continue;
    }
    if (e.kind === 'discount') {
      discount = addMinor(discount, Math.abs(e.minor)) ?? discount;
      usedExtras.push(e);
      continue;
    }
    const field = e.kind === 'tax' ? 'tax' : e.kind === 'tip' ? 'tip' : 'service';
    if (e.minor < 0) {
      warnings.push({ code: 'amount_invalid', field, line: e.lines[0] });
      continue;
    }
    usedExtras.push(e);
    if (e.kind === 'tax') {
      tax = addMinor(tax, e.minor) ?? tax;
      taxRows += 1;
      if (e.included) includedHint = true;
    } else if (e.kind === 'tip') tip = addMinor(tip, e.minor) ?? tip;
    else service = addMinor(service, e.minor) ?? service;
  }
  if (taxRows === 0 && tableVat > 0) {
    // R8: no tax row, but a VAT summary table: its VAT is in the prices.
    tax = tableVat;
    includedHint = true;
  } else if (tableSeen && taxRows > 0) includedHint = true;

  // Items: negative lines become discount (as the server does), then the cap.
  const draftItems: ScanDraftItem[] = [];
  const itemSources: WorkItem[] = [];
  let truncated = false;
  for (const item of items) {
    if (item.line < 0) {
      discount = addMinor(discount, -item.line) ?? discount;
      warnings.push({ code: 'item_negative_as_discount', line: item.lines[0] });
      usedExtras.push({
        label: item.name,
        kind: 'discount',
        minor: item.line,
        order: item.row,
        lines: item.lines,
        confidence: item.confidence,
        corrected: item.corrected,
        included: false,
        code: null,
      });
      continue;
    }
    if (draftItems.length >= SCAN_MAX_ITEMS) {
      truncated = true;
      break;
    }
    const name = cleanName(item.name);
    draftItems.push({
      name,
      quantity: item.quantity,
      unit_minor: item.unit,
      line_minor: item.line,
    });
    itemSources.push(item);
  }
  if (truncated) warnings.push({ code: 'items_truncated' });
  if (draftItems.length === 0 && chosen !== null && chosen.minor > 0) {
    // D5: a receipt with no item lines (a ride, a fee) is one line of its total, named after the
    // printed label of the total, so the draft still splits and checks.
    const label = cleanName(chosen.label);
    draftItems.push({
      name: label === '' ? 'Total' : label,
      quantity: 1,
      unit_minor: null,
      line_minor: Math.max(0, chosen.minor + discount - service - tip),
    });
    itemSources.push({
      name: label,
      quantity: 1,
      unit: null,
      line: chosen.minor,
      lines: [...chosen.lines],
      confidence: chosen.confidence,
      corrected: chosen.corrected,
      row: chosen.order,
    });
  }

  const total = chosen === null ? null : chosen.minor;
  const itemSum = draftItems.reduce((n, item) => n + item.line_minor, 0);
  let taxIncluded: boolean | undefined;
  if (draftItems.length === 0) warnings.push({ code: 'no_items' });
  if (total === null) {
    warnings.push({ code: 'total_missing' });
    if (tax > 0 && includedHint) taxIncluded = true;
  } else {
    const base = itemSum + service + tip - discount;
    if (tax > 0) {
      if (base === total) taxIncluded = true;
      else if (base + tax === total) taxIncluded = false;
      else if (includedHint) taxIncluded = true;
      else if (subtotal !== null && subtotal + service + tip - discount + tax === total) {
        taxIncluded = false;
      }
    }
    const sum = taxIncluded === true ? base : base + tax;
    if (sum !== total) warnings.push({ code: 'total_mismatch', difference_minor: total - sum });
  }
  if (taxIncluded === undefined && tax > 0) warnings.push({ code: 'tax_included_unknown' });
  // Discounts above the subtotal row, which a printed subtotal may already hold.
  let discountAbove = 0;
  for (const e of usedExtras) {
    if (e.kind === 'discount' && e.order < subtotalOrder) discountAbove += Math.abs(e.minor);
  }
  if (
    subtotal !== null &&
    subtotal !== itemSum &&
    subtotal !== itemSum - discount &&
    subtotal !== itemSum - discountAbove
  ) {
    const withTax = taxIncluded === false ? itemSum + tax : itemSum;
    if (subtotal !== withTax) {
      warnings.push({ code: 'subtotal_mismatch', difference_minor: subtotal - itemSum });
    }
  }

  // Currency printed on the receipt.
  for (const e of usedExtras) if (e.code !== null) codes.push(e.code);
  if (codes.some((c) => c !== currency)) warnings.push({ code: 'currency_differs' });

  // Lines to check.
  const lowLines = new Set<number>();
  const checkItems = new Set<number>();
  const checkLines = new Set<number>();
  itemSources.forEach((item, index) => {
    for (const line of item.lines) {
      const confidence = source.lines[line]?.confidence ?? null;
      amountLines.push({ line, confidence });
      if (confidence !== null && confidence < SCAN_TEXT_LOW_CONFIDENCE) {
        lowLines.add(line);
        checkItems.add(index);
        warnings.push({ code: 'low_confidence', index, line });
      }
    }
    if (item.corrected) {
      checkItems.add(index);
      warnings.push({ code: 'amount_corrected', index, line: item.lines[item.lines.length - 1] });
    }
    if (draftItems[index]?.name === '') {
      checkItems.add(index);
      warnings.push({ code: 'item_name_missing', index });
    }
  });
  for (const e of usedExtras) {
    for (const line of e.lines) {
      const confidence = source.lines[line]?.confidence ?? null;
      amountLines.push({ line, confidence });
      if (confidence !== null && confidence < SCAN_TEXT_LOW_CONFIDENCE) {
        lowLines.add(line);
        warnings.push({ code: 'low_confidence', line });
      }
    }
    if (e.corrected) {
      warnings.push({ code: 'amount_corrected', line: e.lines[e.lines.length - 1] });
      for (const line of e.lines) checkLines.add(line);
    }
  }
  for (const line of unparsed) warnings.push({ code: 'line_unparsed', line });
  if (source.truncated) warnings.push({ code: 'input_truncated' });

  for (const index of checkItems) {
    for (const line of itemSources[index]?.lines ?? []) checkLines.add(line);
  }
  for (const line of lowLines) checkLines.add(line);
  for (const line of unparsed) checkLines.add(line);
  const seen = new Set<number>();
  const confidences: number[] = [];
  for (const a of amountLines) {
    if (seen.has(a.line) || a.confidence === null) continue;
    seen.add(a.line);
    confidences.push(a.confidence);
  }
  const ascending = (s: ReadonlySet<number>) => [...s].sort((a, b) => a - b);
  const confidence: ReceiptTextConfidence = {
    mean: meanOf(confidences),
    low_lines: ascending(lowLines),
    check_items: ascending(checkItems),
    check_lines: ascending(checkLines),
  };

  const parsed = ScanDraft.safeParse({
    currency,
    items: draftItems,
    tax_minor: tax,
    ...(taxIncluded === undefined ? {} : { tax_included: taxIncluded }),
    ...(service > 0 ? { service_minor: service } : {}),
    tip_minor: tip,
    discount_minor: discount,
    total_minor: total,
  });
  if (!parsed.success) {
    // No input should get here: every amount was checked above. Fail safe with an empty draft.
    return {
      draft: {
        currency,
        items: [],
        tax_minor: 0,
        tip_minor: 0,
        discount_minor: 0,
        total_minor: null,
      },
      warnings: [{ code: 'no_items' }, { code: 'total_missing' }],
      confidence: { mean: null, low_lines: [], check_items: [], check_lines: [] },
      item_lines: [],
      item_positions: [],
      layout: readReceiptLayout(input, options),
    };
  }
  const itemLines = itemSources.map((item) => [...item.lines].sort((a, b) => a - b));
  const width = typeof input === 'string' ? undefined : input.width;
  const height = typeof input === 'string' ? undefined : input.height;
  const sized = typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0;
  return {
    draft: parsed.data,
    warnings: warnings.slice(0, SCAN_MAX_WARNINGS),
    confidence,
    item_lines: itemLines,
    item_positions: itemLines.map((indexes) =>
      sized
        ? positionFromOcrLines(indexes, (i) => {
            const line = source.lines[i];
            return line === undefined ? null : { page: 0, box: line.box, width, height };
          })
        : null,
    ),
    layout: readReceiptLayout(input, options),
  };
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
