/**
 * The Balance mark: a level beam on a post with two equal pans. It reads as "balanced, split
 * evenly" and is the same drawing as the app icon (`public/icon.svg` and the PNG icons made from it).
 * Drawn on a 24 unit grid with a 2 unit stroke, so it stays sharp from 20 px to 96 px.
 * Colours come from CSS: the strokes use `currentColor`.
 * Always decorative here: the word "Balance" next to it, or the page heading, names it.
 */
const MARK = 'M12 3.5V20M7.5 20h9M3 7h18M5 7l-3.5 6.5h7zM19 7l-3.5 6.5h7z';

interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg
      className={className ?? 'brand-mark'}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={MARK}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
