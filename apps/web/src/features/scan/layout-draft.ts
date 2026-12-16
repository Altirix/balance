import {
  layoutScanDraft,
  mergeReceiptPages,
  outlierItemIndexes,
  type LayoutScanDraft,
  type ReceiptLayoutPage,
} from '@balance/core';
import type { ScanWarning } from '@balance/schema';
import type { ScanPlaces } from './places';

export interface LayoutDraft {
  built: LayoutScanDraft;
  warnings: ScanWarning[];
  places: ScanPlaces;
}

/**
 * Merges the coded layout pages (one photo or several), checks them against the printed totals,
 * and makes the draft, with the outlier rule of the server scan. Null when the pages hold no item.
 */
export function draftFromLayout(
  pages: readonly ReceiptLayoutPage[],
  currency: string,
  /**
   * How the pages join: the photo merge, which finds where photos overlap (the default), or
   * `stackReceiptPages` for pages that follow one another with no overlap (PDF pages).
   */
  join: typeof mergeReceiptPages = mergeReceiptPages,
): LayoutDraft | null {
  const merged = join(pages, { currency });
  const built = layoutScanDraft(merged, { currency });
  if (built.draft.items.length === 0) return null;
  const warnings = [...built.warnings];
  for (const index of outlierItemIndexes(built.draft.items.map((i) => i.line_minor))) {
    warnings.push({ code: 'item_amount_outlier', index });
  }
  const { placements, totalsEnd } = merged;
  return { built, warnings, places: { items: built.item_positions, placements, totalsEnd } };
}
