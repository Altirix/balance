import type { CategorySpend } from '@balance/core';
import { CATEGORY_PALETTE, type CategoryColor } from '@balance/schema';

/** Categories that get their own slice. The rest is joined into one "Other" slice. */
export const DONUT_TOP = 7;

/**
 * Colours by rank, picked so that neighbours differ in hue. The colour of a category is its rank
 * in the chosen range, not a hash of its ID, so no two slices of one chart share a colour.
 */
export const RANK_COLORS: readonly CategoryColor[] = [
  'blue',
  'orange',
  'green',
  'purple',
  'amber',
  'teal',
  'pink',
];
/** The "Other" slice and every table row that has no slice of its own. */
export const OTHER_COLOR: CategoryColor = 'slate';

export interface DonutSlice {
  key: string;
  name: string;
  icon: string;
  /** Hundredths of a percent. */
  percent: number;
  /** Net spending in minor units. */
  total: number;
  fill: string;
  /** True for the joined "Other" slice. */
  other: boolean;
}

/**
 * Slices of the donut: the top 7 positive categories by spending, then one slice for the rest
 * when more than 8 categories are positive. Percents of the slices sum to the percents of the
 * rows (integer hundredths), so the donut closes exactly.
 */
export function donutSlices(
  rows: readonly CategorySpend[],
  otherName: string,
  otherIcon = '',
): DonutSlice[] {
  const positive = rows.filter((r) => r.percent > 0);
  const collapse = positive.length > DONUT_TOP + 1;
  const head = collapse ? positive.slice(0, DONUT_TOP) : positive;
  const tail = collapse ? positive.slice(DONUT_TOP) : [];
  const slices: DonutSlice[] = head.map((r, i) => ({
    key: r.categoryId,
    name: r.name,
    icon: r.icon,
    percent: r.percent,
    total: r.total,
    fill: CATEGORY_PALETTE[RANK_COLORS[i] ?? OTHER_COLOR],
    other: false,
  }));
  if (tail.length > 0) {
    slices.push({
      key: 'other-joined',
      name: otherName,
      icon: otherIcon,
      percent: tail.reduce((n, r) => n + r.percent, 0),
      total: tail.reduce((n, r) => n + r.total, 0),
      fill: CATEGORY_PALETTE[OTHER_COLOR],
      other: true,
    });
  }
  return slices;
}

/** Swatch colour of a table row: its slice colour, or the "Other" colour when it has none. */
export function swatchOf(slices: readonly DonutSlice[], categoryId: string): string {
  return slices.find((s) => s.key === categoryId)?.fill ?? CATEGORY_PALETTE[OTHER_COLOR];
}

/** "42%" for hundredths of a percent, rounded to a whole number; "<1%" for a small share. */
export function formatWholePercent(hundredths: number): string {
  if (hundredths > 0 && hundredths < 50) return '<1%';
  return `${Math.floor((hundredths + 50) / 100)}%`;
}
