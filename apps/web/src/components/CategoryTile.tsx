import { createElement } from 'react';
import { UndoIcon } from './icons';
import { LINE_ICONS, type LineIconKey } from '../features/categories/line-icons';
import type { CategoryVisual } from '../features/categories/visual';
import '../styles/category-tile.css';

/**
 * Sizes of the tile (category icon spec): list rows 36, filter sheet rows 32 (board
 * ExpensesFilterCategory), Summary category rows 30, chips and legends 28, picker head 44,
 * category page head 48 (board CategoryDetail), detail 56.
 */
export type TileSize = 'row' | 'sheet' | 'summary' | 'chip' | 'head' | 'hero' | 'detail';

/** A Lucide line icon on a 24 grid: 1.8 stroke, round caps and joins, the text colour. */
export function LineIcon({ name, className }: { name: LineIconKey; className?: string }) {
  return (
    <svg
      className={className ?? 'icon'}
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {LINE_ICONS[name].map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}

/** The round category tile in the category's tone. Decorative: the name sits beside it. */
export function CategoryTile({
  visual,
  size = 'row',
}: {
  visual: CategoryVisual;
  size?: TileSize;
}) {
  return (
    <span className="cat-tile" data-tone={visual.tone} data-size={size} aria-hidden="true">
      <LineIcon name={visual.icon} className="cat-tile__icon" />
    </span>
  );
}

/**
 * The tile of a payment (16 Dec pick B): the group tone with the back arrow, so money paid back
 * reads apart from the category tiles of expenses. Decorative.
 */
export function PaymentTile() {
  return (
    <span className="cat-tile" data-tone="group" data-size="row" aria-hidden="true">
      <UndoIcon className="cat-tile__icon" />
    </span>
  );
}

/**
 * A category's line icon inline, beside the name, at text size, on screens not yet redrawn with
 * tiles. Decorative.
 */
export function CategoryGlyph({ visual }: { visual: CategoryVisual }) {
  return <LineIcon name={visual.icon} className="icon cat-glyph" />;
}
