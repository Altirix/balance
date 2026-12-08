import { DEMO_REFUSED_CODE, type ClientEvent } from '@balance/schema';
import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { GroupAuthEnv } from '../auth/group-auth';
import { errorBody } from '../http/errors';

/**
 * What the public demo group (D36) refuses, and why. Anyone can open it, so it must not:
 *
 * | Refused | Why | Where |
 * |---|---|---|
 * | Uploads of photos and kept receipt pictures | Strangers must not host files on the server. | `PUT /groups/{id}/attachments/{attId}` (403), `attachment.added` in a push |
 * | The server receipt reader | It may call a paid provider. | `POST /groups/{id}/scan` (403), whatever `SCAN_PROVIDER` is |
 * | PIN set or remove, new link | One visitor would lock out every other one, and the start page would hand out a dead link. | `POST /groups/{id}/pin`, `/pin/remove`, `/link` (403) |
 * | Delete for everyone | Only a reset replaces the demo group. | `POST /groups/{id}/delete` (403) |
 * | Imports | Large batches, and the demo is not a place for real data. | Events of an import batch in a push |
 * | Payment details | A stranger could put a real account behind a made-up member, and the pay screen would open it. | `member.added` and `member.updated` with payment handles in a push |
 *
 * Everything else works as in any group, inside the smaller demo quota (`demoQuota`).
 */

/** Fixed text of the 403. */
export const DEMO_REFUSED_MESSAGE =
  'This is the public demo group. This action is turned off here.';

/** Fixed reason of a pushed event that the demo group refuses. No request data in it. */
export const DEMO_REFUSED_REASON =
  'The public demo group takes no photos, imports, or payment details.';

/** The 403 of a request that the demo group refuses. */
export function demoRefused(c: Context): Response {
  return c.json(errorBody(DEMO_REFUSED_CODE, DEMO_REFUSED_MESSAGE), 403);
}

/**
 * Middleware after `groupAuth`: answers 403 `demo_refused` when the token opened a demo group,
 * before any budget is taken or any body byte is read.
 */
export function refuseInDemo(): MiddlewareHandler<GroupAuthEnv> {
  return createMiddleware<GroupAuthEnv>(async (c, next) => {
    if (c.get('group').demo) return demoRefused(c);
    await next();
  });
}

/** True when the demo group refuses this event in a push. */
export function demoRefusesEvent(e: ClientEvent): boolean {
  if (e.batch_id !== null || e.type === 'import.committed') return true;
  if (e.type === 'attachment.added') return true;
  if (e.type === 'member.added' || e.type === 'member.updated') {
    return e.payload.payment_handles.length > 0;
  }
  return false;
}
