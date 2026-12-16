/**
 * Largest count of non-zero members for the exact method (D16, section 7.3).
 * Tables then use 2^20 entries: about 8 MB of sums and 1 MB each for `dp` and `choice`.
 * The `maxExactMembers` option can lower it, never raise it.
 */
export const EXACT_MEMBER_LIMIT = 20;
