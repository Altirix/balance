import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { BOARDS_DIR, boardFile, type DesignScreen } from '@balance/tools-ci/design-map';

/**
 * Pictures of each design screen, for spec 49. Off unless one of these is set:
 *
 * - DESIGN_COMPARE_DIR: one picture per screen and theme, the app next to its board (CI sets it on
 *   pull requests and uploads them as `design-compare`).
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

/** Takes the screen as it is now in each theme asked for, then puts the page back to light. */
export async function captureDesign(
  browser: Browser,
  page: Page,
  screen: DesignScreen,
): Promise<void> {
  if (COMPARE_DIR === '' && SHOTS_DIR === '') return;
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    await settle(page);
    const shot = await page.screenshot({ animations: 'disabled' });
    if (SHOTS_DIR !== '') {
      mkdirSync(SHOTS_DIR, { recursive: true });
      writeFileSync(join(SHOTS_DIR, `${screen.id}.${theme}.png`), shot);
    }
    if (COMPARE_DIR !== '') await compare(browser, shot, screen, theme);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}
