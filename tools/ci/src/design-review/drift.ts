/// <reference lib="dom" />
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJson, readJson } from '../config.js';
import { DESIGN_DIR, loadReviewConfig, THEMES, type DriftCells } from './config.js';
import { loadDesignMap } from './map.js';

/**
 * Drift: how much of an app picture differs from its board, both showing the fixture data. The
 * pictures are cut into square cells; a cell differs when one of its pixels has no pixel within
 * `shift` in the other picture that is within `threshold` of it in every colour channel. The
 * score is the share of differing cells, in percent, over the board's area.
 *
 * docs/design/drift.json lists the pairs whose drift is accepted, each with its reason. Spec 49
 * fails a pair that drifts more than allowed, and warns when a listed pair drifts much less.
 */

export interface DriftList {
  /** Score above `max` (or `default`) that still passes, in points: run-to-run noise. */
  tolerance: number;
  /** A listed pair this many points under its `max` warns until the entry is lowered. */
  tighten: number;
  /** Largest score of a pair that is not listed. */
  default: number;
  /** Keyed `<screen id>.<theme>`. */
  accepted: Record<string, { max: number; why: string }>;
}

export type { DriftCells };
type Scores = Record<string, number>;

export const DRIFT_LIST_PATH = join(DESIGN_DIR, 'drift.json');
export const loadDriftList = (path = DRIFT_LIST_PATH) => readJson<DriftList>(path);
export const loadDriftCells = (): DriftCells => loadReviewConfig().drift;
export const driftKey = (id: string, theme: string) => `${id}.${theme}`;

/** Why a pair's score fails, or undefined when it passes. */
export function driftProblem(key: string, score: number, list: DriftList): string | undefined {
  const entry = list.accepted[key];
  const max = entry?.max ?? list.default;
  if (score <= max + list.tolerance) return undefined;
  return entry === undefined
    ? `${key} drifts ${score}% from its board (unlisted pairs may drift ${max}%). Fix the app, or redraw the board from the fixture, or list it in docs/design/drift.json with the reason.`
    : `${key} drifts ${score}% from its board, more than the ${max}% accepted in docs/design/drift.json (${entry.why}).`;
}

/** A warning (never a failure) when a pair drifts well under its entry. */
export function driftSlack(key: string, score: number, list: DriftList): string | undefined {
  const entry = list.accepted[key];
  if (entry === undefined || score >= entry.max - list.tighten) return undefined;
  return `${key} now drifts only ${score}%: lower its max in docs/design/drift.json from ${entry.max}${score <= list.default ? ', or remove the entry' : ''}.`;
}

export const UNREVIEWED =
  'Not reviewed yet: compare the pair on docs/design/README.md and say what differs.';

/**
 * The list with the scores taken in: a pair that fails or warns gets `max` of its score rounded
 * up; a pair now under `default` leaves the list. Reasons already written are kept.
 */
export function acceptScores(list: DriftList, scores: Scores): DriftList {
  const accepted = { ...list.accepted };
  for (const [key, score] of Object.entries(scores)) {
    if (driftProblem(key, score, list) === undefined && driftSlack(key, score, list) === undefined)
      continue;
    if (score <= list.default) delete accepted[key];
    else accepted[key] = { max: Math.ceil(score), why: accepted[key]?.why ?? UNREVIEWED };
  }
  const sorted = Object.entries(accepted).sort(([a], [b]) => a.localeCompare(b));
  return { ...list, accepted: Object.fromEntries(sorted) };
}

export function staleDriftEntries(list: DriftList, keys: Iterable<string>): string[] {
  const known = new Set(keys);
  return Object.keys(list.accepted).filter((key) => !known.has(key));
}

/** CI's "Print drift scores" step writes this mark, then the scores as one line of JSON. */
export const SCORES_MARK = 'DESIGN_DRIFT_SCORES ';

/** The scores in a CI job log. The step's own script is echoed too: only `mark{` holds them. */
export function scoresFromLog(log: string): Scores {
  const line = log.split('\n').find((l) => l.includes(`${SCORES_MARK}{`));
  if (line === undefined) throw new Error(`No "${SCORES_MARK.trim()}" line in the log.`);
  return parseJson<Scores>(line.slice(line.indexOf(`${SCORES_MARK}{`) + SCORES_MARK.length));
}

/** `pnpm design:drift --shots <dir>`: the `scores*.json` spec 49 (or each CI e2e half) wrote. */
export function designDrift(shots: string, accept: boolean): string[] {
  const files = readdirSync(shots).filter((f) => /^scores(-[\w-]+)?\.json$/.test(f));
  if (files.length === 0) throw new Error(`No scores.json in ${shots}.`);
  return driftReport(
    files.map((f) => readJson<Scores>(join(shots, f))),
    accept,
  );
}

/** `pnpm design:drift --log <file>...`: CI's own scores, from the log of each e2e half. */
export function designDriftFromLog(logs: string[], accept: boolean): string[] {
  const found = logs
    .map((log) => readFileSync(log, 'utf8'))
    .filter((text) => text.includes(`${SCORES_MARK}{`));
  if (found.length === 0) throw new Error(`No "${SCORES_MARK.trim()}" line in the logs.`);
  return driftReport(found.map(scoresFromLog), accept);
}

/** The scores worst first, with what fails or warns; `accept` writes them into drift.json. */
function driftReport(parts: Scores[], accept: boolean): string[] {
  const scores = parts.reduce<Scores>((all, part) => ({ ...all, ...part }), {});
  const list = loadDriftList();
  const lines = Object.entries(scores)
    .sort(([, a], [, b]) => b - a)
    .map(([key, score]) => {
      const problem = driftProblem(key, score, list);
      const slack = driftSlack(key, score, list);
      const note = problem ? `  FAILS: ${problem}` : slack ? `  WARNS: ${slack}` : '';
      return `${String(score).padStart(5)}%  ${key}${note}`;
    });
  const keys = loadDesignMap().screens.flatMap((s) => THEMES.map((t) => driftKey(s.id, t)));
  if (accept) {
    const next = acceptScores(list, scores);
    for (const key of staleDriftEntries(next, keys)) delete next.accepted[key];
    writeFileSync(DRIFT_LIST_PATH, `${JSON.stringify(next, null, 2)}\n`);
  }
  return [...lines, ...staleDriftEntries(list, keys).map((key) => `stale entry: ${key}`)];
}

/** Anything with Playwright's `evaluate` (a test page or a tool page). */
interface Evaluates {
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
}

export interface PictureBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The drift score of two PNGs, in percent with one decimal, measured in the page's canvas.
 * `hidden` boxes are painted the same grey in both first (parts that differ on every run).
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
      // Within `shift`, so anti-aliasing and sub-pixel text do not count but a real move does.
      const near = (from: Uint8ClampedArray, to: Uint8ClampedArray, x: number, y: number) => {
        const i = (y * width + x) * 4;
        for (let yy = Math.max(0, y - shift); yy <= Math.min(height - 1, y + shift); yy++) {
          for (let xx = Math.max(0, x - shift); xx <= Math.min(width - 1, x + shift); xx++) {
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
      for (let cy = 0; cy < down; cy++)
        for (let cx = 0; cx < across; cx++) if (cellOff(cx, cy)) differ++;
      return Math.round((1000 * differ) / (across * down)) / 10;
    },
    { app: app.toString('base64'), board: board.toString('base64'), ...cells, hidden: [...hidden] },
  );
}
