import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { chromium, type Page } from 'playwright';
import { chromiumLaunchOptions } from '../chromium.js';
import { REPO_ROOT } from '../config.js';
import { driftScore, type DriftCells } from '../design-drift.js';
import { BOARDS_DIR, PICTURE_FOLDERS, loadDesignFixture, type Viewport } from '../design-map.js';
import { fillBoard, type BoardPage } from './board-template.js';
import { fromRoot, type ReviewConfig } from './config.js';
import { readIfThere } from './docs.js';

/**
 * The design boards in the repository (docs/design/canvas) and their pictures (docs/design/boards).
 *
 * The canvas "Balance redesign mockup" shows the files of docs/design/canvas: one `.dc.html` page
 * per board, the canvas layout (canvas.json) and the fonts and pictures the pages load as
 * `/_blob/<id>` (assets/<id>.<ext>). The repository is their source: a board changes in a pull
 * request, and the canvas is published again from main. `pnpm design:boards` draws every board
 * into its PNG; `--check` (CI) fails when a picture is stale, a board has the wrong size, a light
 * board has no dark one, or a picture has no board.
 */

export interface BoardsConfig {
  /** The canvas files: `boards/<Board>.dc.html`, `canvas.json`, `assets/<blob id>.<ext>`. */
  canvasDir: string;
  /**
   * The Chromium version the pictures are drawn with (Playwright's own build, as in CI). Another
   * build draws text a little differently, so `--check` refuses to compare with one.
   */
  chromium: string;
  /** The fontconfig file Chromium draws with: the only system fonts it sees (tools/ci/board-fonts). */
  fonts: string;
  /**
   * Drift score (percent of cells, the `drift` measure) above which a committed picture counts as
   * stale. The measure forgives anti-aliasing and 1-pixel shifts, so machines that draw text
   * slightly differently agree.
   */
  staleAbove: number;
  /** Boards that keep their own size instead of the phone or desktop window ("Part*" matches a prefix). */
  ownSize: string[];
  /** Light boards with no dark board, each with why. */
  noDark: Record<string, string>;
  /** Canvas pages that are not boards of their own (they only show another board), with why. */
  notBoards: Record<string, string>;
  /** Pictures kept without a board on the canvas (screens.json still names them), with why. */
  retired: Record<string, string>;
}

interface Source {
  head: string;
  body: string;
  code: string;
  props: Record<string, unknown>;
}

const DEFAULT_CODE = 'class Component extends DCLogic { renderVals() { return {}; } }';

/** A board page's styles, markup, logic and props (its `$preview` is the board's size). */
export function parseBoard(html: string): Source {
  const head = /<helmet>([\s\S]*?)<\/helmet>/.exec(html)?.[1] ?? '';
  const body = /<\/helmet>([\s\S]*?)<\/x-dc>/.exec(html)?.[1] ?? '';
  const script = /<script([^>]*type="text\/x-dc"[^>]*)>([\s\S]*?)<\/script>/.exec(html);
  const attrs = script?.[1] ?? '';
  const raw = /data-props='([^']*)'/.exec(attrs)?.[1] ?? /data-props="([^"]*)"/.exec(attrs)?.[1];
  const props = raw === undefined ? {} : (JSON.parse(unescapeHtml(raw)) as Record<string, unknown>);
  return { head, body, code: script?.[2] ?? DEFAULT_CODE, props };
}

