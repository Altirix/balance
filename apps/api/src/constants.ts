/** Group token sizes and the create limit live in packages/schema, shared with the web client. */
export { GROUP_TOKEN_BYTES, GROUP_TOKEN_LENGTH, MAX_INITIAL_MEMBERS } from '@balance/schema';

/** Bytes in a stored token hash (SHA-256). Matches the `groups_token_hash_len` check. */
export const TOKEN_HASH_BYTES = 32;

/** Request header that carries the group token (02 Architecture section 7). */
export const AUTH_HEADER = 'Authorization';

/** Auth scheme in `AUTH_HEADER`. Compared without regard to letter case (RFC 6750). */
export const AUTH_SCHEME = 'Bearer';

/** Challenge header sent with every 401. */
export const AUTH_CHALLENGE_HEADER = 'WWW-Authenticate';

/**
 * Largest number of groups whose projected state the in-memory state cache keeps (least recently
 * used first out). Each entry holds a full projection with history.
 */
export const STATE_CACHE_MAX_GROUPS = 256;

/**
 * Approximate memory budget of the state cache in bytes (security review F2). Entries are evicted
 * least recently used first until the total fits. The entry just stored is always kept, so one
 * group above the budget still folds only once.
 */
export const STATE_CACHE_MAX_BYTES = 512 * 1024 * 1024;

/**
 * Estimated heap bytes of one folded event beyond its payload: the record, its revision in the
 * history, and the envelope fields. With the payload factor below this matches a measured
 * 1,300 bytes per event (130 MB) for a 100,000-settlement log with 224-byte payloads.
 */
export const STATE_CACHE_EVENT_OVERHEAD_BYTES = 640;

/** Estimated heap bytes of a payload per byte of its JSON text. */
export const STATE_CACHE_PAYLOAD_HEAP_FACTOR = 3;

/**
 * Events read and folded per step when the state loader folds a log on a cache miss. Between
 * steps the loader yields to the event loop, so a cold fold of a large group does not block
 * other requests, and only one page of rows is in memory at a time.
 */
export const STATE_LOAD_PAGE_EVENTS = 5_000;

/**
 * Chunks an event stream may have waiting for a client that does not read (M3-06). Past it the
 * stream is closed: a stuck client must not grow server memory. A notice or heartbeat is one
 * chunk of a few bytes.
 */
export const STREAM_MAX_QUEUED_CHUNKS = 16;

/** Groups whose head one poll query reads, while the stream hub cannot hear notices. */
export const STREAM_POLL_CHUNK = 500;
