import type { BrowserContext, Page } from '@playwright/test';

/*
 * Screen moves as the person sees them (apps/web/src/app/screen-move.ts, styles/motion.css). The
 * app draws each move as a view transition: every named part of the page (the screen, the page
 * beside a panel, the panel, the tab bar) has an old and a new picture. A recorder in the page
 * notes, for each part, what it showed before and after the move, pauses the move's animations
 * and steps through them to read each picture's opacity and offset, and reads the parts again a
 * moment after the move. The checks below turn that into the glitches people notice:
 *
 * - doubles up: two different pictures of one part show at once, one over the other;
 * - flickers: a part that did not change fades out and in anyway (the page beside a panel), or
 *   a block of the screen that is there before and after a change in place fades (a day opened
 *   in the Summary redraws By category and By member, which only show new values);
 * - jumps: a picture moves up or down as it comes in;
 * - fills in late: a screen moves in before its content is there, and the content pops in after;
 * - out of order: every move runs leave, then move, then enter (styles/motion.css). A part comes
 *   in while another is still going, or a part slides while another is still going or before
 *   the new one comes in (a panel closing over the list that already slides back);
 * - cut off: a part is cut at its box's edge while nothing is beside it there (the end of the
 *   list's search bar and its amounts as the list slides back from a closed expense).
 *
 * Sampling the paused animations reads the stylesheet's timing, not the machine's speed, so the
 * result is the same on every run.
 */

