/** Routes of the export and restore screens. */
export const EXPORT_PATH = '/more/export';
export const PRINT_PATH = '/more/export/print';
/** Restore a backup that makes a new group (start page). */
export const IMPORT_PATH = '/import';
/** Restore a backup into the group that is open. */
export const RESTORE_PATH = '/more/restore';

/** Names of the query values of the print route. */
export const PRINT_QUERY = { from: 'from', to: 'to' } as const;
