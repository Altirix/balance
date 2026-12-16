import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { REPO_ROOT } from '../config.js';
import type { DriftCells } from '../design-drift.js';

/** Settings of `pnpm design:review`, read from docs/design/review.config.json. */
export interface ReviewConfig {
  /** The commit the "Before" pictures come from. */
  base: string;
  themes: ('light' | 'dark')[];
  /** Folders with board pictures besides docs/design/boards (dark boards live outside the repo). */
  boardDirs: string[];
  outDir: string;
  /** Before pictures are kept here per base commit, so a second run skips the base build. */
  cacheDir: string;
  sheet: { panelWidth: number; scale: number; highlight: string };
  /** Drift score of an app picture against its board (tools/ci/src/design-drift.ts). */
  drift: DriftCells;
  /** Pixel comparison: cell size, channel difference that counts, merge distance, smallest area. */
  diff: { cell: number; threshold: number; merge: number; minCells: number };
  /** `pnpm design:docs`: the Board vs app page. */
  docs: DocsConfig;
  /** `pnpm design:parts`: the shared parts page. */
  parts: PartsConfig;
}

export interface PartsConfig {
  /** The parts and their one-off copies. */
  manifest: string;
  /** The page, relative to the repository root. */
  page: string;
  /** Folder of the part pictures (WebP) and their measured spacing (specs.json). */
  picturesDir: string;
  /** The gallery page, served by the web app's dev server. */
  gallery: string;
  /** The web app, where its dev server starts. */
  webDir: string;
  /** Where "used in" looks for imports, and the paths it leaves out (the gallery itself). */
  srcRoot: string;
  usesSkip: string;
  /** Width of each picture on the page, and of the gallery column. */
  width: number;
  /** Largest total size of the part pictures, in bytes. */
  maxBytes: number;
}

export interface DocsConfig {
  /** The page, relative to the repository root. */
  page: string;
  /** Folder of the app pictures (WebP). */
  appDir: string;
  /** WebP quality, 0 to 1. At 0.9 text looks the same as the PNG at a third of the size. */
  quality: number;
  /** Width of each picture on the page. */
  width: number;
  /** Share of pixels that must differ before a committed app picture is replaced. */
  keepBelow: number;
  /** Largest total size of the app pictures, in bytes. */
  maxAppBytes: number;
}

export interface PartsConfig {
  /** The parts and their one-off copies. */
  manifest: string;
  /** The page, relative to the repository root. */
  page: string;
  /** Folder of the part pictures (WebP) and their measured spacing (specs.json). */
  picturesDir: string;
  /** The gallery page, served by the web app's dev server. */
  gallery: string;
  /** The web app, where its dev server starts. */
  webDir: string;
  /** Where "used in" looks for imports, and the paths it leaves out (the gallery itself). */
  srcRoot: string;
  usesSkip: string;
  /** Width of each picture on the page, and of the gallery column. */
  width: number;
  /** Largest total size of the part pictures, in bytes. */
  maxBytes: number;
}

export interface DocsConfig {
  /** The page, relative to the repository root. */
  page: string;
  /** Folder of the app pictures (WebP). */
  appDir: string;
  /** WebP quality, 0 to 1. At 0.9 text looks the same as the PNG at a third of the size. */
  quality: number;
  /** Width of each picture on the page. */
  width: number;
  /** Share of pixels that must differ before a committed app picture is replaced. */
  keepBelow: number;
  /** Largest total size of the app pictures, in bytes. */
  maxAppBytes: number;
}

const REVIEW_CONFIG_PATH = resolve(REPO_ROOT, 'docs/design/review.config.json');

export function loadReviewConfig(path = REVIEW_CONFIG_PATH): ReviewConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as ReviewConfig;
}

/** A path of the config, relative to the repository root unless absolute. */
export function fromRoot(path: string): string {
  return isAbsolute(path) ? path : resolve(REPO_ROOT, path);
}