interface Part {
  text: string;
  /** Where the part sat on the page. */
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Block {
  text: string;
  /** The named part the block is drawn in: its own name, or its nearest named parent's. */
  part: string;
}

interface Sample {
  /** Opacity, 0 when the picture is hidden. */
  o: number;
  /** Offset of the picture, in pixels. */
  x: number;
  y: number;
  /** Width of a part's group (the box both its pictures sit in). */
  w?: number;
  /** Where a picture is painted on the page (after its group's clip), when it shows. */
  box?: { l: number; t: number; r: number; b: number };
  /** Where the whole picture would be painted, before its group's clip. */
  full?: { l: number; t: number; r: number; b: number };
}

export interface RecordedMove {
  /** The kind marked on <html> (forward, back, across, swap, page, theme). */
  kind: string;
  /** The URL the move went to. */
  to: string;
  old: Record<string, Part>;
  new: Record<string, Part> | null;
  /** The screen's blocks (each child of its section and of the side column) before and after,
   * by key: what each showed and the part it is drawn in. */
  blocks: { old: Record<string, Block>; new: Record<string, Block> | null };
  /** The new parts' text a moment after the move ended. */
  later: Record<string, string> | null;
  /** Each step: per `old:name` / `new:name`, what the picture showed; per `group:name`, where
   * the part's box was. */
  samples: Record<string, Sample>[];
  skipped: boolean;
}

/** How long after a move the parts are read again: content that came later shows by then. */
const SETTLE_MS = 600;

/** Runs in the page before the app: wraps document.startViewTransition to record every move. */
function recorder(settleMs: number): void {
  const moves: unknown[] = [];
  const readPending: (() => void)[] = [];
  Object.assign(window, { __moves: moves });
  const start = Document.prototype.startViewTransition;
  if (typeof start !== 'function') return;

  const named = () => {
    const found = new Map<string, Element>();
    for (const element of document.querySelectorAll('*')) {
      const name = getComputedStyle(element).viewTransitionName;
      if (name !== '' && name !== 'none') found.set(name, element);
    }
    return found;
  };
  const textOf = (element: Element) =>
    (element instanceof HTMLElement ? element.innerText : (element.textContent ?? ''))
      .replace(/\s+/g, ' ')
      .trim();
  const describe = (parts: Map<string, Element>) =>
    Object.fromEntries(
      [...parts].map(([name, element]) => {
        const box = element.getBoundingClientRect();
        return [
          name,
          {
            text: textOf(element),
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          },
        ];
      }),
    );

  const partOf = (element: Element | null): string => {
    for (let at = element; at !== null; at = at.parentElement) {
      const name = getComputedStyle(at).viewTransitionName;
      if (name !== '' && name !== 'none') return name;
    }
    return 'root';
  };
  // The same blocks, and keys, as app/screen-move.ts: a test that reads them another way would
  // miss a block the app leaves out.
  const blocks = () => {
    const found: Record<string, { text: string; part: string }> = {};
    const holders = document.querySelectorAll(
      '#main > :not(.app-desk), #main > .app-desk > .app-desk__main > *, #main > .app-desk > .app-side',
    );
    for (const holder of holders) {
      for (const block of holder.children) {
        const base =
          block.id ||
          block.getAttribute('aria-labelledby') ||
          `${block.tagName}.${block.classList[0] ?? ''}`;
        let key = base;
        for (let n = 1; key in found; n++) key = `${base}-${n}`;
        found[key] = { text: textOf(block), part: partOf(block) };
      }
    }
    return found;
  };

  const sample = (move: { old: object; new: object | null; samples: object[] }) => {
    const animations = document.documentElement.getAnimations({ subtree: true }).filter((a) => {
      const effect = a.effect as KeyframeEffect | null;
      return effect?.pseudoElement?.startsWith('::view-transition') === true;
    });
    let end = 0;
    for (const animation of animations) {
      animation.pause();
      end = Math.max(end, Number(animation.effect?.getComputedTiming().endTime ?? 0));
    }
    const names = new Set([...Object.keys(move.old), ...Object.keys(move.new ?? {})]);
    for (let t = 0; t <= end; t += 10) {
      for (const animation of animations) animation.currentTime = t;
      const row: Record<string, Sample> = {};
      for (const name of names) {
        const group = getComputedStyle(
          document.documentElement,
          `::view-transition-group(${name})`,
        );
        const at = new DOMMatrix(group.transform === 'none' ? undefined : group.transform);
        const w = parseFloat(group.width) || 0;
        const h = parseFloat(group.height) || 0;
        row[`group:${name}`] = { o: 1, x: at.m41, y: at.m42, w };
        const clips = group.overflow !== 'visible';
        for (const side of ['old', 'new']) {
          const style = getComputedStyle(
            document.documentElement,
            `::view-transition-${side}(${name})`,
          );
          const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
          const o = style.display === 'none' ? 0 : Number(style.opacity);
          // A picture keeps its own size, pinned to its group's top left (styles/motion.css).
          const l = at.m41 + matrix.m41;
          const t = at.m42 + matrix.m42;
          const size = (side === 'old' ? move.old : move.new) as Record<
            string,
            { width: number; height: number }
          > | null;
          const own = size?.[name];
          const box =
            own === undefined
              ? undefined
              : {
                  l: clips ? Math.max(l, at.m41) : l,
                  t: clips ? Math.max(t, at.m42) : t,
                  r: clips ? Math.min(l + own.width, at.m41 + w) : l + own.width,
                  b: clips ? Math.min(t + own.height, at.m42 + h) : t + own.height,
                };
          const full =
            own === undefined ? undefined : { l, t, r: l + own.width, b: t + own.height };
          row[`${side}:${name}`] = { o, x: matrix.m41, y: matrix.m42, box, full };
        }
      }
      move.samples.push(row);
    }
    for (const animation of animations) animation.play();
  };

  Document.prototype.startViewTransition = function (
    this: Document,
    arg?: ViewTransitionUpdateCallback | StartViewTransitionOptions,
  ) {
    for (const read of readPending.splice(0)) read();
    const update = typeof arg === 'function' ? arg : arg?.update;
    const move = {
      kind: document.documentElement.dataset['nav'] ?? '',
      to: '',
      old: describe(named()),
      new: null as Record<string, unknown> | null,
      blocks: { old: blocks(), new: null as Record<string, unknown> | null },
      later: null as Record<string, string> | null,
      samples: [] as object[],
      skipped: false,
    };
    moves.push(move);
    let after = new Map<string, Element>();
    const transition = start.call(this, async () => {
      await update?.();
      after = named();
      move.to = location.pathname;
      move.new = describe(after);
      move.blocks.new = blocks();
    });
    transition.ready.then(
      () => sample(move),
      () => {
        move.skipped = true;
      },
    );
    // Read once, a moment after the move: the parts outlive the move (the next screen reuses
    // them), so a move that starts first reads them before it changes anything.
    const read = () => {
      move.later ??= Object.fromEntries([...after].map(([name, el]) => [name, textOf(el)]));
    };
    readPending.push(read);
    const settle = () => setTimeout(read, settleMs);
    transition.finished.then(settle, settle);
    return transition;
  };
}

/** Lets moves animate in this page (devices run under reduced motion) and records them. */
export async function recordMoves(context: BrowserContext, page: Page): Promise<void> {
  await context.addInitScript(recorder, SETTLE_MS);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
}

/** Waits until every move so far has settled, so the next one starts on a still page. */
export async function settled(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      ((window as unknown as { __moves?: RecordedMove[] }).__moves ?? []).every(
        (move) => move.skipped || move.later !== null,
      ),
    undefined,
    { timeout: 10_000 },
  );
}

