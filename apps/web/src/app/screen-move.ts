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

/** What a swap does to the blocks of the screen, measured once the change is drawn. */
interface BlockSteps {
  /** A block that was there before is gone after (it leaves in step 1). */
  goes: boolean;
  /** A block that was not there before is there after (it comes in step 3). */
  comes: boolean;
  /** A block that is there before and after sits elsewhere after (it slides in step 2). */
  shift: boolean;
}

interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where a picture of `size`, pinned to its box's top left, is drawn as that box moves. */
function sweep(from: DOMRect, to: DOMRect, size: DOMRect): Area {
  return {
    left: Math.min(from.left, to.left),
    top: Math.min(from.top, to.top),
    right: Math.max(from.left, to.left) + Math.max(size.width, to.width),
    bottom: Math.max(from.top, to.top) + Math.max(size.height, to.height),
  };
}

function meets(a: Area, b: Area): boolean {
  return (
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
  );
}

/**
 * A swap moves each block of the screen on its own (styles/motion.css). A block that is there
 * before and after the change (found again by its key) is the same part showing new values: it
 * never fades, it shows its new values in place (class `updates`, or `stays` when it shows the
 * same) and only slides if it moved. Only a block that is there on one side goes or comes. Names
 * the blocks as they are now; the returned step names them again after the change and measures
 * what goes, comes and moves.
 */
function nameBlocks(): () => BlockSteps {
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
    const after = blocksOf();
    const steps: BlockSteps = {
      goes: [...was.keys()].some((key) => !after.has(key)),
      comes: false,
      shift: false,
    };
    const kept: { block: HTMLElement; updates: boolean; old: DOMRect; box: DOMRect }[] = [];
    for (const [key, block] of after) {
      const as = names.get(key) ?? `block-${names.size}`;
      names.set(key, as);
      name(block, as);
      const old = was.get(key);
      if (old === undefined) {
        steps.comes = true;
        continue;
      }
      const box = block.getBoundingClientRect();
      kept.push({ block, updates: old.text !== block.innerText, old: old.box, box });
      steps.shift ||=
        Math.abs(box.top - old.box.top) > 1 ||
        Math.abs(box.left - old.box.left) > 1 ||
        Math.abs(box.height - old.box.height) > 1;
    }
    for (const part of kept) {
      // A block with new values is kept inside its box as it moves only where its new picture
      // would reach over another block that shows meanwhile; elsewhere it shows whole.
      const reach = sweep(part.old, part.box, part.box);
      const held =
        part.updates &&
        kept.some(
          (other) => other !== part && meets(reach, sweep(other.old, other.box, other.old)),
        );
      part.block.style.setProperty(
        'view-transition-class',
        part.updates ? (held ? 'updates held' : 'updates') : 'stays',
      );
    }
    return steps;
  };
}

/**
 * The first screen of a page load, drawn like a move's new picture: behind the boot screen
 * (index.html), which stays until the screen's code (`ready`) and data are in. So a page load never
 * shows a blank frame, a loading block or rows that fill in after. Each wait is capped as a move's.
 */
export async function showFirstScreen(
  ready: Promise<void>,
  draw: () => void,
  boot: Element | null,
): Promise<void> {
  try {
    await ready;
    flushSync(draw);
    await whenLoaded(LOAD_WAIT_MS);
  } finally {
    boot?.remove();
  }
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
  const blocks = kind === 'swap' ? nameBlocks() : null;
  const frame = frameOf();
  const move = document.startViewTransition(async () => {
    flushSync(apply);
    await whenLoaded(LOAD_WAIT_MS);
    const steps = stepsOf(frame, frameOf());
    const swap = blocks?.();
    // A swap where no block goes, comes or moves only shows new values: nothing to draw.
    if (swap !== undefined && !swap.goes && !swap.comes && !swap.shift) move.skipTransition();
    if (steps.stays) root.dataset['navStays'] = '';
    if (steps.shift || swap?.shift === true) root.dataset['navShift'] = '';
    if (steps.adds || swap?.goes === false) root.dataset['navAdds'] = '';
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
