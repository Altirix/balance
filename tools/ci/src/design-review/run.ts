import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { REPO_ROOT } from '../config.js';
import { loadDesignMap, BOARDS_DIR, boardFile, type DesignScreen } from '../design-map.js';
import { composeSheets, type Box, type Panel, type Row, type Sheet } from './compose.js';
import { fromRoot, type ReviewConfig } from './config.js';

/**
 * `pnpm design:review`: the review sheets of the design screens in one command.
 *
 * 1. After: e2e spec 49 runs on this checkout and saves a bare screenshot of every screen in
 *    each theme (DESIGN_SHOTS_DIR, tests/e2e/support/design-shots.ts).
 * 2. Before: the same on the base commit, in a temporary git worktree. Kept per base commit in
 *    the cache, so only the first run after the base moves pays for it.
 * 3. One sheet per screen: a row per theme with Before | After | Board, the areas that differ
 *    between Before and After outlined on both, and a "Changed:" line from the notes file.
 */

export interface RunOptions {
  base: string;
  themes: ('light' | 'dark')[];
  /** Screen ids from docs/design/screens.json; empty for all. */
  screens: string[];
  out: string;
  before: boolean;
  /** Take new After pictures (else reuse the last ones in the output folder). */
  after: boolean;
  /** "Changed:" text and hand boxes per screen, read from a JSON file. */
  notes: Notes;
}

/** Per screen id: the "Changed:" text, and boxes per theme and panel label. */
export type Notes = Record<
  string,
  { changed?: string } & Partial<Record<'light' | 'dark', Record<string, Box[]>>>
>;

function git(args: string[], cwd = REPO_ROOT): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}): number {
  console.log(`$ ${command} ${args.join(' ')}   (in ${cwd})`);
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  return result.status ?? 1;
}

function pngsIn(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png')) : [];
}

/** Runs spec 49 in a checkout and leaves `<screen>.<theme>.png` in `shots`. */
export function takeShots(
  checkout: string,
  shots: string,
  options: Pick<RunOptions, 'themes'>,
  config: ReviewConfig,
): void {
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  const status = run(
    'pnpm',
    [
      '--filter',
      '@balance/e2e',
      'exec',
      'playwright',
      'test',
      'specs/49-design-match.spec.ts',
      '--trace',
      'off',
      '--reporter',
      'line',
    ],
    checkout,
    {
      DESIGN_SHOTS_DIR: shots,
      DESIGN_THEMES: options.themes.join(','),
      DESIGN_BOARD_DIRS: config.boardDirs.map(fromRoot).join(delimiter),
      DESIGN_COMPARE_DIR: '',
    },
  );
  // A failing design check still leaves its pictures; the sheet is what the person reviews.
  if (status !== 0)
    console.warn(`spec 49 failed in ${checkout} (exit ${status}); using the pictures it took`);
  if (pngsIn(shots).length === 0) {
    console.warn(
      `no pictures from ${checkout}: its spec 49 may predate DESIGN_SHOTS_DIR (tests/e2e/support/design-shots.ts)`,
    );
  }
}

/** Before pictures of the base commit, from the cache or a fresh worktree. */
function beforeShots(options: RunOptions, config: ReviewConfig): { dir: string; sha: string } {
  const sha = git(['rev-parse', '--short=10', options.base]);
  const cache = join(fromRoot(config.cacheDir), sha);
  const dir = join(cache, 'shots');
  const wanted = options.themes;
  const have = pngsIn(dir);
  if (wanted.every((t) => have.some((f) => f.endsWith(`.${t}.png`)))) {
    console.log(`Before: reusing pictures of ${options.base} (${sha}) from ${dir}`);
    return { dir, sha };
  }
  // Outside node_modules and the repo: Node will not load TypeScript from under node_modules.
  const tree = join(tmpdir(), 'balance-design-review', sha);
  if (existsSync(tree)) git(['worktree', 'remove', '--force', tree]);
  git(['worktree', 'add', '--detach', tree, sha]);
  try {
    if (run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], tree) !== 0) {
      throw new Error(`pnpm install failed in the ${options.base} worktree`);
    }
    takeShots(tree, dir, options, config);
  } finally {
    git(['worktree', 'remove', '--force', tree]);
  }
  return { dir, sha };
}