function unescapeHtml(text: string): string {
  return text
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/** The board's size, from its `$preview` prop. */
export function boardSize(source: Source): Viewport | undefined {
  const preview = source.props.$preview as Viewport | undefined;
  return preview === undefined ? undefined : { width: preview.width, height: preview.height };
}

const matches = (name: string, patterns: string[]) =>
  patterns.some((p) => (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p));

/** Light or dark: a dark board's name ends in Dark (the Balances board pair is Main, BalancesDark). */
export function boardTheme(name: string): 'light' | 'dark' {
  return name.endsWith('Dark') ? 'dark' : 'light';
}

/** The light board a dark one belongs to. */
export function lightOf(dark: string): string {
  return dark === 'BalancesDark' ? 'Main' : dark.slice(0, -'Dark'.length);
}

/** Where a board's picture goes: `<theme>/<mobile|desktop>/<Board>.png` under `root`. */
export function boardPicture(name: string, size: Viewport, root = BOARDS_DIR): string {
  const window = size.width >= 1000 ? 'desktop' : 'mobile';
  return join(root, boardTheme(name), window, `${name}.png`);
}

interface BoardFile {
  name: string;
  source: Source;
  size: Viewport;
}

export function readBoards(dir: string): Map<string, Source> {
  const boards = new Map<string, Source>();
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.dc.html'))
    .sort()) {
    boards.set(basename(file, '.dc.html'), parseBoard(readFileSync(join(dir, file), 'utf8')));
  }
  return boards;
}

type Windows = { phone: Viewport; desktop: Viewport };

/** Boards not at the phone or desktop window size (unless they keep their own). */
function sizeProblems(
  sources: Map<string, Source>,
  boards: string[],
  config: BoardsConfig,
  windows: Windows,
): string[] {
  return boards.flatMap((name) => {
    const size = boardSize(sources.get(name) as Source);
    if (size === undefined) return [`${name}: no $preview size`];
    if (matches(name, config.ownSize)) return [];
    const want = size.width >= 1000 ? windows.desktop : windows.phone;
    return size.width === want.width && size.height === want.height
      ? []
      : [
          `${name} is ${size.width}×${size.height}, not ${want.width}×${want.height} (or list it under ownSize)`,
        ];
  });
}

const darkOf = (light: string) => (light === 'Main' ? 'BalancesDark' : `${light}Dark`);

/** Light boards with no dark board, and noDark entries that have one now. */
function darkProblems(boards: string[], config: BoardsConfig): string[] {
  const names = new Set(boards);
  const missing = boards
    .filter(
      (name) =>
        boardTheme(name) === 'light' && !(name in config.noDark) && !names.has(darkOf(name)),
    )
    .map((name) => `${name} has no dark board ${darkOf(name)} (or list it under noDark)`);
  const stale = Object.keys(config.noDark)
    .filter((name) => names.has(darkOf(name)))
    .map((name) => `noDark lists ${name}, which has a dark board now`);
  return [...missing, ...stale];
}

/** Everything wrong with the boards' names and sizes, before any drawing. */
export function boardProblems(
  sources: Map<string, Source>,
  config: BoardsConfig,
  windows: Windows,
): string[] {
  const boards = [...sources.keys()].filter((n) => !(n in config.notBoards));
  const unknown = Object.keys(config.notBoards)
    .filter((name) => !sources.has(name))
    .map((name) => `notBoards lists ${name}, which is not on the canvas`);
  return [
    ...unknown,
    ...sizeProblems(sources, boards, config, windows),
    ...darkProblems(boards, config),
  ];
}

/** Board pictures in docs/design/boards. */
function picturesOnDisk(root: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const folder of PICTURE_FOLDERS) {
    const dir = join(root, folder);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.png'))) {
      found.set(basename(file, '.png'), join(dir, file));
    }
  }
  return found;
}

const INTER = { 400: 'inter-400', 500: 'inter-500', 600: 'inter-600' } as const;

/**
 * Draws one board in `page`, as the canvas does: `{{ }}` values from the board's logic,
 * `<sc-for>`, `<sc-if>` and `<dc-import>` of another board. Fonts and pictures come from the
 * repository, never the network, so a picture is the same on every machine.
 */
