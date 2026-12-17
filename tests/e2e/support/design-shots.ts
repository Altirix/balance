import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';
import { BOARDS_DIR, boardFile, type DesignScreen } from '@balance/tools-ci/design-map';
import {
  driftKey,
  driftProblem,
  driftSlack,
  driftScore,
  loadDriftCells,
  loadDriftList,
} from '@balance/tools-ci/design-drift';

/**
 * Pictures of each design screen, for spec 49.
 *
 * Every screen whose board has a picture is taken at the board's size and scored against it
 * (tools/ci/src/design-drift.ts); a score over what docs/design/drift.json accepts fails softly.
 * The scores are also written to `scores.json` in DESIGN_SHOTS_DIR or DESIGN_COMPARE_DIR.
 *
 * Pictures are saved only when one of these is set:
 *
 * - DESIGN_COMPARE_DIR: one picture per screen and theme, the app next to its board (CI sets it
 *   and, on pull requests, uploads them as `design-compare`).
 * - DESIGN_SHOTS_DIR: the bare app screenshot, `<screen id>.<theme>.png`. `pnpm design:review`
 *   reads these to build the review sheets (tools/ci/src/design-review).
 *
 * DESIGN_THEMES lists the themes to take (default `light`; `light,dark` for both). Dark is the
 * system setting (prefers-color-scheme), which the app follows when no theme is picked, so no
 * patch is needed. DESIGN_BOARD_DIRS adds folders to look for board pictures in (dark boards are
 * not in docs/design/boards yet).
 */

type ShotTheme = 'light' | 'dark';

const COMPARE_DIR = process.env.DESIGN_COMPARE_DIR ?? '';
const SHOTS_DIR = process.env.DESIGN_SHOTS_DIR ?? '';
const THEMES = (process.env.DESIGN_THEMES ?? 'light')
  .split(',')
  .map((t) => t.trim())
  .filter((t): t is ShotTheme => t === 'light' || t === 'dark');
const BOARD_DIRS = [
  BOARDS_DIR,
  ...(process.env.DESIGN_BOARD_DIRS ?? '').split(delimiter).filter((d) => d !== ''),
];

/** The picture of a board, from docs/design/boards or an extra folder; undefined when none has it. */
function boardPicture(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  return BOARD_DIRS.map((dir) => boardFile(name, dir)).find((path) => path !== undefined);
}

/** The board a theme of a screen is drawn on. */
function boardFor(screen: DesignScreen, theme: ShotTheme): string | undefined {
  return theme === 'dark' ? screen.boards.dark : screen.boards.light;
}

async function settle(page: Page): Promise<void> {
  // Two frames: the theme change applies, then transitions start from the new values.
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

async function compare(
  browser: Browser,
  shot: Buffer,
  screen: DesignScreen,
  theme: ShotTheme,
): Promise<void> {
  mkdirSync(COMPARE_DIR, { recursive: true });
  const png = (data: Buffer) => `data:image/png;base64,${data.toString('base64')}`;
  const name = boardFor(screen, theme);
  const path = boardPicture(name);
  const board =
    path === undefined
      ? `<p style="width:390px">No picture of board ${name ?? '(none)'} yet.</p>`
      : `<img src="${png(readFileSync(path))}">`;
  const sheet = await browser.newPage({ viewport: { width: 840, height: 960 } });
  await sheet.setContent(
    `<body style="margin:0;padding:12px;display:flex;gap:36px;font:13px system-ui;background:#eee">` +
      `<figure style="margin:0"><figcaption>App: ${screen.route} (${theme})</figcaption><img src="${png(shot)}"></figure>` +
      `<figure style="margin:0"><figcaption>Board: ${name ?? '(none)'}</figcaption>${board}</figure></body>`,
  );
  const file = theme === 'light' ? `${screen.id}.png` : `${screen.id}.${theme}.png`;
  await sheet.screenshot({ path: join(COMPARE_DIR, file), fullPage: true });
  await sheet.close();
}

/** What hides a screen's `mask` parts: the same on every run, so it scores the same. */
const MASK_COLOR = '#808080';

const DRIFT = loadDriftList();
const CELLS = loadDriftCells();

/** Scores taken in this run, `<id>.<theme>` → percent. */
export const driftScores: Record<string, number> = {};

let scorer: Page | undefined;

/** A blank page of the test's browser that measures drift in its canvas. */
async function scorePage(browser: Browser): Promise<Page> {
  if (scorer === undefined || scorer.isClosed()) scorer = await browser.newPage();
  return scorer;
}

/** The size of a PNG, from its header. */
function pngSize(png: Buffer): { width: number; height: number } {
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** Takes the screen as it is now in each theme asked for, then puts the page back to light. */
export async function captureDesign(
  browser: Browser,
  page: Page,
  screen: DesignScreen,
): Promise<void> {
  const viewport = page.viewportSize();
  // The pointer stays where the last step clicked: a hover tint there would change the score.
  await page.mouse.move(0, 0);
  for (const theme of THEMES) {
    const boardPath = boardPicture(boardFor(screen, theme));
    if (boardPath === undefined && COMPARE_DIR === '' && SHOTS_DIR === '') continue;
    const board = boardPath === undefined ? undefined : readFileSync(boardPath);
    // The board's own size, so the two line up cell for cell.
    if (board !== undefined && viewport !== null) {
      const size = pngSize(board);
      if (size.width !== viewport.width || size.height !== viewport.height)
        await page.setViewportSize(size);
    }
    // Reduced motion: the app's own base.css cuts transitions to nothing, so no colour is still
    // easing to the new theme (a score that changes from run to run). Playwright's `style`
    // option would do the same with an inline <style>, which the app's CSP refuses and reports.
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await settle(page);
    const shot = await page.screenshot({
      animations: 'disabled',
      mask: (screen.mask ?? []).map((selector) => page.locator(selector)),
      maskColor: MASK_COLOR,
    });
    if (board !== undefined) {
      const key = driftKey(screen.id, theme);
      const score = await driftScore(await scorePage(browser), shot, board, CELLS);
      driftScores[key] = score;
      const problem = driftProblem(key, score, DRIFT);
      expect.soft(problem, `drift of ${key}`).toBeUndefined();
      // Drifting well under the limit only warns: a GitHub annotation, picked up by the next accept.
      const slack = driftSlack(key, score, DRIFT);
      if (slack !== undefined)
        console.warn(`::warning title=Design drift limit can be lowered::${slack}`);
    }
    if (SHOTS_DIR !== '') {
      mkdirSync(SHOTS_DIR, { recursive: true });
      writeFileSync(join(SHOTS_DIR, `${screen.id}.${theme}.png`), shot);
    }
    for (const dir of [SHOTS_DIR, COMPARE_DIR].filter((d) => d !== '')) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'scores.json'), `${JSON.stringify(driftScores, null, 2)}\n`);
    }
    if (COMPARE_DIR !== '') await compare(browser, shot, screen, theme);
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: null });
  const now = page.viewportSize();
  if (viewport !== null && (now?.width !== viewport.width || now.height !== viewport.height))
    await page.setViewportSize(viewport);
}
