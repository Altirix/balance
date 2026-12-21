import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { Page } from 'playwright';
import { parseJson, REPO_ROOT } from '../config.js';
import { fillBoard, type BoardPage } from './board-template.js';
import type { BoardsConfig, ReviewConfig } from './config.js';
import { driftScore } from './drift.js';
import { BOARDS_DIR, loadDesignFixture, type Viewport } from './map.js';
import { NAME_SHIM, picturesIn, readIfThere, withBrowser } from './pictures.js';

/**
 * The design boards in the repository (docs/design/canvas: one `.dc.html` page per board, the
 * layout and the `/_blob/<id>` assets) and their pictures (docs/design/boards). The repository is
 * the source: a board changes in a pull request, and the canvas is published again from main.
 */

interface Source {
  head: string;
  body: string;
  code: string;
  props: Record<string, unknown>;
}

const DEFAULT_CODE = 'class Component extends DCLogic { renderVals() { return {}; } }';
const ENTITIES: [string, string][] = [
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&amp;', '&'],
];

/** A board page's styles, markup, logic and props (its `$preview` is the board's size). */
export function parseBoard(html: string): Source {
  const script = /<script([^>]*type="text\/x-dc"[^>]*)>([\s\S]*?)<\/script>/.exec(html);
  const attrs = script?.[1] ?? '';
  const raw = /data-props='([^']*)'/.exec(attrs)?.[1] ?? /data-props="([^"]*)"/.exec(attrs)?.[1];
  const json = raw && ENTITIES.reduce((text, [from, to]) => text.replaceAll(from, to), raw);
  return {
    head: /<helmet>([\s\S]*?)<\/helmet>/.exec(html)?.[1] ?? '',
    body: /<\/helmet>([\s\S]*?)<\/x-dc>/.exec(html)?.[1] ?? '',
    code: script?.[2] ?? DEFAULT_CODE,
    props: json === undefined ? {} : parseJson<Record<string, unknown>>(json),
  };
}

export function boardSize(source: Source): Viewport | undefined {
  const preview = source.props.$preview;
  if (typeof preview !== 'object' || preview === null) return undefined;
  const { width, height } = { width: 0, height: 0, ...preview };
  return { width, height };
}

const matches = (name: string, patterns: string[]) =>
  patterns.some((p) => (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p));

/** A dark board's name ends in Dark; the Balances pair is Main and BalancesDark. */
export const boardTheme = (name: string) => (name.endsWith('Dark') ? 'dark' : 'light');
export const lightOf = (dark: string) =>
  dark === 'BalancesDark' ? 'Main' : dark.slice(0, -'Dark'.length);
const darkOf = (light: string) => (light === 'Main' ? 'BalancesDark' : `${light}Dark`);

/** Where a board's picture goes: `<theme>/<mobile|desktop>/<Board>.png` under `root`. */
export const boardPicture = (name: string, size: Viewport, root = BOARDS_DIR) =>
  join(root, boardTheme(name), size.width >= 1000 ? 'desktop' : 'mobile', `${name}.png`);

export function readBoards(dir: string): Map<string, Source> {
  const files = readdirSync(dir).filter((f) => f.endsWith('.dc.html'));
  return new Map(
    files
      .sort()
      .map((file) => [
        basename(file, '.dc.html'),
        parseBoard(readFileSync(join(dir, file), 'utf8')),
      ]),
  );
}

type Windows = { phone: Viewport; desktop: Viewport };

const TAG = /<[a-zA-Z][^\s/>]*/g;
const ATTRIBUTE = /\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/y;
const TAG_END = /\s*\/?>/y;

/**
 * Where a quote inside an attribute's value ends it early (as `style='font-family: 'Maple Mono''`
 * does): the browser drops the rest of that style, so the board draws wrong.
 */
export function cutAttribute(markup: string): string | undefined {
  for (const tag of markup.matchAll(TAG)) {
    let at = tag.index + tag[0].length;
    for (ATTRIBUTE.lastIndex = at; ATTRIBUTE.test(markup); ATTRIBUTE.lastIndex = at) {
      at = ATTRIBUTE.lastIndex;
    }
    TAG_END.lastIndex = at;
    if (!TAG_END.test(markup)) return markup.slice(Math.max(0, at - 40), at + 20);
  }
  return undefined;
}

