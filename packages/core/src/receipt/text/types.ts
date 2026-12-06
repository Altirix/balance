import type { ScanDraft, ScanWarningCode } from '@balance/schema';
import type { ReceiptLayoutPage } from './layout-types';
import type { ItemPosition } from './position';

/*
 * Types of the receipt text parser (D33, 04 Algorithms section 3.10). The parser reads the text
 * that an OCR engine found in a receipt photo on the device, and makes the same draft shape as
 * the server scan (`ScanDraft`), so the review screen needs no change.
 */

/** A box in image pixels: left, top, right, bottom. */
export interface OcrBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** One line that the OCR engine found. */
export interface OcrLine {
  readonly text: string;
  /** 0 to 100. Absent when the engine gives none. */
  readonly confidence?: number | null;
  /** Position in the image. When every line has one, rows are rebuilt from the boxes. */
  readonly bbox?: OcrBox | null;
}

/** The OCR result of one photo. */
export interface OcrPage {
  readonly lines: readonly OcrLine[];
  /**
   * Size in pixels of the picture the engine read. With both, the layout reader gives each line
   * a position normalised to the picture (`LayoutLine.place`). Absent: no positions.
   */
  readonly width?: number;
  readonly height?: number;
}

/** Languages of the keyword tables. Add a value and a table file to add a language. */
export type ReceiptTextLocale = 'en';

/** Options of `parseReceiptText`. */
export interface ReceiptTextOptions {
  /** The group currency or the currency that the member chose. Sets the decimal places. */
  readonly currency: string;
  /** Language of the keyword table. */
  readonly locale: ReceiptTextLocale;
}

/** Warning codes that only the text parser gives. */
export type ReceiptTextOnlyWarningCode =
  /** The line at `line` has an OCR confidence below `SCAN_TEXT_LOW_CONFIDENCE`. */
  | 'low_confidence'
  /** The line at `line` looks like part of the item list but could not be read as an item. */
  | 'line_unparsed'
  /** The amount on the line at `line` was read after fixing OCR letters (`O` as `0`, ...). */
  | 'amount_corrected'
  /** The printed subtotal differs from the item sum. Has `difference_minor` (subtotal - items). */
  | 'subtotal_mismatch'
  /** The text had more lines or characters than the caps. The rest was not read. */
  | 'input_truncated';

/** Any warning code of a text scan: the server codes where they fit, plus the text-only codes. */
export type ReceiptTextWarningCode = ScanWarningCode | ReceiptTextOnlyWarningCode;

/** One warning. Indexes are 0-based. */
export interface ReceiptTextWarning {
  readonly code: ReceiptTextWarningCode;
  /** Item index in the draft, when the warning is about one item. */
  readonly index?: number;
  /** Input line index (OCR line, or text line), when the warning is about one line. */
  readonly line?: number;
  /** For `total_mismatch` (total - sum) and `subtotal_mismatch` (subtotal - items). */
  readonly difference_minor?: number;
  /** For `amount_invalid`. */
  readonly field?: 'tax' | 'service' | 'tip' | 'discount' | 'total';
}

/** What the UI needs to say "Check these lines". */
export interface ReceiptTextConfidence {
  /** Mean OCR confidence (0 to 100, whole) of the lines that gave an amount. Null when unknown. */
  readonly mean: number | null;
  /** Input line indexes that gave an amount and are below `SCAN_TEXT_LOW_CONFIDENCE`. */
  readonly low_lines: readonly number[];
  /** Item indexes to check: low confidence, a fixed amount, or no name. Ascending. */
  readonly check_items: readonly number[];
  /** Input line indexes to check: the lines of `check_items`, low lines, unparsed lines. */
  readonly check_lines: readonly number[];
}

/** Result of `parseReceiptText`. */
export interface ReceiptTextResult {
  /** Same shape and rules as the server scan draft. */
  readonly draft: ScanDraft;
  readonly warnings: readonly ReceiptTextWarning[];
  readonly confidence: ReceiptTextConfidence;
  /** For each draft item, the input line indexes it came from. */
  readonly item_lines: readonly (readonly number[])[];
  /**
   * For each draft item, where it was read on the picture (page 0), from the boxes of its lines.
   * Null for an item with no box, and for every item when the page has no size.
   */
  readonly item_positions: readonly (ItemPosition | null)[];
  /**
   * The same text read by the coded item layout reader: lines with their item number, tax code,
   * and coupon link, and the totals block with the tax table. For several photos of one receipt,
   * give these pages to `mergeReceiptPages`.
   */
  readonly layout: ReceiptLayoutPage;
}
