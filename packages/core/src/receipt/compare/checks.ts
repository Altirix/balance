import type { ScanDraft } from '@balance/schema';
import { ReceiptError } from '../errors';
import { checkReceiptTotal, receiptDraftFromScan } from '../draft';
import { scanTaxWarnings } from '../tax';
import type { DraftChecks } from './types';

/** The checks of one draft, with the functions the review uses: the receipt draft and the tax checks. */
export function checkScanDraft(draft: ScanDraft): DraftChecks {
  const linesTotal = draft.items.reduce((n, i) => n + i.line_minor - (i.coupon_minor ?? 0), 0);
  // `tax_code_unknown` is a hint about one line, not a check of the receipt numbers.
  const warnings = scanTaxWarnings(draft).filter((w) => w.code !== 'tax_code_unknown');
  let n = 0;
  try {
    const built = receiptDraftFromScan(draft, { newItemId: () => `compare-${(n += 1)}` });
    const check = checkReceiptTotal(built);
    const printed = check.kind === 'no_stated_total' ? null : check.stated;
    return {
      lineCount: draft.items.length,
      linesTotal,
      computedTotal: check.computed,
      printedTotal: printed,
      difference: printed === null ? null : printed - check.computed,
      total: check.kind === 'no_stated_total' ? 'no_total' : check.kind,
      warnings,
      balanced: check.kind === 'match' && warnings.length === 0,
    };
  } catch (error) {
    if (!(error instanceof ReceiptError)) throw error;
    return {
      lineCount: draft.items.length,
      linesTotal,
      computedTotal: null,
      printedTotal: draft.total_minor,
      difference: null,
      total: 'unreadable',
      warnings,
      balanced: false,
    };
  }
}