/** Everything wrong with the boards' names, sizes and markup, before any drawing. */
export function boardProblems(
  sources: Map<string, Source>,
  config: Pick<BoardsConfig, 'ownSize' | 'noDark' | 'notBoards'>,
  windows: Windows,
): string[] {
  const boards = [...sources.keys()].filter((n) => !(n in config.notBoards));
  const names = new Set(boards);
  const sizes = boards.flatMap((name) => {
    const source = sources.get(name);
    const size = source && boardSize(source);
    if (size === undefined) return [`${name}: no $preview size`];
    const want = size.width >= 1000 ? windows.desktop : windows.phone;
    return matches(name, config.ownSize) ||
      (size.width === want.width && size.height === want.height)
      ? []
      : [
          `${name} is ${size.width}×${size.height}, not ${want.width}×${want.height} (or list it under ownSize)`,
        ];
  });
  return [
    ...Object.keys(config.notBoards)
      .filter((name) => !sources.has(name))
      .map((name) => `notBoards lists ${name}, which is not on the canvas`),
    ...sizes,
    ...boards
      .filter((n) => boardTheme(n) === 'light' && !(n in config.noDark) && !names.has(darkOf(n)))
      .map((name) => `${name} has no dark board ${darkOf(name)} (or list it under noDark)`),
    ...Object.keys(config.noDark)
      .filter((name) => names.has(darkOf(name)))
      .map((name) => `noDark lists ${name}, which has a dark board now`),
    ...boards.flatMap((name) => {
      const cut = cutAttribute(sources.get(name)?.body ?? '');
      return cut === undefined ? [] : [`${name}: a quote ends an attribute early at …${cut}…`];
    }),
  ];
}

/** Pictures with no board on the canvas, and retired entries with no picture. */
function orphanProblems(
  onDisk: Map<string, string>,
  sources: Map<string, Source>,
  config: BoardsConfig,
): string[] {
  const isBoard = (name: string) => sources.has(name) && !(name in config.notBoards);
  return [
    ...[...onDisk]
      .filter(([name]) => !isBoard(name) && !(name in config.retired))
      .map(
        ([, path]) =>
          `${relative(REPO_ROOT, path)} has no board on the canvas (or list it under retired)`,
      ),
    ...Object.keys(config.retired)
      .filter((name) => !onDisk.has(name))
      .map((name) => `retired lists ${name}, which has no picture`),
  ];
}

/**
 * Draws one board as the canvas does: `{{ }}` values, `<sc-for>`, `<sc-if>` and `<dc-import>`.
 * Fonts and pictures come from the repository, never the network.
 */
async function drawBoard(page: Page, name: string, sources: Map<string, Source>): Promise<void> {
  const registry: Record<string, BoardPage> = {};
  const need = [name];
  for (let next = need.pop(); next !== undefined; next = need.pop()) {
    if (next in registry) continue;
    const source = sources.get(next);
    if (source === undefined)
      throw new Error(`${name} shows board ${next}, which is not on the canvas`);
    registry[next] = source;
    need.push(...[...source.body.matchAll(/<dc-import name="([^"]+)"/g)].map((m) => m[1] ?? ''));
  }
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8">${sources.get(name)?.head ?? ''}<style>a{text-decoration-line:none}body{margin:0}</style></head><body></body></html>`,
    { waitUntil: 'load' },
  );
  await page.evaluate(fillBoard, { registry, root: name });
  // Every font face, not only those laid out so far: a late face moves text by a pixel.
  const left = await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((face) => face.load().catch(() => undefined)));
    await document.fonts.ready;
    document.body.getBoundingClientRect();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return document.body.innerHTML.includes('{{');
  });
  if (left) throw new Error(`${name}: a {{ }} value was left unfilled`);
}

