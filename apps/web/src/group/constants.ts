/**
 * Groups whose confirmed projected state `loadState` keeps in memory (security review F2). Each
 * entry is a full projection with history; a device rarely has more than a few groups open.
 */
export const CONFIRMED_STATE_CACHE_MAX_GROUPS = 4;

/**
 * How long a PIN or link call that sends a new token or grant may still reach the server
 * (security review M2-14 R8). Until then a refusal of the saved pair does not drop it. Above the
 * API request timeout (30 s), with room for a slow network. After a call with no answer, or a tab
 * that died mid-call, the clean-up of the pair waits this long.
 */
export const NEXT_CALL_WINDOW_MS = 60_000;
