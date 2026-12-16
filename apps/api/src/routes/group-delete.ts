import { Hono } from 'hono';
import {
  CONFIRMATION_MISMATCH_CODE,
  DeleteGroupRequest,
  type DeleteGroupResponse,
  type KeepGroupResponse,
} from '@balance/schema';
import {
  groupAuth,
  groupDeleted,
  pinRequired,
  unauthorized,
  type GroupAuthEnv,
} from '../auth/group-auth';
import type { Database } from '../db/client';
import { GroupNotFoundError } from '../db/event-store';
import {
  ConfirmationMismatchError,
  deleteGroupByMember,
  finishGroupPurge,
} from '../db/group-delete';
import {
  CredentialsChangedError,
  GrantRevokedError,
  GroupDeletedError,
} from '../db/group-security';
import { keepGroup, type RetentionSettings } from '../db/retention';
import { refuseInDemo } from '../demo/refuse';
import { errorBody } from '../http/errors';
import { parseJsonBody } from '../http/request';
import type { ScanService } from '../scan/service';
import type { RateLimits } from '../security/rate-limit';
import type { ObjectStorage } from '../storage/types';
import type { GroupStateLoader } from '../sync/state-loader';

/** Paths under the API prefix. */
export const DELETE_PATH = '/groups/:id/delete';
export const KEEP_PATH = '/groups/:id/keep';

/** Options of `groupDeleteRoutes`. */
export interface GroupDeleteRoutesOptions {
  /** Object storage of the attachment files. Null: no attachment routes, so no files. */
  storage: ObjectStorage | null;
  retention: RetentionSettings;
  /**
   * Called when the purge after a delete failed (the object store is down). The group is already
   * deleted for every client; the worker finishes the purge. Report only safe fields.
   */
  onPurgeError?: (err: Error) => void;
  /** The scan service, when the scan is on. A delete drops the scan jobs of the group. */
  scan?: Pick<ScanService, 'dropGroup'>;
}

/** Maps a store error to its response, or rethrows. */
function errorResponse(c: Parameters<typeof unauthorized>[0], err: unknown): Response {
  if (err instanceof GroupDeletedError || err instanceof GroupNotFoundError) return groupDeleted(c);
  if (err instanceof CredentialsChangedError) return unauthorized(c);
  if (err instanceof GrantRevokedError) return pinRequired(c);
  throw err;
}

/**
 * Group delete (D27) and "Keep group" (O3) under the API prefix. Both need the token and, when
 * the group has a PIN, the grant, checked again under the group row lock.
 *
 * | Route | Body | Effect |
 * |---|---|---|
 * | `POST /groups/:id/delete` | `confirm_name` | Marks the group deleted, then purges its files and rows (`db/group-delete.ts`). 200, or 422 `confirmation_mismatch`. |
 * | `POST /groups/:id/keep` | none | Counts as activity when the group is in the retention warning period. Returns the planned date (null). |
 *
 * A later request with the same token gets 410 `group_deleted`, also on these routes.
 */
export function groupDeleteRoutes(
  db: Database,
  loader: GroupStateLoader,
  limits: Pick<RateLimits, 'chargeAuthFailure' | 'groupDelete' | 'push'>,
  options: GroupDeleteRoutesOptions,
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  const auth = groupAuth(db, limits);

  // Only a reset replaces the public demo group (D36).
  routes.post(DELETE_PATH, auth, refuseInDemo(), limits.groupDelete, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body = await parseJsonBody(c, DeleteGroupRequest);
    if (!body.ok) return body.response;
    const { tokenHash, grantHash } = c.get('credentials');
    try {
      await deleteGroupByMember(db, {
        groupId: group.id,
        credentials: { tokenHash, grantHash },
        confirmName: body.data.confirm_name,
        loader,
      });
    } catch (err) {
      if (err instanceof ConfirmationMismatchError) {
        return c.json(errorBody(CONFIRMATION_MISMATCH_CODE, 'The group name does not match.'), 422);
      }
      return errorResponse(c, err);
    }
    // No scan job of a deleted group goes on to the GPU or waits in memory (M5 review, U12).
    options.scan?.dropGroup(group.id);
    // The group is gone for every client from the commit above. The purge of files and rows runs
    // now; if it fails, the marked row stays and the worker finishes it on its next tick.
    try {
      await finishGroupPurge(db, options.storage, group.id);
    } catch (err) {
      options.onPurgeError?.(err instanceof Error ? err : new Error('purge failed'));
    }
    const response: DeleteGroupResponse = { deleted: true };
    return c.json(response);
  });

  routes.post(KEEP_PATH, auth, limits.push, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const { tokenHash, grantHash } = c.get('credentials');
    let planned: string | null;
    try {
      planned = await keepGroup(db, group.id, { tokenHash, grantHash }, options.retention);
    } catch (err) {
      return errorResponse(c, err);
    }
    const response: KeepGroupResponse = { deletion_planned_on: planned };
    return c.json(response);
  });

  return routes;
}
