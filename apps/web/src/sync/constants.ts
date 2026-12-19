/** Conflict notices the banner shows at once; more wait behind a "more" line (D07). */
export const CONFLICT_NOTICES_VISIBLE = 3;

/** Push reason codes: a provider rate that is not the server's, or that it cannot give yet. */
export const RATE_MISMATCH_CODE = 'RATE_MISMATCH';
export const RATE_UNAVAILABLE_CODE = 'RATE_UNAVAILABLE';

/** Reject codes the client sets for an event the server refuses as a whole request. */
export const EVENT_TOO_LARGE_CODE = 'EVENT_TOO_LARGE';
export const DATA_REJECTED_REJECT_CODE = 'DATA_REJECTED';

/** Per-group `meta` key prefixes; "leave group" deletes them all. */
export const LOCK_NAME_PREFIX = 'balance-sync:';
export const RATE_REFUSED_KEY_PREFIX = 'rate_refused:';
export const RATE_NOTICE_KEY_PREFIX = 'rate_notice:';

/**
 * Why a sync step stopped, other than an API error. `gap`: a pulled page skips a seq (I02), its
 * gapless prefix was stored. `mismatch`: the server log does not match the local one. `quota`,
 * `instance_full`: the group or the server is full, data stays local. `lock_lost`: another tab
 * took the expired lease. `gone`: the group row left this device ("leave group").
 */
export class SyncStop extends Error {
  constructor(
    readonly reason: 'gap' | 'mismatch' | 'quota' | 'instance_full' | 'lock_lost' | 'gone',
  ) {
    super(`Sync stopped: ${reason}`);
    this.name = 'SyncStop';
  }
}