/** The moves recorded since the last call, once each has settled. */
export async function takeMoves(page: Page): Promise<RecordedMove[]> {
  await settled(page);
  return page.evaluate(() => {
    const store = window as unknown as { __moves: RecordedMove[] };
    return store.__moves.splice(0);
  });
}

/** Most of a part's text is the same, and its size: one picture over the other does not show. */
function same(a: Part, b: Part): boolean {
  return (
    a.text === b.text && Math.abs(a.width - b.width) <= 2 && Math.abs(a.height - b.height) <= 2
  );
}

/** The glitches of one move, in words, or none. */
export function glitchesOf(move: RecordedMove): string[] {
  if (move.skipped || move.new === null) return [];
  const found = new Set<string>();
  const at = `${move.kind} move to ${move.to}`;
  const names = new Set([...Object.keys(move.old), ...Object.keys(move.new)]);
  for (const name of names) {
    // The whole page under the named parts changes on every move (the header's current tab);
    // it is only a part of its own when nothing else is named (a move to another frame).
    if (name === 'root' && move.kind !== 'page') continue;
    const before = move.old[name];
    const after = move.new[name];
    const pictures = move.samples.map((row) => ({
      old: row[`old:${name}`],
      new: row[`new:${name}`],
    }));
    for (const side of ['old', 'new'] as const) {
      if ((side === 'old' ? before : after) === undefined) continue;
      const jump = Math.max(
        0,
        ...pictures.map((p) => {
          const picture = p[side];
          return picture !== undefined && picture.o > 0.05 ? Math.abs(picture.y) : 0;
        }),
      );
      if (jump > 1) found.add(`${at}: the ${side} ${name} jumps ${Math.round(jump)}px`);
    }
    if (before === undefined || after === undefined) continue;
    if (same(before, after)) {
      const dip = Math.min(...pictures.map((p) => (p.old?.o ?? 0) + (p.new?.o ?? 0)));
      if (dip < 0.9)
        found.add(`${at}: ${name} did not change but flickers (down to ${dip.toFixed(2)})`);
    } else {
      const both = Math.max(
        ...pictures.map((p) =>
          p.old !== undefined && p.new !== undefined ? Math.min(p.old.o, p.new.o) : 0,
        ),
      );
      if (both > 0.2)
        found.add(`${at}: ${name} doubles up, old and new at once (${both.toFixed(2)})`);
    }
  }
  for (const glitch of blocksOf(move, at)) found.add(glitch);
  for (const glitch of orderOf(move, at)) found.add(glitch);
  for (const glitch of overlapsOf(move, at)) found.add(glitch);
  for (const glitch of cutsOf(move, at)) found.add(glitch);
  for (const [name, part] of Object.entries(move.new)) {
    if (name === 'root') continue;
    const later = move.later?.[name];
    if (later !== undefined && later.length > part.text.length * 1.3 + 80) {
      found.add(
        `${at}: ${name} fills in after it moved in (${part.text.length} then ${later.length} characters)`,
      );
    }
  }
  return [...found];
}

