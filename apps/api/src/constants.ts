/** Bytes of entropy in a group token (D01: 128 bits). */
export const GROUP_TOKEN_BYTES = 16;

/** Characters in an encoded group token: base64url without padding of `GROUP_TOKEN_BYTES`. */
export const GROUP_TOKEN_LENGTH = Math.ceil((GROUP_TOKEN_BYTES * 8) / 6);

/** Bytes in a stored token hash (SHA-256). Matches the `groups_token_hash_len` check. */
export const TOKEN_HASH_BYTES = 32;

/** Request header that carries the group token (02 Architecture section 7). */
export const AUTH_HEADER = 'Authorization';

/** Auth scheme in `AUTH_HEADER`. Compared without regard to letter case (RFC 6750). */
export const AUTH_SCHEME = 'Bearer';

/** Challenge header sent with every 401. */
export const AUTH_CHALLENGE_HEADER = 'WWW-Authenticate';

/**
 * Largest number of `member.added` events in a create request: the creator plus members typed on
 * the create form (05 User flows 3a). The docs give no limit; this is a chosen guard.
 */
export const MAX_INITIAL_MEMBERS = 50;
