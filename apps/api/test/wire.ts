import { z } from 'zod';
import {
  CreateGroupResponse,
  PushRejectedResponse,
  PushResponse,
  PushResult,
} from '@balance/schema';

/**
 * The push result as this API sends it: `PushResult` of packages/schema plus the fields that
 * the sync contract adds (`entity_version`, `server_ts`, `clock_ahead`). Once those fields are in
 * packages/schema, these extensions can go and the tests can parse with the schema itself.
 */
export const PushResultWire = PushResult.extend({
  entity_version: z.int().min(1).nullable(),
  server_ts: z.iso.datetime().nullable(),
  clock_ahead: z.boolean(),
});
/** Wire push result type. */
export type PushResultWire = z.infer<typeof PushResultWire>;

/** Accepted push response with wire results. */
export const PushResponseWire = PushResponse.extend({ results: z.array(PushResultWire) });
/** Rejected push response with wire results. */
export const PushRejectedResponseWire = PushRejectedResponse.extend({
  results: z.array(PushResultWire),
});
/** Create group response with wire results. */
export const CreateGroupResponseWire = CreateGroupResponse.extend({
  results: z.array(PushResultWire),
});