/**
 * The parts drawn for blocks that are on the screen before and after a swap: the same card
 * showing new values (By category when a day opens). They update in place, never fade.
 */
function updatedOf(move: RecordedMove): Set<string> {
  const found = new Set<string>();
  if (move.kind !== 'swap') return found;
  for (const [key, block] of Object.entries(move.blocks.new ?? {})) {
    if (move.blocks.old[key] !== undefined && block.part !== 'root') found.add(block.part);
  }
  return found;
}

/**
 * A change in place (a swap, a pick in the side column): a block of the screen that is there
 * before and after a swap (or that shows the same after a pick) stays in view all through,
 * showing its new values in place: neither it nor the part around it fades out and in. Only the
 * blocks that go or come fade. A move to another screen fades the whole screen on purpose.
 */
function blocksOf(move: RecordedMove, at: string): string[] {
  const found: string[] = [];
  if (move.kind !== 'swap' && move.kind !== 'side') return found;
  for (const [key, block] of Object.entries(move.blocks.new ?? {})) {
    const old = move.blocks.old[key];
    if (old === undefined || block.text === '') continue;
    if (move.kind === 'side' && old.text !== block.text) continue;
    const part = block.part;
    if (move.old[part] === undefined && (move.new ?? {})[part] === undefined) continue;
    const dip = Math.min(
      ...move.samples.map((row) => (row[`old:${part}`]?.o ?? 0) + (row[`new:${part}`]?.o ?? 0)),
    );
    if (dip < 0.9) {
      const what = old.text === block.text ? 'did not change' : 'only shows new values';
      found.push(`${at}: ${key} ${what} but fades with ${part} (down to ${dip.toFixed(2)})`);
    }
  }
  return found;
}

/** A picture shows when it is drawn at more than this opacity. */
const SHOWS = 0.05;

/**
 * Leave, then move, then enter: no part comes in while another still goes, and no part slides
 * while another still goes or after one has started to come in.
 */
function orderOf(move: RecordedMove, at: string): string[] {
  const fresh = move.new ?? {};
  const names = [...new Set([...Object.keys(move.old), ...Object.keys(fresh)])].filter(
    (name) => name !== 'root' || move.kind === 'page',
  );
  // A part that shows the same before and after neither goes nor comes: it stays (and may move,
  // or take a new width).
  // A block updated in place by a swap stays too: its new values show as what leaves has gone.
  const updated = updatedOf(move);
  const changes = names.filter(
    (name) => move.old[name]?.text !== fresh[name]?.text && !updated.has(name),
  );
  const found = new Set<string>();
  let last: Record<string, Sample> | undefined;
  for (const row of move.samples) {
    // A part with no old (or new) picture has none to show: its pseudo-element reads as default.
    const going = changes.filter(
      (name) => move.old[name] !== undefined && (row[`old:${name}`]?.o ?? 0) > SHOWS,
    );
    const coming = changes.filter(
      (name) => fresh[name] !== undefined && (row[`new:${name}`]?.o ?? 0) > SHOWS,
    );
    const moving = names.filter((name) => {
      const now = row[`group:${name}`];
      const then = last?.[`group:${name}`];
      return (
        now !== undefined &&
        then !== undefined &&
        (Math.abs(now.x - then.x) > 0.5 ||
          Math.abs(now.y - then.y) > 0.5 ||
          Math.abs((now.w ?? 0) - (then.w ?? 0)) > 0.5)
      );
    });
    last = row;
    for (const comes of coming) {
      for (const goes of going) {
        if (goes !== comes) found.add(`${at}: ${comes} comes in before ${goes} has gone`);
      }
      for (const moves of moving) found.add(`${at}: ${comes} comes in while ${moves} still moves`);
    }
    // A part that stays but sits elsewhere after the move must hold its old place while
    // anything still goes (an instant jump shows no motion between two steps).
    const ahead = names.filter((name) => {
      const before = move.old[name];
      const box = row[`group:${name}`];
      if (before === undefined || fresh[name] === undefined || box === undefined) return false;
      return Math.abs((box.w ?? 0) - before.width) > 2 || Math.abs(box.x - before.left) > 2;
    });
    for (const moves of new Set([...moving, ...ahead])) {
      for (const goes of going) found.add(`${at}: ${moves} moves before ${goes} has gone`);
    }
  }
  return [...found];
}

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** How much two boxes cover each other, in pixels across (0 when they do not meet). */
function overlap(a: Box, b: Box): number {
  const across = Math.min(a.r, b.r) - Math.max(a.l, b.l);
  const down = Math.min(a.b, b.b) - Math.max(a.t, b.t);
  return across > 0 && down > 0 ? across : 0;
}

