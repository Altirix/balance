/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from './config.js';
import { loadReviewConfig } from './design-review/config.js';

/**
 * Drift: how much of an app picture differs from its board, both showing the fixture data
 * (docs/design/fixture.json). The pictures are cut into square cells; a cell differs when one of
 * its pixels has no pixel within `shift` in the other picture that is within `threshold` of it in
 * every colour channel. The score is the share of
 * differing cells, in percent, over the board's area (board area the app picture does not cover
 * counts as differing).
 *
 * docs/design/drift.json lists the pairs whose drift is known and accepted, each with its reason.
 * Spec 49 scores every pair it takes and fails when a pair drifts more than allowed, or when a
 * listed pair now drifts much less (lower its entry, so the list keeps up with the app).
 */

export interface DriftEntry {
  /** Largest accepted score, in percent. */
  max: number;
  /** What differs, and why it is accepted for now (or the follow-up that fixes it). */
  why: string;
}

export interface DriftList {
  /** Score above `max` (or `default`) that still passes, in percentage points: run-to-run noise. */
  tolerance: number;
  /** A listed pair this many points under its `max` fails until the entry is lowered. */
  tighten: number;
  /** Largest score of a pair that is not listed. */
  default: number;
  /** Keyed `<screen id>.<theme>`. */
  accepted: Record<string, DriftEntry>;
}

/** The measure: cell size, colour difference that counts, and pixels of shift forgiven. */
export interface DriftCells {
  cell: number;
  threshold: number;
  shift: number;
}

export const DRIFT_LIST_PATH = resolve(REPO_ROOT, 'docs/design/drift.json');

export function loadDriftList(path = DRIFT_LIST_PATH): DriftList {
  return JSON.parse(readFileSync(path, 'utf8')) as DriftList;
}

/** The measure's settings, under `drift` in docs/design/review.config.json. */
export function loadDriftCells(): DriftCells {
  return loadReviewConfig().drift;
}

export const driftKey = (id: string, theme: string) => `${id}.${theme}`;

/** Why a pair's score fails (it drifts more than allowed), or undefined when it passes. */
export function driftProblem(key: string, score: number, list: DriftList): string | undefined {
  const entry = list.accepted[key];
  const max = entry?.max ?? list.default;
  if (score <= max + list.tolerance) return undefined;
  return entry === undefined
    ? `${key} drifts ${score}% from its board (unlisted pairs may drift ${max}%). Fix the app, or redraw the board from the fixture, or list it in docs/design/drift.json with the reason.`
    : `${key} drifts ${score}% from its board, more than the ${max}% accepted in docs/design/drift.json (${entry.why}).`;
}

/**
 * A warning when a pair drifts well under its entry, so the limit can be lowered. Never a
 * failure: a screen getting closer to its board is good news, not a broken build.
 */
export function driftSlack(key: string, score: number, list: DriftList): string | undefined {
  const entry = list.accepted[key];
  if (entry === undefined || score >= entry.max - list.tighten) return undefined;
  return `${key} now drifts only ${score}%: lower its max in docs/design/drift.json from ${entry.max}${score <= list.default ? ', or remove the entry' : ''}.`;
}

/** The note of an entry that `pnpm design:drift --accept` adds, until a person writes the reason. */
export const UNREVIEWED =
  'Not reviewed yet: compare the pair on docs/design/README.md and say what differs.';

/**
 * The list with the scores taken in: a pair over its allowance (or far under it) gets `max` of
 * its score rounded up to a whole percent; a listed pair now under `default` leaves the list.
 * Reasons already written are kept.
 */
export function acceptScores(list: DriftList, scores: Record<string, number>): DriftList {
  const accepted = { ...list.accepted };
  for (const [key, score] of Object.entries(scores)) {
    if (driftProblem(key, score, list) === undefined && driftSlack(key, score, list) === undefined)
      continue;
    if (score <= list.default) delete accepted[key];
    else accepted[key] = { max: Math.ceil(score), why: accepted[key]?.why ?? UNREVIEWED };
  }
  const sorted = Object.fromEntries(
    Object.entries(accepted).sort(([a], [b]) => a.localeCompare(b)),
  );
  return { ...list, accepted: sorted };
}

/** Entries of the list for screens that no longer exist. */
export function staleDriftEntries(list: DriftList, keys: Iterable<string>): string[] {
  const known = new Set(keys);
  return Object.keys(list.accepted).filter((key) => !known.has(key));
}

/** Anything with Playwright's `evaluate` (a test page or a tool page). */
interface Evaluates {
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
}

/** A box of a picture in pixels, from its top left corner. */
export interface PictureBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The drift score of two PNGs, in percent with one decimal, measured in the page's canvas.
 * `hidden`: boxes painted the same grey in both pictures before they are compared, for parts
 * that differ on every run (a time the server stamps), so they never move the score.
 */
export async function driftScore(
  page: Evaluates,
  app: Buffer,
  board: Buffer,
  cells: DriftCells,
  hidden: readonly PictureBox[] = [],
): Promise<number> {
  return page.evaluate(
    async ({ app, board, cell, threshold, shift, hidden }) => {
      const load = async (b64: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        return img;
      };
      const [a, z] = await Promise.all([load(app), load(board)]);
      const width = z.naturalWidth;
      const height = z.naturalHeight;
      const pixels = (img: HTMLImageElement) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx === null) throw new Error('no 2d canvas');
        ctx.fillStyle = '#ff00ff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0);
        ctx.fillStyle = '#808080';
        for (const box of hidden) ctx.fillRect(box.x, box.y, box.width, box.height);
        return ctx.getImageData(0, 0, width, height).data;
      };
      const p = pixels(a);
      const q = pixels(z);
      // A pixel is off when no pixel of the other picture within `shift` of it is close in colour,
      // so anti-aliasing and sub-pixel text do not count, but a move of more than `shift` does.
      const near = (from: Uint8ClampedArray, to: Uint8ClampedArray, x: number, y: number) => {
        const i = (y * width + x) * 4;
        for (let dy = -shift; dy <= shift; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -shift; dx <= shift; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            const j = (yy * width + xx) * 4;
            if (
              Math.abs((from[i] ?? 0) - (to[j] ?? 0)) <= threshold &&
              Math.abs((from[i + 1] ?? 0) - (to[j + 1] ?? 0)) <= threshold &&
              Math.abs((from[i + 2] ?? 0) - (to[j + 2] ?? 0)) <= threshold
            )
              return true;
          }
        }
        return false;
      };
      const cellOff = (cx: number, cy: number) => {
        for (let y = cy * cell; y < Math.min(height, (cy + 1) * cell); y++) {
          for (let x = cx * cell; x < Math.min(width, (cx + 1) * cell); x++) {
            if (!near(p, q, x, y) || !near(q, p, x, y)) return true;
          }
        }
        return false;
      };
      const across = Math.ceil(width / cell);
      const down = Math.ceil(height / cell);
      let differ = 0;
      for (let cy = 0; cy < down; cy++) {
        for (let cx = 0; cx < across; cx++) if (cellOff(cx, cy)) differ++;
      }
      return Math.round((1000 * differ) / (across * down)) / 10;
    },
    {
      app: app.toString('base64'),
      board: board.toString('base64'),
      cell: cells.cell,
      threshold: cells.threshold,
      shift: cells.shift,
      hidden: [...hidden],
    },
  );
}
