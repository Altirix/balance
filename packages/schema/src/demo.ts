import { z } from 'zod';
import { MAX_DEMO_RESET_HOURS, MIN_DEMO_RESET_HOURS } from './limits';
import { Timestamp } from './primitives';

/**
 * Demo group (D36). One public group that anyone can open from the start page, when the operator
 * turns it on with `DEMO_GROUP=on`. It is replaced by a fresh copy every `demo.resetHours` hours.
 * `off` (the default): no demo route, no start page entry, no demo rows.
 */
export const DEMO_GROUP_MODES = ['off', 'on'] as const;
/** Demo group switch type. */
export type DemoGroupMode = (typeof DEMO_GROUP_MODES)[number];

/**
 * Error code (403) of a request that the demo group refuses: an upload, a receipt scan on the
 * server, a PIN change, a new link, or a delete. A public group must not host files, call a paid
 * provider, or lock out its visitors. Shared with the web client.
 */
export const DEMO_REFUSED_CODE = 'demo_refused';

/** Hours between two resets of the demo group, as the server is set. */
export const DemoResetHours = z.int().min(MIN_DEMO_RESET_HOURS).max(MAX_DEMO_RESET_HOURS);

/**
 * What a member's device learns about a demo group with the group metadata. `resets_at` is the
 * planned time of the next reset (UTC). The worker replaces the group at its first tick after it,
 * and the operator can reset sooner.
 */
export const DemoInfo = z.strictObject({
  resets_at: Timestamp,
  reset_hours: DemoResetHours,
});
/** Demo info type. */
export type DemoInfo = z.infer<typeof DemoInfo>;
