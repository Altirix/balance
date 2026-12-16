import { SCAN_MAX_WARNINGS, SCAN_TEXT_LOW_CONFIDENCE } from '@balance/schema';
import { readReceiptLayout } from './layout';
import { readSource } from './rows';
import { layoutScanDraft } from './scan-draft';
import { stackReceiptPages } from './stack';
import type { OcrPage, ReceiptTextOptions, ReceiptTextResult, ReceiptTextWarning } from './types';

/*
 * Receipt text parser (D33, 04 Algorithms section 3.10) for one page: the layout reader, the
 * checks of the printed numbers, and the scan draft, with the input lines of each item and the
 * lines to check. Pure: no I/O, no clock, no random. Never throws on any text.
 */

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
  const layout = readReceiptLayout(input, options);
  const { currency } = options;
  const checked = stackReceiptPages([layout], { currency });
  const built = layoutScanDraft(checked, { currency });
  const source = readSource(input);
  const itemLines = built.item_lines.map((indexes) =>
    [...new Set(indexes.flatMap((k) => checked.lines[k]?.sourceLines ?? []))].sort((a, b) => a - b),
  );
  const low = (line: number): boolean => {
    const confidence = source.lines[line]?.confidence ?? null;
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
  if (source.truncated) warnings.push({ code: 'input_truncated' });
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
