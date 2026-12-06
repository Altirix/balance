import { checkReceiptLayout, linkLayoutCoupons, type LayoutCheckOptions } from './checks';
import type {
  LayoutLine,
  LayoutTaxGroup,
  LayoutTotals,
  MergedReceipt,
  ReceiptLayoutPage,
  ReceiptLayoutWarning,
} from './layout-types';
import { edgeDistance, stackStrips, type PagePoint } from './position';
import { LINE_MATCH_MIN, lineSimilarity } from './similarity';

/*
 * Pages that follow one another with no overlap (04 Algorithms section 3.13): the pages of a
 * PDF, or the strips of one rendered page. Unlike photos, they never show the same printed line
 * twice, so there is no overlap search: two equal lines one after the other are two lines.
 *
 * The one repair: a printed row that a page break cuts in two. When a page ends with a line at
 * its bottom edge and the next page starts with a line at its top edge, and the two read as the
 * same line (`lineSimilarity`), only the better placed copy stays (the one farther from its
 * edge). A text layer never cuts a row, so a page marked `exact` (read from its own text) is
 * never repaired: two equal lines there are two lines.
 *
 * Pure. The result has the shape of `mergeReceiptPages`, so `layoutScanDraft` takes it as is.
 */

/** A line this close (share of the page height) to a page edge may be cut by the page break. */
export const STACK_EDGE_SHARE = 0.04;

/** For each field, the value of the last page that read it: a receipt prints its totals last. */
function stackTotals(pages: readonly ReceiptLayoutPage[]): LayoutTotals {
  const last = (get: (t: LayoutTotals) => number | null): number | null => {
    let value: number | null = null;
    for (const p of pages) {
      const v = get(p.totals);
      if (v !== null) value = v;
    }
    return value;
  };
  let groups: readonly LayoutTaxGroup[] = [];
  for (const p of pages) if (p.totals.taxGroups.length > groups.length) groups = p.totals.taxGroups;
  return {
    totalMinor: last((t) => t.totalMinor),
    totalExclMinor: last((t) => t.totalExclMinor),
    taxMinor: last((t) => t.taxMinor),
    paymentMinor: last((t) => t.paymentMinor),
    itemsSold: last((t) => t.itemsSold),
    savingsMinor: last((t) => t.savingsMinor),
    couponCount: last((t) => t.couponCount),
    taxGroups: groups,
  };
}

/** True when the line sits at the bottom (`end`) or top edge of its page. */
function atEdge(line: LayoutLine | undefined, end: boolean): boolean {
  const box = line?.place?.box ?? null;
  if (box === null) return false;
  return end ? box.y1 >= 1 - STACK_EDGE_SHARE : box.y0 <= STACK_EDGE_SHARE;
}

/**
 * Joins pages that do not overlap, in the order given, into one list of lines and one totals
 * block, then runs the checks of the coded layout (`checkReceiptLayout`).
 */
export interface StackOptions extends LayoutCheckOptions {
  /** By page: true when its lines are exact (a PDF text layer), so no row was cut. */
  readonly exact?: readonly boolean[];
}

export function stackReceiptPages(
  pages: readonly ReceiptLayoutPage[],
  options: StackOptions,
): MergedReceipt {
  const exact = (i: number): boolean => options.exact?.[i] === true;
  const warnings: ReceiptLayoutWarning[] = [];
  const lines: LayoutLine[] = [];
  let previous: { page: number; line: LayoutLine } | null = null;
  pages.forEach((page, id) => {
    const own = page.lines.map((l) => ({
      ...l,
      page: id,
      place: l.place === undefined || l.place === null ? null : { ...l.place, page: id },
    }));
    const first = own[0];
    if (
      previous !== null &&
      previous.page === id - 1 &&
      first !== undefined &&
      !exact(id - 1) &&
      !exact(id) &&
      atEdge(previous.line, true) &&
      atEdge(first, false) &&
      lineSimilarity(previous.line, first) >= LINE_MATCH_MIN
    ) {
      // A row cut by the page break, read on both pages: the better placed copy stays.
      const keepFirst =
        edgeDistance(first.place?.box ?? { x0: 0, y0: 0, x1: 0, y1: 0 }) >
        edgeDistance(previous.line.place?.box ?? { x0: 0, y0: 0, x1: 0, y1: 0 });
      if (keepFirst) lines.pop();
      else own.shift();
      warnings.push({
        code: 'seam_line_split',
        message: `A line cut by the break between page ${id} and page ${id + 1} was read on both; it is kept once.`,
        pages: [id - 1, id],
      });
    }
    lines.push(...own);
    const end = own[own.length - 1];
    previous = end === undefined ? null : { page: id, line: end };
  });
  const totals = stackTotals(pages);
  const result = checkReceiptLayout(linkLayoutCoupons(lines), totals, {
    currency: options.currency,
  });
  const order = pages.map((_, i) => i);
  const shapes = pages.flatMap((p, i) =>
    p.aspect !== undefined && p.aspect !== null && p.aspect > 0
      ? [{ page: i, aspect: p.aspect }]
      : [],
  );
  const placements = stackStrips(shapes);
  let totalsEnd: PagePoint | null = null;
  for (const p of placements) {
    const y = pages[p.page]?.totalsEnd ?? null;
    if (y !== null && totalsEnd === null) totalsEnd = { page: p.page, y };
  }
  return {
    ...result,
    warnings: [...warnings, ...result.warnings],
    totals,
    order,
    seams: order.slice(1).map((below) => ({ above: below - 1, below, matched: 0, score: 0 })),
    placements,
    totalsEnd,
  };
}
