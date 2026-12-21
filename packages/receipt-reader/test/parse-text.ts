import {
  SCAN_MAX_WARNINGS,
  SCAN_TEXT_LOW_CONFIDENCE,
  type ScanDraft,
  type ScanWarningCode,
} from '@balance/schema';
import {
  layoutScanDraft,
  readReceiptLayout,
  stackReceiptPages,
  type ItemPosition,
  type OcrPage,
  type ReceiptLayoutPage,
} from '../src/index';
import { readSource } from '../src/text/rows';
import type { ReceiptTextOptions } from '../src/text/types';

/*
 * One page of text through the steps that the app runs on a page (the layout reader, the checks of
 * the printed numbers, the scan draft), with the input lines of each item and the lines to check.
 */

type ReceiptTextOnlyWarningCode =
  /** The line at `line` has an OCR confidence below `SCAN_TEXT_LOW_CONFIDENCE`. */
  | 'low_confidence'
  /** The line at `line` looks like part of the item list but could not be read as an item. */
  | 'line_unparsed'
  /** The amount on the line at `line` was read after fixing OCR letters (`O` as `0`, ...). */
  | 'amount_corrected'
  /** The printed subtotal differs from the item sum. Has `difference_minor` (subtotal - items). */
  | 'subtotal_mismatch';

type ReceiptTextWarningCode = ScanWarningCode | ReceiptTextOnlyWarningCode;

/** One warning. Indexes are 0-based. */
interface ReceiptTextWarning {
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

interface ReceiptTextConfidence {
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
   * The same text read by the coded item layout reader: lines with their item number, tax code, and
   * coupon link, and the totals block with the tax table.
   */
  readonly layout: ReceiptLayoutPage;
}

/**
 * Reads a receipt from OCR text (D33). `input` is an OCR page (lines with an optional confidence
 * and box) or plain text (split on line breaks).
 */
export function parseReceiptText(
  input: OcrPage | string,
  options: ReceiptTextOptions,
): ReceiptTextResult {
  const layout = readReceiptLayout(input, options);
  const { currency } = options;
  const checked = stackReceiptPages([layout], { currency });
  const built = layoutScanDraft(checked, { currency });
  const source = readSource(input);
  const itemLines = built.item_lines.map((indexes) =>
    [...new Set(indexes.flatMap((k) => checked.lines[k]?.sourceLines ?? []))].sort((a, b) => a - b),
  );
  const low = (line: number): boolean => {
    const confidence = source[line]?.confidence ?? null;
    return confidence !== null && confidence < SCAN_TEXT_LOW_CONFIDENCE;
  };
  const lowLines = [...new Set(itemLines.flat())].filter(low).sort((a, b) => a - b);
  const warnings: ReceiptTextWarning[] = [...built.warnings];
  itemLines.forEach((lines, index) => {
    for (const line of lines.filter(low)) warnings.push({ code: 'low_confidence', index, line });
    const corrected = built.item_lines[index]?.some((k) => checked.lines[k]?.corrected === true);
    const last = lines[lines.length - 1];
    if (corrected === true && last !== undefined) {
      warnings.push({ code: 'amount_corrected', index, line: last });
    }
  });
  if ((layout.currencies ?? []).some((code) => code !== currency)) {
    warnings.push({ code: 'currency_differs' });
  }
  if (built.subtotal_gap !== null) {
    warnings.push({ code: 'subtotal_mismatch', difference_minor: built.subtotal_gap });
  }
  const unread = layout.unread ?? [];
  for (const line of unread) warnings.push({ code: 'line_unparsed', line });
  const checkLines = [...built.check_items.flatMap((i) => itemLines[i] ?? []), ...unread];
  return {
    draft: built.draft,
    warnings: warnings.slice(0, SCAN_MAX_WARNINGS),
    confidence: {
      mean: built.mean_confidence,
      low_lines: lowLines,
      check_items: built.check_items,
      check_lines: [...new Set([...checkLines, ...lowLines])].sort((a, b) => a - b),
    },
    item_lines: itemLines,
    item_positions: built.item_positions,
    layout,
  };
}
