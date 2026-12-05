/** Constants of the Splitwise import wizard (F13, M4-09). Nothing in this folder inlines these. */

/** Route of the wizard. It runs inside a group, so it sits with the group screens. */
export const SPLITWISE_IMPORT_PATH = '/more/import';

/** Route of the activity log, where a batch is undone. */
export const ACTIVITY_PATH = '/activity';

/** Route of the group balances. */
export const BALANCES_PATH = '/group';

/** Route of the settings screen. */
export const SETTINGS_PATH = '/more/settings';

/** Bytes in one megabyte, for the size line. */
export const BYTES_PER_MEGABYTE = 1024 * 1024;

/** Prefix of the key in `meta` that holds the unfinished import of a group. */
export const IMPORT_JOB_KEY_PREFIX = 'import_job:';

/** A date that only fills the unused date of the rate check. */
export const RATE_CHECK_DATE = '2000-01-01';

/** MIME types and extensions that the file picker offers. */
export const FILE_ACCEPT = '.csv,text/csv';

/** Most warnings, blockers, and left out rows that the preview lists. The rest is counted. */
export const PREVIEW_LIST_LIMIT = 100;

/** Push reason code when the group already has the most open import batches. */
export const OPEN_LIMIT_CODE = 'BATCH_OPEN_LIMIT';

/** Push reason code when a batch has more events than `MAX_IMPORT_BATCH_EVENTS`. */
export const BATCH_SIZE_CODE = 'BATCH_SIZE_LIMIT';

/**
 * How the server counts the bytes of one batch event (`eventStorageBytes` in the API): the payload
 * as compact JSON times `PAYLOAD_STORAGE_RATIO`, rounded up, plus `EVENT_ROW_OVERHEAD_BYTES`.
 * The API does not export these, so they are mirrored here. The default cap is
 * `DEFAULT_MAX_BATCH_BYTES` of `@balance/schema`.
 */
export const PAYLOAD_STORAGE_RATIO: readonly [number, number] = [4, 3];

/** Fixed bytes that the server adds for each stored event. See `PAYLOAD_STORAGE_RATIO`. */
export const EVENT_ROW_OVERHEAD_BYTES = 400;
