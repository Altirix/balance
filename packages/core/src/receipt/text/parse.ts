import {
  SCAN_MAX_ITEMS,
  SCAN_MAX_WARNINGS,
  SCAN_TEXT_LOW_CONFIDENCE,
  ScanDraft,
  type ScanDraftItem,
} from '@balance/schema';
import { currencyExponent, isCurrencyCode } from '../../money/currency';
import { ReceiptError } from '../errors';
import { analyzeRow, prepareLocale, type RowFacts } from './analyze';
import { cleanName } from './clean';
import { readReceiptLayout } from './layout';
import { localeTable } from './locale';
import { addMinor, RowWalker, type Extra, type RowWalk, type WorkItem } from './parse-rows';
import { positionFromOcrLines } from './position';
import { buildRows, readSource, type SourceText } from './rows';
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
 * own (analyze.ts), then walk the rows in order with a small state machine (parse-rows.ts), then
 * the sum check of the server (this file).
 */

/** Whole mean of the confidences, or null. */
function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return Math.round(sum / values.length);
}

/** The extra rows added up. */
interface Sums {
  readonly chosen: Extra | null;
  tax: number;
  service: number;
  tip: number;
  discount: number;
  subtotal: number | null;
  subtotalOrder: number;
  includedHint: boolean;
  taxRows: number;
  readonly usedExtras: Extra[];
}

/** Total: the largest, the last of equals (R5). */
function chooseTotal(extras: readonly Extra[], warnings: ReceiptTextWarning[]): Extra | null {
  let chosen: Extra | null = null;
  for (const e of extras) {
    if (e.kind !== 'total') continue;
    if (e.minor < 0) {
      warnings.push({ code: 'amount_invalid', field: 'total', line: e.lines[0] });
      continue;
    }
    if (chosen === null || e.minor >= chosen.minor) chosen = e;
  }
  return chosen;
}

/** Adds one extra row (not a total) to the sums. */
function addExtra(sums: Sums, e: Extra, warnings: ReceiptTextWarning[]): void {
  if (e.kind === 'subtotal') {
    if (e.minor >= 0) {
      sums.subtotal = e.minor;
      sums.subtotalOrder = e.order;
    }
    sums.usedExtras.push(e);
    return;
  }
  if (e.kind === 'discount') {
    sums.discount = addMinor(sums.discount, Math.abs(e.minor)) ?? sums.discount;
    sums.usedExtras.push(e);
    return;
  }
  const field = e.kind === 'tax' ? 'tax' : e.kind === 'tip' ? 'tip' : 'service';
  if (e.minor < 0) {
    warnings.push({ code: 'amount_invalid', field, line: e.lines[0] });
    return;
  }
  sums.usedExtras.push(e);
  if (e.kind === 'tax') {
    sums.tax = addMinor(sums.tax, e.minor) ?? sums.tax;
    sums.taxRows += 1;
    if (e.included) sums.includedHint = true;
  } else if (e.kind === 'tip') sums.tip = addMinor(sums.tip, e.minor) ?? sums.tip;
  else sums.service = addMinor(sums.service, e.minor) ?? sums.service;
}

/** Adds up the extra rows above the total. Extras after it are copies (a card slip). */
function sumExtras(walk: RowWalk, warnings: ReceiptTextWarning[]): Sums {
  const chosen = chooseTotal(walk.extras, warnings);
  // D1: a total above the first item is a summary: the fees and discounts under the items count.
  const firstItemRow = walk.items[0]?.row ?? Number.POSITIVE_INFINITY;
  const cutoff =
    chosen === null || chosen.order < firstItemRow ? Number.POSITIVE_INFINITY : chosen.order;
  // A tax row under the total ("incl. VAT 1.68") counts when no tax row is above it.
  const taxAbove = walk.extras.some((e) => e.kind === 'tax' && e.order <= cutoff);
  const sums: Sums = {
    chosen,
    tax: 0,
    service: 0,
    tip: 0,
    discount: 0,
    subtotal: null,
    subtotalOrder: -1,
    includedHint: false,
    taxRows: 0,
    usedExtras: chosen === null ? [] : [chosen],
  };
  for (const e of walk.extras) {
    if (e.kind === 'total') continue;
    if (e.order > cutoff && (e.kind !== 'tax' || taxAbove)) continue;
    addExtra(sums, e, warnings);
  }
  if (sums.taxRows === 0 && walk.tableVat > 0) {
    // R8: no tax row, but a VAT summary table: its VAT is in the prices.
    sums.tax = walk.tableVat;
    sums.includedHint = true;
  } else if (walk.tableSeen && sums.taxRows > 0) sums.includedHint = true;
  return sums;
}

/** Draft items and the work item of each. */
interface DraftItems {
  readonly draftItems: ScanDraftItem[];
  readonly itemSources: WorkItem[];
}

/** A negative item line as a discount row. */
function itemAsDiscount(item: WorkItem): Extra {
  return {
    label: item.name,
    kind: 'discount',
    minor: item.line,
    order: item.row,
    lines: item.lines,
    confidence: item.confidence,
    corrected: item.corrected,
    included: false,
    code: null,
  };
}

