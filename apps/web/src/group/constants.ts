/**
 * Groups whose confirmed projected state `loadState` keeps in memory (security review F2). Each
 * entry is a full projection with history; a device rarely has more than a few groups open.
 */
export const CONFIRMED_STATE_CACHE_MAX_GROUPS = 4;
