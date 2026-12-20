/** Restore a backup that makes a new group (start page). */
export const IMPORT_PATH = '/import';
/** Restore a backup into the group that is open. */
export const RESTORE_PATH = '/more/restore';

/** Route of the import wizard. It runs inside a group, so it sits with the group screens. */
export const SPLITWISE_IMPORT_PATH = '/more/import';

/** Prefix of the key in `meta` that holds the unfinished import of a group. */
export const IMPORT_JOB_KEY_PREFIX = 'import_job:';

/** Push reason code when the group already has the most open import batches. */
export const OPEN_LIMIT_CODE = 'BATCH_OPEN_LIMIT';