/** Answers the board page's requests from the repository: its assets. */
async function serveFromRepo(page: Page, assetsDir: string): Promise<void> {
  const assets = new Map(readdirSync(assetsDir).map((f) => [f.slice(0, f.indexOf('.')), f]));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const blob = /^\/_blob\/([0-9a-f]+)$/.exec(url.pathname)?.[1];
    if (blob !== undefined) {
      const file = assets.get(blob);
      if (file === undefined) throw new Error(`no asset ${blob} in ${assetsDir}`);
      await route.fulfill({ body: readFileSync(join(assetsDir, file)) });
    } else if (url.hostname === 'board.local' && url.pathname === '/')
      await route.fulfill({
        body: '<!doctype html><title>board</title>',
        contentType: 'text/html',
      });
    else await route.abort();
  });
  await page.addInitScript({ content: NAME_SHIM });
  await page.goto('https://board.local/');
}

const pngSize = (png: Buffer) => `${png.readUInt32BE(16)}×${png.readUInt32BE(20)}`;

/** Draws one board; writes (or, checking, reports) its picture when stale or misplaced. */
async function refreshBoard(
  page: Page,
  name: string,
  size: Viewport,
  run: {
    sources: Map<string, Source>;
    onDisk: Map<string, string>;
    check: boolean;
    config: ReviewConfig;
  },
): Promise<{ line?: string; problem?: string }> {
  await page.setViewportSize(size);
  await drawBoard(page, name, run.sources);
  const png = await page.screenshot({ animations: 'disabled' });
  const target = boardPicture(name, size);
  const old = readIfThere(target);
  const moved = run.onDisk.get(name);
  const score =
    old === undefined || pngSize(png) !== pngSize(old)
      ? 100
      : await driftScore(page, png, old, run.config.drift);
  const stale = score > run.config.boards.staleAbove;
  const misplaced = moved !== undefined && moved !== target;
  if (!stale && !misplaced) return {};
  const where = relative(REPO_ROOT, target);
  if (run.check)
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

/**
 * `pnpm design:boards [--check] [--boards a,b]`: draws every board into its PNG. `--check` (CI)
 * fails on a stale or missing picture, a board of the wrong size, a light board with no dark
 * one, or a picture with no board.
 */
export async function designBoards(
  options: { check: boolean; only: string[] },
  config: ReviewConfig,
): Promise<{ lines: string[]; ok: boolean }> {
  const boards = config.boards;
  const sources = readBoards(join(boards.canvasDir, 'boards'));
  const all = options.only.length === 0;
  const onDisk = new Map(
    picturesIn(BOARDS_DIR, 'png').map((f) => [basename(f, '.png'), join(BOARDS_DIR, f)]),
  );
  const problems = all
    ? [
        ...boardProblems(sources, boards, loadDesignFixture().viewports),
        ...orphanProblems(onDisk, sources, boards),
      ]
    : [];
  const files = [...sources].flatMap(([name, source]) => {
    const size = boardSize(source);
    const wanted = !(name in boards.notBoards) && (all || options.only.includes(name));
    return wanted && size !== undefined ? [{ name, size }] : [];
  });
  const lines: string[] = [];
  // With font hinting on, Chromium rounds each glyph's advance to whole pixels, and labels in the
  // boards' fixed-width boxes (snapped with fractional widths) cut off or wrap.
  const launch = {
    args: ['--font-render-hinting=none'],
    env: { ...process.env, FONTCONFIG_FILE: boards.fonts },
  };
  const ok = await withBrowser(async (browser) => {
    if (browser.version() !== boards.chromium) {
      const why = `Chromium ${browser.version()} draws these pictures, not ${boards.chromium} (boards.chromium, Playwright's own build): install it (pnpm --filter @balance/tools-ci exec playwright install chromium) or point BALANCE_CHROMIUM at it, or update boards.chromium and redraw after a Playwright upgrade`;
      lines.push(options.check ? why : `warning: ${why}`);
      if (options.check) return false;
    }
    const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
    await serveFromRepo(page, join(boards.canvasDir, 'assets'));
    const run = { sources, onDisk, check: options.check, config };
    for (const { name, size } of files) {
      const { line, problem } = await refreshBoard(page, name, size, run);
      if (line !== undefined) lines.push(line);
      if (problem !== undefined) problems.push(problem);
    }
    lines.push(...problems);
    if (problems.length === 0) lines.push(`${files.length} boards checked`);
    return problems.length === 0;
  }, launch);
  return { lines, ok };
}
