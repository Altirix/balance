export { GROUP_TOKEN_BYTES, GROUP_TOKEN_LENGTH } from '@balance/schema';

export const AUTH_HEADER = 'Authorization';

/** Compared case-insensitively (RFC 6750). */
export const AUTH_SCHEME = 'Bearer';

export const AUTH_CHALLENGE_HEADER = 'WWW-Authenticate';

export const STATE_CACHE_MAX_GROUPS = 256;

/** State cache budget (F2); the entry just stored is always kept. */
export const STATE_CACHE_MAX_BYTES = 512 * 1024 * 1024;

/** With the payload factor this matches a measured 1,300 bytes per event. */
export const STATE_CACHE_EVENT_OVERHEAD_BYTES = 640;

export const STATE_CACHE_PAYLOAD_HEAP_FACTOR = 3;

export const STATE_LOAD_PAGE_EVENTS = 5_000;

/** A stuck client must not grow server memory. */
export const STREAM_MAX_QUEUED_CHUNKS = 16;

export const STREAM_POLL_CHUNK = 500;
