/// <reference lib="dom" />
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative } from 'node:path';
import { chromium, type Page } from 'playwright';
import { REPO_ROOT } from '../config.js';
import { driftKey, loadDriftList } from '../design-drift.js';
import { BOARDS_DIR, PICTURE_FOLDERS, loadDesignMap, type DesignScreen } from '../design-map.js';
import { chromiumLaunchOptions } from '../chromium.js';
import { fromRoot, type ReviewConfig } from './config.js';
import { docsPage, shotName, SHOT_EXT, type Theme } from './docs-page.js';
import { takeShots } from './run.js';

/**
 * `pnpm design:docs`: the Board vs app page (docs/design/README.md).
 *
 * 1. Spec 49 takes a bare picture of every screen it reaches, light and dark (or `--shots` names
 *    a folder where it already did).
 * 2. Each picture is stored as WebP at `docs.quality`, about a third of the PNG's size. A committed picture
 *    is kept when fewer than `docs.keepBelow` of its pixels differ, so clock times and random
 *    codes do not grow the repository on every run.
 * 3. The page is written from docs/design/screens.json, the boards in docs/design/boards and these pictures.
 */

const THEMES: Theme[] = ['light', 'dark'];

export interface DocsOptions {
  /** A folder of `<screen>.<theme>.png` from spec 49; undefined to take new ones. */
  shots?: string;
  /** Write the page from the committed pictures only. */
  pageOnly?: boolean;
}