async function drawBoard(page: Page, name: string, sources: Map<string, Source>): Promise<void> {
  const registry: Record<string, BoardPage> = {};
  const need = [name];
  while (need.length > 0) {
    const next = need.pop() as string;
    if (next in registry) continue;
    const source = sources.get(next);
    if (source === undefined)
      throw new Error(`${name} shows board ${next}, which is not on the canvas`);
    registry[next] = { body: source.body, code: source.code, props: source.props };
    for (const m of source.body.matchAll(/<dc-import name="([^"]+)"/g)) need.push(m[1] as string);
  }
  const head = (sources.get(name) as Source).head;
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8">${head}<style>a{text-decoration-line:none}body{margin:0}</style></head><body></body></html>`,
    { waitUntil: 'load' },
  );
  await page.evaluate(fillBoard, { registry, root: name });
  // Load every font face before the picture, not only those laid out so far: a face that arrives
  // after the first layout moves text by a pixel, and the picture then depends on timing.
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((face) => face.load().catch(() => undefined)));
    await document.fonts.ready;
    document.body.getBoundingClientRect();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  const left = await page.evaluate(() => document.body.innerHTML.includes('{{'));
  if (left) throw new Error(`${name}: a {{ }} value was left unfilled`);
}

/** Answers the board page's requests from the repository: its assets and the Inter font. */
async function serveFromRepo(page: Page, assetsDir: string): Promise<void> {
  const assets = new Map(
    readdirSync(assetsDir).map((file) => [file.slice(0, file.indexOf('.')), join(assetsDir, file)]),
  );
  const fonts = join(REPO_ROOT, 'apps/web/src/assets/fonts');
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const blob = /^\/_blob\/([0-9a-f]+)$/.exec(url.pathname);
    if (blob !== null) {
      const file = assets.get(blob[1] as string);
      if (file === undefined) throw new Error(`no asset ${blob[1]} in ${assetsDir}`);
      await route.fulfill({ body: readFileSync(file) });
      return;
    }
    if (url.hostname === 'fonts.googleapis.com') {
      const css = Object.entries(INTER)
        .map(
          ([weight, file]) =>
            `@font-face{font-family:Inter;font-weight:${weight};font-style:normal;src:url(https://board.local/_font/${file}.woff2) format("woff2")}`,
        )
        .join('\n');
      await route.fulfill({ body: css, contentType: 'text/css' });
      return;
    }
    const font = /^\/_font\/(inter-\d+\.woff2)$/.exec(url.pathname);
    if (font !== null) {
      await route.fulfill({
        body: readFileSync(join(fonts, font[1] as string)),
        contentType: 'font/woff2',
      });
      return;
    }
    if (url.hostname === 'board.local' && url.pathname === '/') {
      await route.fulfill({
        body: '<!doctype html><title>board</title>',
        contentType: 'text/html',
      });
      return;
    }
    await route.abort();
  });
  // tsx names functions with a `__name` helper, which the page does not have.
  await page.addInitScript({ content: 'globalThis.__name = (f) => f;' });
  await page.goto('https://board.local/');
}

/** A PNG's width and height, from its header. */
const pngSize = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

/** How far the committed picture is from the new one: 100 when the sizes differ. */
async function staleness(page: Page, png: Buffer, old: Buffer, cells: DriftCells): Promise<number> {
  const a = pngSize(png);
  const b = pngSize(old);
  if (a.width !== b.width || a.height !== b.height) return 100;
  return driftScore(page, png, old, cells);
}

export interface BoardsOptions {
  /** Fail on a stale picture instead of writing it. */
  check: boolean;
  /** Only these boards (all when empty). */
  only: string[];
}

/** Pictures with no board on the canvas, and retired entries with no picture. */
function orphanProblems(
  onDisk: Map<string, string>,
  sources: Map<string, Source>,
  boards: BoardsConfig,
): string[] {
  const orphans = [...onDisk]
    .filter(
      ([name]) => !(sources.has(name) && !(name in boards.notBoards)) && !(name in boards.retired),
    )
    .map(
      ([, path]) =>
        `${relative(REPO_ROOT, path)} has no board on the canvas (or list it under retired)`,
    );
  const gone = Object.keys(boards.retired)
    .filter((name) => !onDisk.has(name))
    .map((name) => `retired lists ${name}, which has no picture`);
  return [...orphans, ...gone];
}