/** Items: negative lines become discount (as the server does), then the cap. */
function draftItemsOf(
  items: readonly WorkItem[],
  sums: Sums,
  warnings: ReceiptTextWarning[],
): DraftItems {
  const draftItems: ScanDraftItem[] = [];
  const itemSources: WorkItem[] = [];
  for (const item of items) {
    if (item.line < 0) {
      sums.discount = addMinor(sums.discount, -item.line) ?? sums.discount;
      warnings.push({ code: 'item_negative_as_discount', line: item.lines[0] });
      sums.usedExtras.push(itemAsDiscount(item));
      continue;
    }
    if (draftItems.length >= SCAN_MAX_ITEMS) {
      warnings.push({ code: 'items_truncated' });
      break;
    }
    draftItems.push({
      name: cleanName(item.name),
      quantity: item.quantity,
      unit_minor: item.unit,
      line_minor: item.line,
    });
    itemSources.push(item);
  }
  const chosen = sums.chosen;
  if (draftItems.length === 0 && chosen !== null && chosen.minor > 0) {
    // D5: a receipt with no item lines (a ride, a fee) is one line of its total, named after the
    // printed label of the total, so the draft still splits and checks.
    const label = cleanName(chosen.label);
    draftItems.push({
      name: label === '' ? 'Total' : label,
      quantity: 1,
      unit_minor: null,
      line_minor: Math.max(0, chosen.minor + sums.discount - sums.service - sums.tip),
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
  return { draftItems, itemSources };
}

/** Whether the tax is in the item prices, from how the amounts add up to the total. */
function taxIncludedOf(sums: Sums, itemSum: number, total: number): boolean | undefined {
  if (sums.tax <= 0) return undefined;
  const base = itemSum + sums.service + sums.tip - sums.discount;
  if (base === total) return true;
  if (base + sums.tax === total) return false;
  if (sums.includedHint) return true;
  const subtotal = sums.subtotal;
  if (
    subtotal !== null &&
    subtotal + sums.service + sums.tip - sums.discount + sums.tax === total
  ) {
    return false;
  }
  return undefined;
}

/** The sum check of the server: the total, the tax mode and the subtotal. */
function checkSums(
  sums: Sums,
  itemCount: number,
  itemSum: number,
  warnings: ReceiptTextWarning[],
): boolean | undefined {
  const total = sums.chosen === null ? null : sums.chosen.minor;
  let taxIncluded: boolean | undefined;
  if (itemCount === 0) warnings.push({ code: 'no_items' });
  if (total === null) {
    warnings.push({ code: 'total_missing' });
    if (sums.tax > 0 && sums.includedHint) taxIncluded = true;
  } else {
    taxIncluded = taxIncludedOf(sums, itemSum, total);
    const base = itemSum + sums.service + sums.tip - sums.discount;
    const sum = taxIncluded === true ? base : base + sums.tax;
    if (sum !== total) warnings.push({ code: 'total_mismatch', difference_minor: total - sum });
  }
  if (taxIncluded === undefined && sums.tax > 0) warnings.push({ code: 'tax_included_unknown' });
  checkSubtotal(sums, itemSum, taxIncluded, warnings);
  return taxIncluded;
}

function checkSubtotal(
  sums: Sums,
  itemSum: number,
  taxIncluded: boolean | undefined,
  warnings: ReceiptTextWarning[],
): void {
  const subtotal = sums.subtotal;
  if (subtotal === null || subtotal === itemSum || subtotal === itemSum - sums.discount) return;
  // Discounts above the subtotal row, which a printed subtotal may already hold.
  let discountAbove = 0;
  for (const e of sums.usedExtras) {
    if (e.kind === 'discount' && e.order < sums.subtotalOrder) discountAbove += Math.abs(e.minor);
  }
  if (subtotal === itemSum - discountAbove) return;
  const withTax = taxIncluded === false ? itemSum + sums.tax : itemSum;
  if (subtotal !== withTax) {
    warnings.push({ code: 'subtotal_mismatch', difference_minor: subtotal - itemSum });
  }
}

/** Warnings for one item. True when the item needs a check. */
function checkItem(
  item: WorkItem,
  index: number,
  draft: ScanDraftItem | undefined,
  lowLine: (line: number) => boolean,
  warnings: ReceiptTextWarning[],
): boolean {
  let check = false;
  for (const line of item.lines) {
    if (!lowLine(line)) continue;
    check = true;
    warnings.push({ code: 'low_confidence', index, line });
  }
  if (item.corrected) {
    check = true;
    warnings.push({ code: 'amount_corrected', index, line: item.lines[item.lines.length - 1] });
  }
  if (draft?.name === '') {
    check = true;
    warnings.push({ code: 'item_name_missing', index });
  }
  return check;
}

/** Warnings for one extra row. Adds its lines to `checkLines` when its amount was corrected. */
function checkExtra(
  e: Extra,
  lowLine: (line: number) => boolean,
  checkLines: Set<number>,
  warnings: ReceiptTextWarning[],
): void {
  for (const line of e.lines) if (lowLine(line)) warnings.push({ code: 'low_confidence', line });
  if (e.corrected) {
    warnings.push({ code: 'amount_corrected', line: e.lines[e.lines.length - 1] });
    for (const line of e.lines) checkLines.add(line);
  }
}

/** The lines to check and the confidence summary. */
function confidenceOf(
  source: SourceText,
  sources: DraftItems,
  usedExtras: readonly Extra[],
  unparsed: readonly number[],
  warnings: ReceiptTextWarning[],
): ReceiptTextConfidence {
  const amountLines: { line: number; confidence: number | null }[] = [];
  const lowLines = new Set<number>();
  const checkItems = new Set<number>();
  const checkLines = new Set<number>();
  /** Notes the confidence of a used line. True when it is low. */
  const lowLine = (line: number): boolean => {
    const confidence = source.lines[line]?.confidence ?? null;
    amountLines.push({ line, confidence });
    if (confidence === null || confidence >= SCAN_TEXT_LOW_CONFIDENCE) return false;
    lowLines.add(line);
    return true;
  };
  sources.itemSources.forEach((item, index) => {
    if (checkItem(item, index, sources.draftItems[index], lowLine, warnings)) checkItems.add(index);
  });
  for (const e of usedExtras) checkExtra(e, lowLine, checkLines, warnings);
  for (const line of unparsed) warnings.push({ code: 'line_unparsed', line });
  if (source.truncated) warnings.push({ code: 'input_truncated' });

  for (const index of checkItems) {
    for (const line of sources.itemSources[index]?.lines ?? []) checkLines.add(line);
  }
  for (const line of lowLines) checkLines.add(line);
  for (const line of unparsed) checkLines.add(line);
  const ascending = (s: ReadonlySet<number>) => [...s].sort((a, b) => a - b);
  return {
    mean: meanOf(firstConfidences(amountLines)),
    low_lines: ascending(lowLines),
    check_items: ascending(checkItems),
    check_lines: ascending(checkLines),
  };
}

/** The confidence of each line, once, in the order the lines were used. */
function firstConfidences(
  amountLines: readonly { line: number; confidence: number | null }[],
): number[] {
  const seen = new Set<number>();
  const confidences: number[] = [];
  for (const a of amountLines) {
    if (seen.has(a.line) || a.confidence === null) continue;
    seen.add(a.line);
    confidences.push(a.confidence);
  }
  return confidences;
}

/** The result when the draft fails its schema. No input should get here. */
function emptyResult(
  currency: string,
  input: OcrPage | string,
  options: ReceiptTextOptions,
): ReceiptTextResult {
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

/** The place of each item on the page, when the page size is known. */
function itemPositions(
  input: OcrPage | string,
  source: SourceText,
  itemLines: readonly (readonly number[])[],
): ReceiptTextResult['item_positions'] {
  const width = typeof input === 'string' ? undefined : input.width;
  const height = typeof input === 'string' ? undefined : input.height;
  const sized = typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0;
  return itemLines.map((indexes) =>
    sized
      ? positionFromOcrLines(indexes, (i) => {
          const line = source.lines[i];
          return line === undefined ? null : { page: 0, box: line.box, width, height };
        })
      : null,
  );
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
  const walk = new RowWalker(rows, facts, exponent, locale).walk();

  const warnings: ReceiptTextWarning[] = [];
  const sums = sumExtras(walk, warnings);
  const items = draftItemsOf(walk.items, sums, warnings);
  const itemSum = items.draftItems.reduce((n, item) => n + item.line_minor, 0);
  const taxIncluded = checkSums(sums, items.draftItems.length, itemSum, warnings);

  // Currency printed on the receipt.
  const codes = [...walk.codes];
  for (const e of sums.usedExtras) if (e.code !== null) codes.push(e.code);
  if (codes.some((c) => c !== currency)) warnings.push({ code: 'currency_differs' });

  const confidence = confidenceOf(source, items, sums.usedExtras, walk.unparsed, warnings);
  const parsed = ScanDraft.safeParse({
    currency,
    items: items.draftItems,
    tax_minor: sums.tax,
    ...(taxIncluded === undefined ? {} : { tax_included: taxIncluded }),
    ...(sums.service > 0 ? { service_minor: sums.service } : {}),
    tip_minor: sums.tip,
    discount_minor: sums.discount,
    total_minor: sums.chosen === null ? null : sums.chosen.minor,
  });
  // No input should fail here: every amount was checked above. Fail safe with an empty draft.
  if (!parsed.success) return emptyResult(currency, input, options);
  const itemLines = items.itemSources.map((item) => [...item.lines].sort((a, b) => a - b));
  return {
    draft: parsed.data,
    warnings: warnings.slice(0, SCAN_MAX_WARNINGS),
    confidence,
    item_lines: itemLines,
    item_positions: itemPositions(input, source, itemLines),
    layout: readReceiptLayout(input, options),
  };
}
