import { DeleteGroupResponse, KeepGroupResponse } from '@balance/schema';
import { ApiError, errorCode, send, type GroupAuth } from './client';

/**
 * `POST /v1/groups/{id}/delete` (D27). `confirmName` is the group name as the member typed it;
 * the server compares it with the current name. Throws `ApiError`: 422 `confirmation_mismatch`
 * for a wrong name, 410 `group_deleted` when another device deleted the group first.
 */
export async function deleteGroupOnServer(
  groupId: string,
  auth: GroupAuth,
  confirmName: string,
): Promise<void> {
  const { status, ok, json } = await send(`/groups/${encodeURIComponent(groupId)}/delete`, {
    method: 'POST',
    token: auth,
    body: { confirm_name: confirmName },
  });
  if (!ok) throw new ApiError('http', status, errorCode(json));
  if (!DeleteGroupResponse.safeParse(json).success) {
    throw new ApiError('response', status, 'invalid_response');
  }
}

/**
 * `POST /v1/groups/{id}/keep` (O3): "Keep group". Counts as activity while the group is in the
 * warning period. Returns the planned deletion date afterwards (null).
 */
export async function keepGroupOnServer(groupId: string, auth: GroupAuth): Promise<string | null> {
  const { status, ok, json } = await send(`/groups/${encodeURIComponent(groupId)}/keep`, {
    method: 'POST',
    token: auth,
  });
  if (!ok) throw new ApiError('http', status, errorCode(json));
  const parsed = KeepGroupResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', status, 'invalid_response');
  return parsed.data.deletion_planned_on;
}
