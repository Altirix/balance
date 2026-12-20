export const SCAN_ROUTE = '/group/scan';

export const SCAN_POLL_INTERVAL_MS = 2_000;

/** The app stops waiting after this many milliseconds. The server ends a job sooner (90 s). */
export const SCAN_POLL_GIVE_UP_MS = 180_000;

/** Reads of a job that may fail with no answer in a row before the scan counts as offline. */
export const SCAN_POLL_MAX_NETWORK_FAILURES = 3;

/** Longest side that the scan photo is resized to when the server allows it. */
export const SCAN_TARGET_SIDE = 2_048;

/** The side is cut by this factor while the file is over the byte limit of the server. */
export const SCAN_SIDE_STEP = 0.75;

/** Below this side the receipt text is not readable, so the photo counts as too large. */
export const SCAN_MIN_SIDE = 900;

/** Most photos of one receipt that the reader on this device stitches together. */
export const SCAN_MAX_PHOTOS = 12;

/** Photos are made smaller than this on their longest side before the device reader reads them. */
export const OCR_MAX_SIDE = 2_048;

export const SCAN_THUMB_SIDE = 160;

export const SCAN_DRAFT_STORAGE_PREFIX = 'balance:scan-review:';

/** A stored draft of another version is dropped. */
export const SCAN_DRAFT_VERSION = 1;