/** In the browser: the new PNG as WebP, or null when it matches the old picture. */
export async function encode(
  page: Page,
  png: Buffer,
  old: Buffer | undefined,
  config: ReviewConfig,
): Promise<Buffer | null> {
  const url = await page.evaluate(
    async ({ png, old, threshold, keepBelow, quality }) => {
      const load = async (src: string) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (ctx === null) throw new Error('no 2d canvas');
        ctx.drawImage(img, 0, 0);
        return { canvas, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
      };
      const next = await load(`data:image/png;base64,${png}`);
      if (old !== null) {
        const prev = await load(`data:image/webp;base64,${old}`);
        if (prev.canvas.width === next.canvas.width && prev.canvas.height === next.canvas.height) {
          const a = next.data;
          const z = prev.data;
          const off = (i: number) => Math.abs((a[i] ?? 0) - (z[i] ?? 0)) > threshold;
          let differ = 0;
          for (let i = 0; i < a.length; i += 4) {
            if (off(i) || off(i + 1) || off(i + 2)) differ++;
          }
          if (differ / (next.data.length / 4) < keepBelow) return null;
        }
      }
      return next.canvas.toDataURL('image/webp', quality);
    },
    {
      png: png.toString('base64'),
      old: old === undefined ? null : old.toString('base64'),
      threshold: config.diff.threshold,
      keepBelow: config.docs.keepBelow,
      quality: config.docs.quality,
    },
  );
  if (url === null) return null;
  if (!url.startsWith('data:image/webp;base64,'))
    throw new Error('this Chromium cannot write WebP');
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

/** The file's bytes, or undefined when there is none (one read, no check-then-read race). */
export function readIfThere(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Paths (with `/`) of the pictures in the sorted folders of `root` (PICTURE_FOLDERS). */
function picturesIn(root: string, ext: string): string[] {
  return PICTURE_FOLDERS.flatMap((folder) =>
    existsSync(join(root, folder))
      ? readdirSync(join(root, folder))
          .filter((f) => f.endsWith(`.${ext}`))
          .map((f) => `${folder}/${f}`)
      : [],
  );
}

function folderBytes(root: string): number {
  return picturesIn(root, SHOT_EXT).reduce((sum, f) => sum + statSync(join(root, f)).size, 0);
}

/** The page as it should read for the design map, the boards and the committed app pictures. */
export function expectedDocsPage(config: ReviewConfig): string {
  const appDir = fromRoot(config.docs.appDir);
  const pageDir = dirname(fromRoot(config.docs.page));
  return docsPage({
    screens: loadDesignMap().screens,
    boards: new Map(
      picturesIn(BOARDS_DIR, 'png').map((path) => [posix.basename(path, '.png'), path]),
    ),
    shots: new Set(picturesIn(appDir, SHOT_EXT)),
    scores: readScores(appDir),
    accepted: loadDriftList().accepted,
    boardsPath: relative(pageDir, BOARDS_DIR),
    appPath: relative(pageDir, appDir),
    width: config.docs.width,
  });
}

const SCORES_FILE = 'scores.json';

function readScores(appDir: string): Record<string, number> {
  const raw = readIfThere(join(appDir, SCORES_FILE));
  return raw === undefined ? {} : (JSON.parse(raw.toString('utf8')) as Record<string, number>);
}

/** A new score replaces the old one with its picture, so the page's number fits the picture. */
function takeScore(
  scores: Record<string, number>,
  taken: Record<string, number>,
  key: string,
  newPicture: boolean,
): void {
  const score = taken[key];
  if (score !== undefined && (newPicture || scores[key] === undefined)) scores[key] = score;
}

/** The scores of the screens still in the design map, sorted. */
function writeScores(appDir: string, scores: Record<string, number>, screens: DesignScreen[]) {
  const keys = new Set(screens.flatMap((s) => THEMES.map((t) => driftKey(s.id, t))));
  const kept = Object.fromEntries(
    Object.entries(scores)
      .filter(([key]) => keys.has(key))
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(join(appDir, SCORES_FILE), `${JSON.stringify(kept, null, 2)}\n`);
}

/** Takes or reads the pictures, updates the app folder and writes the page; returns its path. */
export async function designDocs(options: DocsOptions, config: ReviewConfig): Promise<string> {
  const pagePath = fromRoot(config.docs.page);
  if (options.pageOnly === true) {
    writeFileSync(pagePath, expectedDocsPage(config));
    return pagePath;
  }
  const map = loadDesignMap();
  const appDir = fromRoot(config.docs.appDir);
  const shots = options.shots ?? join(tmpdir(), 'balance-design-docs');
  if (options.shots === undefined) takeShots(REPO_ROOT, shots, { themes: THEMES }, config);
  if (!existsSync(shots)) throw new Error(`no pictures in ${shots}`);

  for (const folder of PICTURE_FOLDERS) mkdirSync(join(appDir, folder), { recursive: true });
  const wanted = new Set(map.screens.flatMap((s) => THEMES.map((t) => shotName(s, t))));
  const taken = readScores(shots);
  const scores = readScores(appDir);
  const browser = await chromium.launch(chromiumLaunchOptions());
  let written = 0;
  let kept = 0;
  try {
    const page = await browser.newPage();
    // tsx names inner functions with a `__name` helper that the page does not have.
    await page.evaluate('globalThis.__name = (f) => f');
    for (const screen of map.screens) {
      for (const theme of THEMES) {
        const png = readIfThere(join(shots, `${screen.id}.${theme}.png`));
        if (png === undefined) continue;
        const out = join(appDir, shotName(screen, theme));
        const webp = await encode(page, png, readIfThere(out), config);
        takeScore(scores, taken, driftKey(screen.id, theme), webp !== null);
        if (webp === null) kept++;
        else {
          writeFileSync(out, webp);
          written++;
        }
      }
    }
  } finally {
    await browser.close();
  }
  // A screen that left the design map takes its pictures with it.
  for (const file of picturesIn(appDir, SHOT_EXT)) {
    if (!wanted.has(file)) rmSync(join(appDir, file));
  }
  writeScores(appDir, scores, map.screens);

  writeFileSync(pagePath, expectedDocsPage(config));
  const present = picturesIn(appDir, SHOT_EXT).length;

  const bytes = folderBytes(appDir);
  console.log(
    `${relative(REPO_ROOT, pagePath)}: ${present} app pictures (${written} new, ${kept} unchanged), ${(bytes / 1e6).toFixed(1)} MB`,
  );
  if (bytes > config.docs.maxAppBytes) {
    throw new Error(
      `app pictures are ${bytes} bytes, over docs.maxAppBytes (${config.docs.maxAppBytes}) in docs/design/review.config.json`,
    );
  }
  return pagePath;
}
