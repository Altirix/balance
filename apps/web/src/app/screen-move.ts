import { flushSync } from 'react-dom';
import { whenLoaded } from '../db/live';

/*
 * Moves drawn as view transitions (styles/motion.css). The kind is marked on <html> as data-nav
 * while the move runs: the stylesheet slides a deeper screen in, fades between tabs, and fades
 * a list that a filter or a period changed in place.
 */

/**
 * Deeper (a list to one of its rows), back up, across (one tab to another), a swap in place, a
 * change of the side column only (the entry picked on a wide window), a
 * page with another frame (the start page and a group's tabs), or the whole page fading from one
 * theme to the other.
 */
export type MoveKind = 'forward' | 'back' | 'across' | 'swap' | 'side' | 'page' | 'theme';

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

/** The page's main region (components/AppShell.tsx), whatever screen it shows. */
export const screenRoot: { current: HTMLElement | null } = { current: null };

/** The longest a move waits for the new screen's data before it draws what it has. */
const LOAD_WAIT_MS = 400;

/** Draws `apply` (which changes what is on screen) as a move of `kind`. Call when screensMove(). */
export function moveScreens(apply: () => void, kind: MoveKind): void {
  const root = document.documentElement;
  root.dataset['nav'] = kind;
  // The new picture is taken once the new screen's data is in (at most LOAD_WAIT_MS), so it
  // moves in whole; the old picture stays on screen meanwhile.
  // A swap that shows the same as before (a period with the same expenses) has nothing to fade.
  const shown = () => screenRoot.current?.innerText ?? '';
  const before = kind === 'swap' ? shown() : null;
  const move = document.startViewTransition(async () => {
    flushSync(apply);
    await whenLoaded(LOAD_WAIT_MS);
    if (before !== null && shown() === before) move.skipTransition();
  });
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

/** Changes only what the side column of a wide window shows (the picked entry), with a fade. */
export function swapSide(update: () => void): void {
  if (screensMove()) moveScreens(update, 'side');
  else update();
}
