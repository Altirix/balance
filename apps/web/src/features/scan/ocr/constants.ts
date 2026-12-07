/*
 * Constants shared by the device readers (D33). One place, so no number is repeated. The
 * constants of one reader are in its own file (`paddle-constants.ts`). Reader files come from the
 * app's own origin. Nothing is fetched from another host.
 */

/**
 * One reader file: its name in the folder, its size in bytes, and its SHA-256 (lower case hex).
 * A test checks the size and the build checks the hash. The download checks the hash before a
 * file goes into Cache Storage, so a bad answer at the origin never stays in the cache.
 */
export interface OcrAssetFile {
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
}

/**
 * Prefix of the Cache Storage name of every reader. A cache with the prefix that is not the cache
 * of the reader in use goes after its download.
 */
export const OCR_CACHE_PREFIX = 'balance-ocr-';

/** Bytes per megabyte in the size that the screen shows ("about 21 MB"). */
export const OCR_BYTES_PER_MB = 1_000_000;

/** One run (worker start and reading) is stopped after this many milliseconds. */
export const OCR_RUN_TIMEOUT_MS = 120_000;

/** The worker is ended after this many idle milliseconds, so its memory goes back. */
export const OCR_IDLE_TERMINATE_MS = 30_000;

/** The photo is made smaller than this on its longest side (the existing pipeline). */
export const OCR_MAX_SIDE = 2_048;

/** The mean OCR confidence under this (0 to 100) makes the app offer the server. */
export const OCR_LOW_MEAN_CONFIDENCE = 70;

/** A result with fewer items than this makes the app offer the server. */
export const OCR_FEW_ITEMS = 2;

/** At least this share of the items to check (in percent) makes the app offer the server. */
export const OCR_CHECK_SHARE_PERCENT = 50;

/** The review lists at most this many lines to check, each cut at this many characters. */
export const OCR_CHECK_LINES_MAX = 8;
export const OCR_CHECK_LINE_CHARS = 60;

/** Text of an engine error that means the device ran out of memory. */
export const OCR_MEMORY_ERROR = /memory|oom|out of bounds|allocat|rangeerror/i;
