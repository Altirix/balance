import { createElement } from 'react';
import { LINE_ICONS, type LineIconKey } from '../features/categories/line-icons';
import { isLineIcon, type CategoryVisual } from '../features/categories/visual';
import '../styles/category-tile.css';

/**
 * Sizes of the tile (category icon spec): list rows 36, filter sheet rows 32 (board
 * ExpensesFilterCategory), Summary category rows 30, chips and legends 28, picker head 44,
 * detail 56.
 */
export type TileSize = 'row' | 'sheet' | 'summary' | 'chip' | 'head' | 'detail';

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
      {visual.icon.kind === 'line' ? (
        <LineIcon name={visual.icon.key} className="cat-tile__icon" />
      ) : (
        <span className="cat-tile__emoji">{visual.icon.text}</span>
      )}
    </span>
  );
}

/**
 * A stored category icon inline, beside the name, on screens not yet redrawn with tiles: the line
 * icon at text size, or the emoji. Decorative.
 */
export function CategoryGlyph({ icon }: { icon: string }) {
  return isLineIcon(icon) ? <LineIcon name={icon} className="icon cat-glyph" /> : <>{icon}</>;
}
