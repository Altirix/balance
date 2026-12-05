/*
 * Constants of the on-device receipt reader (D33). One place, so no number or path is repeated.
 * The files come from the app's own origin. Nothing is fetched from another host.
 */

/**
 * Version of the reader files and the folder name under `/ocr/`. It is the version of the
 * `tesseract.js` package. The build stops when the installed package has another version, so a
 * dependency update cannot ship without a new folder (and a new cache).
 */
export const OCR_VERSION = '7.0.0';

/** Folder of the reader files in the build and on the server. */
export const OCR_BASE_PATH = `/ocr/${OCR_VERSION}`;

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

/** The reader files. `core` has two builds: one with SIMD (fast) and one without. */
export const OCR_FILES = {
  /** The small script that makes the worker (`tesseract.esm.min.js`, saved as `engine.js`). */
  loader: {
    file: 'engine.js',
    bytes: 63_220,
    sha256: '64871d76c75609fd5413b88a8171e2ef40deedd77d5875ba23df104b2d05eb29',
  },
  /** The worker script. It runs in a worker: no blob, so the worker CSP stays `'self'`. */
  worker: {
    file: 'worker.min.js',
    bytes: 111_307,
    sha256: '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d',
  },
  coreSimd: {
    file: 'tesseract-core-simd-lstm.wasm.js',
    bytes: 3_899_472,
    sha256: 'c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38',
  },
  corePlain: {
    file: 'tesseract-core-lstm.wasm.js',
    bytes: 3_896_484,
    sha256: 'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680',
  },
  /** English, integer model, gzip. The worker unpacks it. */
  data: {
    file: 'eng.traineddata.gz',
    bytes: 2_952_873,
    sha256: '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91',
  },
} as const satisfies Record<string, OcrAssetFile>;

/** The kind of core that a device uses. */
export type OcrCoreKind = 'coreSimd' | 'corePlain';

/** Content types of the reader files (the dev server and the tests use them). */
export const OCR_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8',
  '.gz': 'application/gzip',
};

/** Language code and engine mode (1 is LSTM only) that `createWorker` takes. */
export const OCR_LANGUAGE = 'eng';
export const OCR_ENGINE_MODE = 1;

/**
 * Page segmentation mode "single uniform block" (6) fits a receipt: a name and its right aligned
 * price stay on one line. (Mode 4 split the prices off the names in the e2e picture.) Keep the
 * spaces between words.
 */
export const OCR_PAGE_SEGMENTATION_MODE = '6';
export const OCR_PRESERVE_SPACES = '1';

/** The resolution that the reader assumes. It stops a guess (and a console note) per photo. */
export const OCR_USER_DPI = '300';

/** Cache Storage: name prefix, and the full name of this version. Other prefixed caches go. */
export const OCR_CACHE_PREFIX = 'balance-ocr-';
export const OCR_CACHE_NAME = `${OCR_CACHE_PREFIX}${OCR_VERSION}`;

/** Bytes per megabyte in the size that the screen shows ("about 7 MB"). */
export const OCR_BYTES_PER_MB = 1_000_000;

/** One run (worker start and reading) is stopped after this many milliseconds. */
export const OCR_RUN_TIMEOUT_MS = 120_000;

/** The worker is ended after this many idle milliseconds, so its memory goes back. */
export const OCR_IDLE_TERMINATE_MS = 30_000;

/** The photo is made smaller than this on its longest side (the existing pipeline). */
export const OCR_MAX_SIDE = 2_048;

/** A photo with a shorter longest side is made larger up to this side, for small text. */
export const OCR_MIN_LONG_SIDE = 1_600;

/** The most that a photo is made larger. */
export const OCR_MAX_UPSCALE = 3;

/** Weights of red, green, and blue for the grey value, in thousandths (they add up to 1000). */
export const OCR_GREY_WEIGHTS = { red: 299, green: 587, blue: 114 } as const;
export const OCR_GREY_SCALE = 1_000;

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
export const OCR_MEMORY_ERROR = /memory|oom|out of bounds|allocation|rangeerror/i;