function boxOf(part: Part | undefined): Box | null {
  return part === undefined
    ? null
    : { l: part.left, t: part.top, r: part.left + part.width, b: part.top + part.height };
}

/**
 * No part is drawn over another while they move, unless the page has them over each other before
 * or after too (the tab bar over the foot of a screen): the page beside a closing panel that
 * takes its new width at once is drawn over the panel on its way out.
 */
function overlapsOf(move: RecordedMove, at: string): string[] {
  const fresh = move.new ?? {};
  const names = [...new Set([...Object.keys(move.old), ...Object.keys(fresh)])].filter(
    (name) => name !== 'root',
  );
  const found = new Set<string>();
  for (const a of names) {
    for (const b of names) {
      if (a >= b) continue;
      const pairs: [Box | null, Box | null][] = [
        [boxOf(move.old[a]), boxOf(move.old[b])],
        [boxOf(fresh[a]), boxOf(fresh[b])],
      ];
      const already = Math.max(
        0,
        ...pairs.map(([x, y]) => (x !== null && y !== null ? overlap(x, y) : 0)),
      );
      for (const row of move.samples) {
        for (const sa of ['old', 'new'] as const) {
          for (const sb of ['old', 'new'] as const) {
            const pa = row[`${sa}:${a}`];
            const pb = row[`${sb}:${b}`];
            if (pa?.box === undefined || pb?.box === undefined) continue;
            if (pa.o <= SHOWS || pb.o <= SHOWS) continue;
            if (overlap(pa.box, pb.box) > already + 2) {
              found.add(`${at}: ${a} is drawn over ${b}`);
            }
          }
        }
      }
    }
  }
  return [...found];
}

/**
 * A part's box cuts its picture only to keep it off another part: a picture cut where nothing
 * else shows (the list sliding back from a closed panel, its new width cut at the old one) loses
 * its edge for the whole slide, then pops back.
 */
function cutsOf(move: RecordedMove, at: string): string[] {
  const fresh = move.new ?? {};
  const names = [...new Set([...Object.keys(move.old), ...Object.keys(fresh)])].filter(
    (name) => name !== 'root',
  );
  const worst = new Map<string, number>();
  for (const row of move.samples) {
    for (const name of names) {
      for (const side of ['old', 'new'] as const) {
        const picture = row[`${side}:${name}`];
        if (picture?.box === undefined || picture.full === undefined || picture.o <= SHOWS)
          continue;
        const { box, full } = picture;
        const cut = Math.max(box.l - full.l, full.r - box.r, box.t - full.t, full.b - box.b);
        if (cut <= 2) continue;
        const beside = names.some(
          (other) =>
            other !== name &&
            (['old', 'new'] as const).some((s) => {
              const there = row[`${s}:${other}`];
              return there?.box !== undefined && there.o > SHOWS && overlap(full, there.box) > 0;
            }),
        );
        if (!beside) worst.set(name, Math.max(worst.get(name) ?? 0, cut));
      }
    }
  }
  return [...worst].map(
    ([name, cut]) =>
      `${at}: ${name} is cut off (up to ${Math.round(cut)}px) with nothing beside it`,
  );
}
