/** Constants of the receipt scan (F14). One place, so no number is repeated in code. */

/** Route of the scan screen. It starts at the capture view and ends at the review view. */
export const SCAN_ROUTE = '/group/scan';

/** Route of the assign screen of a receipt (02 Architecture 13). */
export function receiptAssignPath(expenseId: string): string {
  return `/group/expenses/${encodeURIComponent(expenseId)}/assign`;
}

/** Milliseconds between two reads of a scan job. */
export const SCAN_POLL_INTERVAL_MS = 2_000;

/** The app stops waiting after this many milliseconds. The server ends a job sooner (90 s). */
export const SCAN_POLL_GIVE_UP_MS = 180_000;

/** Reads of a job that may fail with no answer in a row before the scan counts as offline. */
export const SCAN_POLL_MAX_NETWORK_FAILURES = 3;

/** Longest side that the scan photo is resized to when the server allows it. Receipts need detail. */
export const SCAN_TARGET_SIDE = 2_048;

/** The side is cut by this factor while the file is over the byte limit of the server. */
export const SCAN_SIDE_STEP = 0.75;

/** Below this side the receipt text is not readable, so the photo counts as too large. */
export const SCAN_MIN_SIDE = 900;

/** Most photos of one receipt that the reader on this device stitches together (F14). */
export const SCAN_MAX_PHOTOS = 12;

/**
 * Photos stitch as text when they hold at least this many coded item rows together. Fewer rows
 * mean a receipt with no item codes, which the plain reader handles.
 */
export const SCAN_STITCH_MIN_CODED_ROWS = 3;

/**
 * Readings of each photo on this device: the photo is prepared and read this many ways, and the
 * readings vote (`fuseReadings` of core). Each one costs one more run of the reader. Core has 3
 * preparations; 2 is the default.
 */
export const SCAN_READINGS = 2;

/**
 * The reader of this device by default (D33, 02 Architecture 13): `paddle` (PaddleOCR PP-OCRv4
 * in ONNX Runtime Web) or `tesseract`. Tesseract stays as the fallback when PaddleOCR cannot
 * start (no WebAssembly SIMD, too little memory, its files not had offline before first use).
 */
export const SCAN_DEFAULT_ENGINE: 'paddle' | 'tesseract' = 'paddle';

/**
 * A device with this many gigabytes of memory or fewer (`navigator.deviceMemory`) uses Tesseract:
 * one PaddleOCR reading peaks at several hundred megabytes in the worker.
 */
export const SCAN_PADDLE_MIN_MEMORY_GB = 2;

/** A device with this many cores or fewer reads each photo once. */
export const SCAN_FEW_CORES = 4;

/** A device with this many gigabytes of memory or fewer (`navigator.deviceMemory`) reads once. */
export const SCAN_LOW_MEMORY_GB = 4;

/** Longest side of the small picture of a photo in the list. */
export const SCAN_THUMB_SIDE = 160;

/** Where the review draft waits in the session of the tab (never the image). */
export const SCAN_DRAFT_STORAGE_PREFIX = 'balance:scan-review:';

/** Version of the stored review draft. A draft of another version is dropped. */
export const SCAN_DRAFT_VERSION = 1;

/** Longest text of a quantity field. */
export const SCAN_QUANTITY_TEXT_LENGTH = 4;

/** Seconds in a minute and in an hour, for the retry text. */
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_HOUR = 3_600;

/** Under this many seconds the retry text counts seconds. Under the next limit it counts minutes. */
export const RETRY_SECONDS_LIMIT = 90;
export const RETRY_MINUTES_LIMIT = 90 * SECONDS_PER_MINUTE;
