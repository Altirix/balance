import { isAbsolute, resolve } from 'node:path';
import { readJson, REPO_ROOT } from '../config.js';

/** The one config of the design pipeline: docs/design/review.config.json, paths made absolute. */
export interface ReviewConfig {
  /** The commit the "Before" pictures of `pnpm design:review` come from. */
  base: string;
  themes: Theme[];
  /** Folders with board pictures besides docs/design/boards. */
  boardDirs: string[];
  outDir: string;
  /** Before pictures are kept here per base commit, so a second run skips the base build. */
  cacheDir: string;
  sheet: { panelWidth: number; scale: number; highlight: string };
  drift: DriftCells;
  /** Sheet outlines: cell size, channel difference that counts, merge distance, smallest area. */
  diff: { cell: number; threshold: number; merge: number; minCells: number };
  docs: {
    page: string;
    appDir: string;
    /** WebP quality, 0 to 1. At 0.9 text looks the same as the PNG at a third of the size. */
    quality: number;
    width: number;
    /** Share of pixels that must differ before a committed picture is replaced. */
    keepBelow: number;
    maxAppBytes: number;
  };
  parts: {
    manifest: string;
    page: string;
    picturesDir: string;
    /** The gallery page, served by the web app's dev server started in `webDir`. */
    gallery: string;
    webDir: string;
    /** Where "used in" looks for imports, and the paths it leaves out (the gallery itself). */
    srcRoot: string;
    usesSkip: string;
    width: number;
    maxBytes: number;
  };
  boards: BoardsConfig;
}

export type Theme = 'light' | 'dark';
export const THEMES: Theme[] = ['light', 'dark'];

/** The drift measure: cell size, colour difference that counts, and pixels of shift forgiven. */
export interface DriftCells {
  cell: number;
  threshold: number;
  shift: number;
}

export interface BoardsConfig {
  /** `boards/<Board>.dc.html`, `canvas.json`, `assets/<blob id>.<ext>`. */
  canvasDir: string;
  /** Another Chromium build draws text a little differently, so `--check` refuses one. */
  chromium: string;
  /** The fontconfig file Chromium draws with: the only system fonts it sees. */
  fonts: string;
  /** Drift above which a committed picture is stale (the measure forgives anti-aliasing). */
  staleAbove: number;
  /** Boards that keep their own size ("Part*" matches a prefix). */
  ownSize: string[];
  /** Each of these maps a name to why. */
  noDark: Record<string, string>;
  notBoards: Record<string, string>;
  retired: Record<string, string>;
}

export const DESIGN_DIR = resolve(REPO_ROOT, 'docs/design');

/** A path relative to the repository root unless absolute. */
export const fromRoot = (path: string) => (isAbsolute(path) ? path : resolve(REPO_ROOT, path));

export function loadReviewConfig(path = resolve(DESIGN_DIR, 'review.config.json')): ReviewConfig {
  const c = readJson<ReviewConfig>(path);
  const { docs, parts, boards } = c;
  return {
    ...c,
    boardDirs: c.boardDirs.map(fromRoot),
    outDir: fromRoot(c.outDir),
    cacheDir: fromRoot(c.cacheDir),
    docs: { ...docs, page: fromRoot(docs.page), appDir: fromRoot(docs.appDir) },
    parts: {
      ...parts,
      manifest: fromRoot(parts.manifest),
      page: fromRoot(parts.page),
      picturesDir: fromRoot(parts.picturesDir),
      webDir: fromRoot(parts.webDir),
    },
    boards: { ...boards, canvasDir: fromRoot(boards.canvasDir), fonts: fromRoot(boards.fonts) },
  };
}
