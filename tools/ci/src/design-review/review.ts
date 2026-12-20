import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { Page } from 'playwright';
import { REPO_ROOT } from '../config.js';
import type { ReviewConfig, Theme } from './config.js';
import { BOARDS_DIR, boardFile, loadDesignMap, type DesignScreen } from './map.js';
import { NAME_SHIM, withBrowser } from './pictures.js';
import { sheetCompare, sheetOutline, type Box } from './sheet-page.js';

/**
 * Review sheets: rows of labelled pictures side by side, the changed areas outlined on them. A
 * panel with `diffWith` is compared pixel by pixel with that panel of its row (for same-data
 * pairs: before and after); `boxes` adds areas by hand, for pairs whose data differ.
 */

interface Panel {
  label: string;
  /** A PNG; a panel with none shows `missing`. */
  image?: string;
  missing?: string;
  diffWith?: string;
  boxes?: Box[];
}

export interface Sheet {
  title?: string;
  /** `changed`: the "Changed:" line under the row title. */
  rows: { title?: string; changed?: string; panels: Panel[] }[];
  out: string;
}

const esc = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  );

function html(sheet: Sheet, config: ReviewConfig): string {
  const { panelWidth, highlight } = config.sheet;
  const rows = sheet.rows.map((row, r) => {
    const panels = row.panels.map((panel, p) => {
      const body =
        panel.image === undefined
          ? `<div class="missing" style="width:${panelWidth}px">${esc(panel.missing ?? 'No picture')}</div>`
          : `<div class="shot"><img data-row="${r}" data-panel="${p}" style="width:${panelWidth}px" src="data:image/png;base64,${readFileSync(panel.image).toString('base64')}"><canvas></canvas></div>`;
      return `<figure><figcaption>${esc(panel.label)}</figcaption>${body}</figure>`;
    });
    const changed =
      row.changed === undefined
        ? `<p class="changed" data-auto="${r}"></p>`
        : `<p class="changed"><b>Changed:</b> ${esc(row.changed)}</p>`;
    const title = row.title === undefined ? '' : `<h2>${esc(row.title)}</h2>`;
    return `<section>${title}${changed}<div class="panels">${panels.join('')}</div></section>`;
  });
  const title = sheet.title === undefined ? '' : `<h1>${esc(sheet.title)}</h1>`;
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; padding: 16px 20px; background: #f1f0ec; font: 14px system-ui, sans-serif; color: #222; width: max-content; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    h2 { font-size: 16px; margin: 18px 0 2px; }
    .legend { margin: 0 0 8px; color: #555; }
    .legend i { display: inline-block; width: 14px; height: 10px; border: 2px solid ${highlight}; vertical-align: -1px; }
    .changed { margin: 2px 0 8px; max-width: ${panelWidth * 3}px; }
    .panels { display: flex; gap: 24px; align-items: flex-start; }
    figure { margin: 0; }
    figcaption { display: inline-block; margin-bottom: 6px; padding: 3px 10px; border-radius: 999px; background: #26252b; color: #fff; font-weight: 600; }
    .shot { position: relative; width: max-content; line-height: 0; box-shadow: 0 0 0 1px #d8d6d0; }
    .shot canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
    .missing { height: 160px; display: grid; place-items: center; border: 2px dashed #bbb; color: #777; text-align: center; }
  </style><body>${title}<p class="legend"><i></i> outlined areas differ from the panel they are compared with</p>${rows.join('')}`;
}

async function renderOne(page: Page, sheet: Sheet, config: ReviewConfig): Promise<number[][]> {
  await page.setContent(html(sheet, config), { waitUntil: 'load' });
  await page.evaluate(NAME_SHIM);
  const rows = sheet.rows.map((row) => ({
    panels: row.panels.map((panel) => {
      const index = row.panels.findIndex((o) => o.label === panel.diffWith);
      return { diffWith: index < 0 ? undefined : index, boxes: panel.boxes ?? [] };
    }),
  }));
  const compared = await page.evaluate(sheetCompare, { rows, diff: config.diff });
  const found = await page.evaluate(sheetOutline, {
    rows,
    highlight: config.sheet.highlight,
    found: compared,
  });
  mkdirSync(dirname(sheet.out), { recursive: true });
  await page.screenshot({ path: sheet.out, fullPage: true });
  return found;
}

/** Renders each sheet to its PNG; returns the changed area count per sheet, row and panel. */
export async function composeSheets(sheets: Sheet[], config: ReviewConfig): Promise<number[][][]> {
  return withBrowser(async (browser) => {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 800 },
      deviceScaleFactor: config.sheet.scale,
    });
    const out: number[][][] = [];
    for (const sheet of sheets) out.push(await renderOne(page, sheet, config));
    return out;
  });
}

export interface RunOptions {
  base: string;
  themes: Theme[];
  /** Screen ids of docs/design/screens.json; empty for all. */
  screens: string[];
  out: string;
  before: boolean;
  /** Take new After pictures (else reuse the last ones in the output folder). */
  after: boolean;
  notes: Notes;
}

/** Per screen id: the "Changed:" text, and hand boxes per theme and panel label. */
export type Notes = Record<
  string,
  { changed?: string } & Partial<Record<Theme, Record<string, Box[]>>>
>;

function git(args: string[], cwd = REPO_ROOT): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}): number {
  console.log(`$ ${command} ${args.join(' ')}   (in ${cwd})`);
  return (
    spawnSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1
  );
}

const pngsIn = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png')) : [];

/** Runs spec 49 in a checkout and leaves `<screen>.<theme>.png` in `shots`. */
export function takeShots(
  checkout: string,
  shots: string,
  themes: Theme[],
  config: ReviewConfig,
): void {
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  const spec = ['specs/49-design-match.spec.ts', '--trace', 'off', '--reporter', 'line'];
  const status = run(
    'pnpm',
    ['--filter', '@balance/e2e', 'exec', 'playwright', 'test', ...spec],
    checkout,
    {
      DESIGN_SHOTS_DIR: shots,
      DESIGN_THEMES: themes.join(','),
      DESIGN_BOARD_DIRS: config.boardDirs.join(delimiter),
      DESIGN_COMPARE_DIR: '',
    },
  );
  // A failing design check still leaves its pictures; the sheet is what the person reviews.
  if (status !== 0)
    console.warn(`spec 49 failed in ${checkout} (exit ${status}); using the pictures it took`);
  if (pngsIn(shots).length === 0)
    console.warn(
      `no pictures from ${checkout}: its spec 49 may predate DESIGN_SHOTS_DIR (tests/e2e/support/design-shots.ts)`,
    );
}

/** Before pictures of the base commit, from the cache or a fresh worktree. */
function beforeShots(options: RunOptions, config: ReviewConfig): { dir: string; sha: string } {
  const sha = git(['rev-parse', '--short=10', options.base]);
  const dir = join(config.cacheDir, sha, 'shots');
  const have = pngsIn(dir);
  if (options.themes.every((t) => have.some((f) => f.endsWith(`.${t}.png`)))) {
    console.log(`Before: reusing pictures of ${options.base} (${sha}) from ${dir}`);
    return { dir, sha };
  }
  // Outside node_modules and the repo: Node will not load TypeScript from under node_modules.
  const tree = join(tmpdir(), 'balance-design-review', sha);
  if (existsSync(tree)) git(['worktree', 'remove', '--force', tree]);
  git(['worktree', 'add', '--detach', tree, sha]);
  try {
    if (run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], tree) !== 0)
      throw new Error(`pnpm install failed in the ${options.base} worktree`);
    takeShots(tree, dir, options.themes, config);
  } finally {
    git(['worktree', 'remove', '--force', tree]);
  }
  return { dir, sha };
}

/** One sheet per screen: a row per theme with Before | After | Board. */
function sheetFor(
  screen: DesignScreen,
  dirs: { before?: string; after: string },
  labels: { before: string; after: string },
  options: RunOptions,
  config: ReviewConfig,
): Sheet {
  const note = options.notes[screen.id] ?? {};
  const rows = options.themes.map((theme) => {
    const shot = (dir: string | undefined) => {
      const path = dir && join(dir, `${screen.id}.${theme}.png`);
      return path && existsSync(path) ? path : undefined;
    };
    const hand = note[theme] ?? {};
    const board = theme === 'dark' ? screen.boards.dark : screen.boards.light;
    const before: Panel[] =
      dirs.before === undefined
        ? []
        : [
            {
              label: labels.before,
              image: shot(dirs.before),
              missing: `No ${screen.id} screen on ${options.base}`,
              diffWith: labels.after,
              boxes: hand.Before,
            },
          ];
    const panels: Panel[] = [
      ...before,
      {
        label: labels.after,
        image: shot(dirs.after),
        missing: 'Not reached by spec 49',
        diffWith: dirs.before === undefined ? undefined : labels.before,
        boxes: hand.After,
      },
      {
        label: `Board: ${board ?? '(none)'}`,
        image:
          board === undefined
            ? undefined
            : [BOARDS_DIR, ...config.boardDirs].map((d) => boardFile(board, d)).find(Boolean),
        missing: `No picture of board ${board ?? '(none)'}`,
        boxes: hand.Board,
      },
    ];
    return { title: theme === 'light' ? 'Light' : 'Dark', changed: note.changed, panels };
  });
  return {
    title: `${screen.id} (${screen.route})`,
    rows,
    out: join(options.out, `${screen.id}.png`),
  };
}

/**
 * `pnpm design:review`: spec 49 takes every screen on this checkout (After) and on the base in a
 * temporary worktree (Before, cached per base commit), then one sheet per screen.
 */
export async function designReview(options: RunOptions, config: ReviewConfig): Promise<string[]> {
  const map = loadDesignMap();
  const unknown = options.screens.filter((id) => !map.screens.some((s) => s.id === id));
  if (unknown.length > 0) throw new Error(`not in docs/design/screens.json: ${unknown.join(', ')}`);
  const screens = map.screens.filter(
    (s) => options.screens.length === 0 || options.screens.includes(s.id),
  );
  const afterDir = join(options.out, 'shots', 'after');
  if (options.after || pngsIn(afterDir).length === 0)
    takeShots(REPO_ROOT, afterDir, options.themes, config);
  const before = options.before ? beforeShots(options, config) : undefined;
  const head = git(['rev-parse', '--short=10', 'HEAD']);
  const dirty = git(['status', '--porcelain']) === '' ? '' : ' + changes';
  const at = before === undefined || options.base === before.sha ? '' : ` @ ${before.sha}`;
  const labels = {
    before: `Before: ${options.base}${at}`,
    after: `After: ${git(['rev-parse', '--abbrev-ref', 'HEAD'])} @ ${head}${dirty}`,
  };
  const sheets = screens
    .filter((s) => existsSync(join(afterDir, `${s.id}.${options.themes[0] ?? 'light'}.png`)))
    .map((s) => sheetFor(s, { before: before?.dir, after: afterDir }, labels, options, config));
  const found = await composeSheets(sheets, config);
  sheets.forEach((sheet, i) => {
    const areas = (found[i] ?? []).map((row) => row[1] ?? 0);
    console.log(
      `${sheet.out}${before === undefined ? '' : `  (changed areas: ${areas.join(' / ')})`}`,
    );
  });
  return sheets.map((s) => s.out);
}
