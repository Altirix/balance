import {
  layoutScanDraft,
  mergeReceiptPages,
  outlierItemIndexes,
  type LayoutScanDraft,
  type MergedReceipt,
  type ReceiptLayoutPage,
} from '@balance/core';
import type { ScanWarning } from '@balance/schema';
import type { ScanPlaces } from './places';

/** The draft of coded pages (one photo or several), with the outlier rule of the server scan. */
export interface LayoutDraft {
  built: LayoutScanDraft;
  warnings: ScanWarning[];
  /** Where each item was read, where each strip sits, and the end of the totals (13.5). */
  places: ScanPlaces;
}

/**
 * Merges the layout pages, checks them against the printed totals, and makes the draft. Null when
 * the pages hold no item. Pure.
 */
export function draftFromLayout(
  pages: readonly ReceiptLayoutPage[],
  currency: string,
  /**
   * How the pages join: the photo merge, which finds where photos overlap (the default), or
   * `stackReceiptPages` for pages that follow one another with no overlap (PDF pages).
   */
  join: (
    pages: readonly ReceiptLayoutPage[],
    options: { currency: string },
  ) => MergedReceipt = mergeReceiptPages,
): LayoutDraft | null {
  const merged = join(pages, { currency });
  const built = layoutScanDraft(merged, { currency });
  if (built.draft.items.length === 0) return null;
  const warnings = [...built.warnings];
  for (const index of outlierItemIndexes(built.draft.items.map((i) => i.line_minor))) {
    warnings.push({ code: 'item_amount_outlier', index });
  }
  const places: ScanPlaces = {
    items: built.item_positions,
    placements: merged.placements,
    totalsEnd: merged.totalsEnd,
  };
  return { built, warnings, places };
}
