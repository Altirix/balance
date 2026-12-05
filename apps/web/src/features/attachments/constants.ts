import { MAX_ATTACHMENTS_PER_OWNER } from '@balance/schema';

/**
 * Photos on one expense or settlement: the limit of the schema package, which the server checks
 * too. The app checks it on this device first, so the member sees it before an upload.
 */
export const MAX_PHOTOS_PER_OWNER = MAX_ATTACHMENTS_PER_OWNER;

/**
 * Most bytes of photo files that stay in the local cache (`blobs`) of this device. Past it, the
 * least recently viewed files that the server already holds are removed (they load again when
 * needed). A photo that is not uploaded yet is never removed.
 */
export const BLOB_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/** A photo that was only picked in a form that was never saved is removed after this time. */
export const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Wait before the next try when the instance storage is full, in milliseconds. */
export const INSTANCE_FULL_RETRY_MS = 10 * 60 * 1000;

/** A thumbnail counts as viewed again only after this time, so the list does not write often. */
export const VIEWED_TOUCH_MS = 60 * 60 * 1000;

/** Longest wait for a `Retry-After` hint that the app accepts, in milliseconds. */
export const RETRY_AFTER_MAX_MS = 10 * 60 * 1000;

/** Name prefix of the cross-tab lock of the upload queue of one group. */
export const UPLOAD_LOCK_PREFIX = 'balance-attachment-uploads:';
