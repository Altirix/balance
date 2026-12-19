import type { GroupRow } from '../../db/schema';
import { buildGroupLink } from '../../group/link';
import { shareGroupLink, type ShareResult } from '../../group/share';

/** The link that lets someone into the group, as the invite card shows and copies it. */
export const inviteLinkOf = (group: Pick<GroupRow, 'group_id' | 'token'>): string =>
  buildGroupLink(group.group_id, group.token);

/** Shares the group link with the share sheet, or copies it (group/share.ts). */
export function shareGroup(
  group: Pick<GroupRow, 'group_id' | 'token' | 'name'>,
  message: string,
): Promise<ShareResult> {
  return shareGroupLink(group.group_id, group.token, group.name, message);
}