function boardPicture(name: string | undefined, config: ReviewConfig): string | undefined {
  if (name === undefined) return undefined;
  return [BOARDS_DIR, ...config.boardDirs.map(fromRoot)]
    .map((dir) => boardFile(name, dir))
    .find((path) => path !== undefined);
}

function sheetFor(
  screen: DesignScreen,
  dirs: { before?: string; after: string },
  labels: { before: string; after: string },
  options: RunOptions,
  config: ReviewConfig,
): Sheet {
  const note = options.notes[screen.id] ?? {};
  const rows: Row[] = options.themes.map((theme) => {
    const shot = (dir: string | undefined) => {
      const path = dir === undefined ? undefined : join(dir, `${screen.id}.${theme}.png`);
      return path !== undefined && existsSync(path) ? path : undefined;
    };
    const hand = note[theme] ?? {};
    const board = theme === 'dark' ? screen.boards.dark : screen.boards.light;
    const panels: Panel[] = [];
    if (dirs.before !== undefined) {
      panels.push({
        label: labels.before,
        image: shot(dirs.before),
        missing: `No ${screen.id} screen on ${options.base}`,
        diffWith: labels.after,
        boxes: hand.Before,
      });
    }
    panels.push({
      label: labels.after,
      image: shot(dirs.after),
      missing: 'Not reached by spec 49',
      diffWith: dirs.before === undefined ? undefined : labels.before,
      boxes: hand.After,
    });
    panels.push({
      label: `Board: ${board ?? '(none)'}`,
      image: boardPicture(board, config),
      missing: `No picture of board ${board ?? '(none)'}`,
      boxes: hand.Board,
    });
    return { title: theme === 'light' ? 'Light' : 'Dark', changed: note.changed, panels };
  });
  return {
    title: `${screen.id} (${screen.route})`,
    rows,
    out: join(options.out, `${screen.id}.png`),
  };
}

/** Takes the pictures and writes the sheets; returns the paths written. */
export async function designReview(options: RunOptions, config: ReviewConfig): Promise<string[]> {
  const map = loadDesignMap();
  const unknown = options.screens.filter((id) => !map.screens.some((s) => s.id === id));
  if (unknown.length > 0) throw new Error(`not in docs/design/screens.json: ${unknown.join(', ')}`);
  const screens = map.screens.filter(
    (s) => options.screens.length === 0 || options.screens.includes(s.id),
  );

  const afterDir = join(options.out, 'shots', 'after');
  if (options.after || pngsIn(afterDir).length === 0)
    takeShots(REPO_ROOT, afterDir, options, config);
  const before = options.before ? beforeShots(options, config) : undefined;

  const head = git(['rev-parse', '--short=10', 'HEAD']);
  const dirty = git(['status', '--porcelain']) === '' ? '' : ' + changes';
  const labels = {
    before: `Before: ${options.base}${before === undefined || options.base === before.sha ? '' : ` @ ${before.sha}`}`,
    after: `After: ${git(['rev-parse', '--abbrev-ref', 'HEAD'])} @ ${head}${dirty}`,
  };
  const sheets = screens
    .filter((s) => existsSync(join(afterDir, `${s.id}.${options.themes[0] ?? 'light'}.png`)))
    .map((s) => sheetFor(s, { before: before?.dir, after: afterDir }, labels, options, config));
  const found = await composeSheets(sheets, config);
  sheets.forEach((sheet, i) => {
    const areas = (found[i] ?? []).map((row) => row[1] ?? 0);
    const summary = before === undefined ? '' : `  (changed areas: ${areas.join(' / ')})`;
    console.log(`${sheet.out}${summary}`);
  });
  return sheets.map((s) => s.out);
}
