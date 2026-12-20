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

/**
 * Where the page sits on a wide window, and whether a panel is beside it (AppShell's
 * .app-desk, DeskPanel's app-desk--<look>); null on a phone.
 */
export interface Frame {
  panel: boolean;
  left: number;
  width: number;
  /** What the page shows: the same before and after means the page stays. */
  text: string;
}

function frameOf(): Frame | null {
  const desk = screenRoot.current?.firstElementChild;
  const page = desk?.firstElementChild;
  if (!desk?.classList.contains('app-desk') || !page) return null;
  const box = page.getBoundingClientRect();
  return {
    panel: desk.classList.length > 1,
    left: box.left,
    width: box.width,
    text: page instanceof HTMLElement ? page.innerText : '',
  };
}

/**
 * What the stylesheet needs to run a move in its three steps (styles/motion.css): whether the
 * page stays (it shows the same, so it neither goes nor comes), whether it moved (then it
 * slides once what leaves is gone), and whether something only comes in with nothing going
 * (then nothing waits for a leave).
 */
export function stepsOf(
  before: Frame | null,
  after: Frame | null,
): { stays: boolean; shift: boolean; adds: boolean } {
  if (before === null || after === null) return { stays: false, shift: false, adds: false };
  const stays = before.text === after.text;
  return {
    stays,
    shift:
      stays && (Math.abs(before.left - after.left) > 1 || Math.abs(before.width - after.width) > 1),
    adds: after.panel && !before.panel,
  };
}

/** The marks a move's steps leave on <html> beside data-nav. */
const MARKS = ['navStays', 'navShift', 'navAdds'] as const;

/**
 * The blocks on screen now: each child of the screen's section and, on a wide window, of the side
 * column beside it (AppShell's .app-desk). Each has a key that finds the same block after a change
 * in place: its id or the heading it is named by, else its tag and class (with a count for
 * repeats).
 */
function blocksOf(): Map<string, HTMLElement> {
  const shown = screenRoot.current?.firstElementChild;
  const holders = shown?.classList.contains('app-desk')
    ? [shown.firstElementChild?.firstElementChild, shown.lastElementChild]
    : [shown];
  const found = new Map<string, HTMLElement>();
  for (const holder of holders) {
    for (const block of holder?.children ?? []) {
      if (!(block instanceof HTMLElement)) continue;
      const base =
        block.id ||
        block.getAttribute('aria-labelledby') ||
        `${block.tagName}.${block.classList[0] ?? ''}`;
      let key = base;
      for (let n = 1; found.has(key); n++) key = `${base}-${n}`;
      found.set(key, block);
    }
  }
  return found;
}

/** The blocks a swap named, so the next move (or its end) takes the names off again. */
const named = new Set<HTMLElement>();

function unname(): void {
  for (const block of named) {
    block.style.removeProperty('view-transition-name');
    block.style.removeProperty('view-transition-class');
  }
  named.clear();
}

function name(block: HTMLElement, as: string): void {
  block.style.setProperty('view-transition-name', as);
  named.add(block);
}

/**
 * A swap moves each block of the screen on its own (styles/motion.css): a block that shows the
 * same after the change stays (it only slides if it moved), and only the blocks that changed go
 * and come. Names the blocks as they are now; the returned step names them again after the change
 * and tells whether a block that stays moved.
 */
function nameBlocks(): () => { shift: boolean } {
  const before = blocksOf();
  const names = new Map<string, string>();
  const was = new Map<string, { text: string; box: DOMRect }>();
  for (const [key, block] of before) {
    const as = `block-${names.size}`;
    names.set(key, as);
    name(block, as);
    was.set(key, { text: block.innerText, box: block.getBoundingClientRect() });
  }
  return () => {
    for (const block of before.values()) block.style.removeProperty('view-transition-name');
    let shift = false;
    for (const [key, block] of blocksOf()) {
      const as = names.get(key) ?? `block-${names.size}`;
      names.set(key, as);
      name(block, as);
      const old = was.get(key);
      if (old === undefined || old.text !== block.innerText) continue;
      block.style.setProperty('view-transition-class', 'stays');
      const box = block.getBoundingClientRect();
      shift ||= Math.abs(box.top - old.box.top) > 1 || Math.abs(box.left - old.box.left) > 1;
    }
    return { shift };
  };
}

/** The move now running: a later move takes over <html>'s marks, and the earlier one leaves them. */
let running = 0;

/** Draws `apply` (which changes what is on screen) as a move of `kind`. Call when screensMove(). */
export function moveScreens(apply: () => void, kind: MoveKind): void {
  const root = document.documentElement;
  const id = ++running;
  root.dataset['nav'] = kind;
  for (const mark of MARKS) delete root.dataset[mark];
  unname();
  // The new picture is taken once the new screen's data is in (at most LOAD_WAIT_MS), so it
  // moves in whole; the old picture stays on screen meanwhile.
  // A swap that shows the same as before (a period with the same expenses) has nothing to fade.
  const shown = () => screenRoot.current?.innerText ?? '';
  const before = kind === 'swap' ? shown() : null;
  const blocks = kind === 'swap' ? nameBlocks() : null;
  const frame = frameOf();
  const move = document.startViewTransition(async () => {
    flushSync(apply);
    await whenLoaded(LOAD_WAIT_MS);
    if (before !== null && shown() === before) move.skipTransition();
    const steps = stepsOf(frame, frameOf());
    const moved = blocks?.().shift === true;
    if (steps.stays) root.dataset['navStays'] = '';
    if (steps.shift || moved) root.dataset['navShift'] = '';
    if (steps.adds) root.dataset['navAdds'] = '';
  });
  const clear = () => {
    if (running !== id) return;
    delete root.dataset['nav'];
    for (const mark of MARKS) delete root.dataset[mark];
    unname();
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
