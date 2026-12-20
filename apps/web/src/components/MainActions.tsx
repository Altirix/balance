import type { ReactNode } from 'react';

interface MainActionsProps {
  /** The first action fills the row (the phone's one big action). */
  grow: boolean;
  /** `.button` links. */
  children: ReactNode;
}

/**
 * A screen's main actions in one row (board Main: Add expense; Desktop: and Scan receipt):
 * `.button` links, 52 high, with the row's padding and an 18px icon at the icon's own stroke.
 */
export function MainActions({ grow, children }: MainActionsProps) {
  return (
    <div
      className={`flex gap-3 [&_.icon]:stroke-2 [&>.button]:px-5 ${grow ? '[&>:first-child]:flex-1' : ''}`}
    >
      {children}
    </div>
  );
}
