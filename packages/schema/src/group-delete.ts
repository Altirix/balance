import { z } from 'zod';
import { MAX_GROUP_NAME_LENGTH } from './limits';
import { IsoDate } from './primitives';
import { isWellFormedText, normalizeLabel } from './text';

/**
 * Group delete (D27) and inactive group retention (O3). The API and the web app share these
 * shapes and the name rule, so the confirm button and the server agree.
 */

/**
 * Error code (410): the group was deleted. Every group route answers it to a request that shows
 * the last token of the group, also long after the delete (the tombstone). The device then
 * removes the group and its data, and shows "This group was deleted".
 */
export const GROUP_DELETED_CODE = 'group_deleted';

/** Error code (422): the typed group name is not the name of the group. Nothing was deleted. */
export const CONFIRMATION_MISMATCH_CODE = 'confirmation_mismatch';

/**
 * The form in which two group names are compared for the delete confirmation: the label rule of
 * the schema (NFC, trimmed, inner spaces folded), then lower case. Lower case because phone
 * keyboards often capitalise the first letter. The check is a guard against a mistake, not a
 * secret: every member can read the group name.
 */
export function confirmationKey(name: string): string {
  if (!isWellFormedText(name)) return '';
  return normalizeLabel(name).toLowerCase();
}

/** True when `typed` confirms the group `name`. An empty or malformed value never matches. */
export function groupNameConfirms(typed: string, name: string): boolean {
  const key = confirmationKey(typed);
  return key !== '' && key === confirmationKey(name);
}

/**
 * Body of `POST /v1/groups/{id}/delete`. `confirm_name` is the group name as the member typed
 * it. The server compares it with the current name of the group (`groupNameConfirms`).
 */
export const DeleteGroupRequest = z.strictObject({
  // Room for spaces that the rule folds away. The compare rejects anything longer anyway.
  confirm_name: z.string().max(MAX_GROUP_NAME_LENGTH * 2, { abort: true }),
});
/** Delete group request type. */
export type DeleteGroupRequest = z.infer<typeof DeleteGroupRequest>;

/** Response body of a group delete (200). The data is gone or will be gone within one worker tick. */
export const DeleteGroupResponse = z.strictObject({
  deleted: z.literal(true),
});
/** Delete group response type. */
export type DeleteGroupResponse = z.infer<typeof DeleteGroupResponse>;

/**
 * The planned deletion date of an inactive group (O3), in UTC, or null when the group is not in
 * the warning period. Part of `GET /v1/groups/{id}` and of the "Keep group" answer.
 */
export const DeletionPlannedOn = IsoDate.nullable();
/** Planned deletion date type. */
export type DeletionPlannedOn = z.infer<typeof DeletionPlannedOn>;

/**
 * Response body of `POST /v1/groups/{id}/keep`. "Keep group" counts as activity, so after it the
 * group is not in the warning period and the date is null.
 */
export const KeepGroupResponse = z.strictObject({
  deletion_planned_on: DeletionPlannedOn,
});
/** Keep group response type. */
export type KeepGroupResponse = z.infer<typeof KeepGroupResponse>;