interface Drawing {
  page: Page;
  sources: Map<string, Source>;
  onDisk: Map<string, string>;
  check: boolean;
  cells: DriftCells;
  staleAbove: number;
}

/** Draws one board; writes (or, checking, reports) its picture when stale or misplaced. */
async function refreshBoard(
  board: BoardFile,
  d: Drawing,
): Promise<{ line?: string; problem?: string }> {
  await d.page.setViewportSize(board.size);
  await drawBoard(d.page, board.name, d.sources);
  const png = await d.page.screenshot({ animations: 'disabled' });
  const target = boardPicture(board.name, board.size);
  const old = readIfThere(target);
  const moved = d.onDisk.get(board.name);
  const score = old === undefined ? 100 : await staleness(d.page, png, old, d.cells);
  const stale = score > d.staleAbove;
  const misplaced = moved !== undefined && moved !== target;
  if (!stale && !misplaced) return {};
  const where = relative(REPO_ROOT, target);
  if (d.check)
    return {
      problem: `${where} is ${old === undefined ? 'missing' : `stale (drift ${score})`}: run pnpm design:boards`,
    };
  if (misplaced) rmSync(moved);
  if (stale) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, png);
  }
  return { line: `${old === undefined ? 'new' : 'drawn'} ${where}` };
}

/** `pnpm design:boards`: lines to print, and whether everything is current. */
export async function designBoards(
  options: BoardsOptions,
  config: ReviewConfig,
): Promise<{ lines: string[]; ok: boolean }> {
  const boards = config.boards;
  const canvasDir = fromRoot(boards.canvasDir);
  const sources = readBoards(join(canvasDir, 'boards'));
  const all = options.only.length === 0;
  const onDisk = picturesOnDisk(BOARDS_DIR);
  const problems = all
    ? [
        ...boardProblems(sources, boards, loadDesignFixture().viewports),
        ...orphanProblems(onDisk, sources, boards),
      ]
    : [];
  const files: BoardFile[] = [...sources.entries()]
    .filter(([name]) => !(name in boards.notBoards) && (all || options.only.includes(name)))
    .flatMap(([name, source]) => {
      const size = boardSize(source);
      return size === undefined ? [] : [{ name, source, size }];
    });
  const lines: string[] = [];
  const browser = await chromium.launch({
    ...chromiumLaunchOptions(),
    // The boards were snapped from the app with fractional text widths. With font hinting on,
    // Chromium rounds each glyph's advance to whole pixels: Inter 11px "Balances" is 53px, not
    // 47.8, so labels in the boards' fixed-width boxes cut off ("Da…") or wrap ("Ben →/Ana").
    args: ['--font-render-hinting=none'],
    env: { ...process.env, FONTCONFIG_FILE: fromRoot(boards.fonts) },
  });
  if (browser.version() !== boards.chromium) {
    const why = `Chromium ${browser.version()} draws these pictures, not ${boards.chromium} (boards.chromium, Playwright's own build): install it (pnpm --filter @balance/tools-ci exec playwright install chromium) or point BALANCE_CHROMIUM at it, or update boards.chromium and redraw after a Playwright upgrade`;
    if (options.check) {
      await browser.close();
      return { lines: [why], ok: false };
    }
    lines.push(`warning: ${why}`);
  }
  try {
    const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
    await serveFromRepo(page, join(canvasDir, 'assets'));
    const drawing = {
      page,
      sources,
      onDisk,
      check: options.check,
      cells: config.drift,
      staleAbove: boards.staleAbove,
    };
    for (const board of files) {
      const { line, problem } = await refreshBoard(board, drawing);
      if (line !== undefined) lines.push(line);
      if (problem !== undefined) problems.push(problem);
    }
  } finally {
    await browser.close();
  }
  lines.push(...problems);
  if (problems.length === 0) lines.push(`${files.length} boards checked`);
  return { lines, ok: problems.length === 0 };
}
