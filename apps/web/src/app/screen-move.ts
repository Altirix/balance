import { flushSync } from 'react-dom';

/*
 * Moves drawn as view transitions (styles/motion.css). The kind is marked on <html> as data-nav
 * while the move runs: the stylesheet slides a deeper screen in, fades between tabs, and fades
 * a list that a filter or a period changed in place.
 */

/**
 * Deeper (a list to one of its rows), back up, across (one tab to another), a swap in place, or
 * the whole page fading from one theme to the other.
 */
export type MoveKind = 'forward' | 'back' | 'across' | 'swap' | 'theme';

/**
 * Whether a move is drawn: not in a browser without view transitions (nor in tests), and not
 * under reduced motion. Then the change shows at once, as it always did.
 */
export function screensMove(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.startViewTransition !== undefined &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Draws `apply` (which changes what is on screen) as a move of `kind`. Call when screensMove(). */
export function moveScreens(apply: () => void, kind: MoveKind): void {
  const root = document.documentElement;
  root.dataset['nav'] = kind;
  const move = document.startViewTransition(() => flushSync(apply));
  const clear = () => {
    if (root.dataset['nav'] === kind) delete root.dataset['nav'];
  };
  move.finished.then(clear, clear);
  // A move that starts before the last one ends skips the last one's animation, and its `ready`
  // rejects ("Transition was skipped"). The screen still changed: nothing is wrong.
  move.ready.then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Changes what a screen shows in place (a filter, a period) with a short fade, so the new list
 * is seen to replace the old one. `update` sets the state; it runs at once when moves are off.
 */
export function swapContent(update: () => void): void {
  if (screensMove()) moveScreens(update, 'swap');
  else update();
}
