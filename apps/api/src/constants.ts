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
