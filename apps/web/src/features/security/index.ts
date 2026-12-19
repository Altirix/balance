import type { GroupRow } from '../../db/schema';
import { getDb } from '../../db/schema';
import { useLiveQuery } from '../../db/live';
import { forgetLastCurrency } from '../currency/last';
import { joinFromPendingLink } from '../../group/join';
import { buildGroupLink } from '../../group/link';
import { leaveGroupOnDevice } from '../../group/security';
import { readSession } from '../../group/session';
import { shareGroupLink, type ShareResult } from '../../group/share';

/*
 * Who may open a group on this device (D01, D03, D26): the group link, its PIN, joining from a
 * link, and leaving. The screens of Settings, the join screen and the PIN screens read and write
 * through here.
 */

export { unlockPendingLink } from '../../group/join';
export {
  refreshPinState,
  removePin,
  rotateLink,
  setPin,
  unlockStoredGroup,
  type SecurityOutcome,
} from '../../group/security';
export { useUnsentCount } from '../../group/deleted';

/** The link and PIN of a stored group, or undefined while it loads or once it is gone. */
export interface GroupAccess {
  token: string;
  pinSet: boolean;
}

async function readAccess(groupId: string): Promise<GroupAccess | undefined> {
  const row = await getDb().groups.get(groupId);
  return row === undefined ? undefined : { token: row.token, pinSet: row.pin_set === true };
}

/** The link token and PIN state of a group, live. */
export function useGroupAccess(groupId: string): GroupAccess | undefined {
  return useLiveQuery(() => readAccess(groupId), [groupId]);
}

/** The PIN of the group, true or false, or undefined while it loads. */
export function usePinSet(groupId: string): boolean | undefined {
  return useLiveQuery(async () => (await getDb().groups.get(groupId))?.pin_set, [groupId]);
}

/** The link to send to the other members. */
export const groupLink = (groupId: string, token: string): string => buildGroupLink(groupId, token);

/** Shares the group link with the share sheet, or copies it. */
export const shareGroup = (
  group: Pick<GroupRow, 'group_id' | 'token' | 'name'>,
  message: string,
): Promise<ShareResult> => shareGroupLink(group.group_id, group.token, group.name, message);

/** "Leave group on this device" (F11): the group and its data leave; the server keeps it. */
export async function leaveGroup(groupId: string): Promise<void> {
  await leaveGroupOnDevice(groupId);
  forgetLastCurrency(groupId);
}

/** Where the join screen goes next, or why it stays. */
export type JoinStep =
  { kind: 'go'; to: '/who' | '/group' | '/deleted' } | { kind: 'invalid' | 'unreachable' | 'pin' };

/**
 * Opens the group of the link this device holds (`/g`). With no link, the stored group opens, if
 * there is one.
 */
export async function joinStep(): Promise<JoinStep> {
  const result = await joinFromPendingLink();
  switch (result.kind) {
    case 'joined':
      return { kind: 'go', to: result.needsMember ? '/who' : '/group' };
    case 'deleted':
      return { kind: 'go', to: '/deleted' };
    case 'no-link': {
      const session = await readSession();
      if (session.status === 'ready') return { kind: 'go', to: '/group' };
      if (session.status === 'no-member') return { kind: 'go', to: '/who' };
      return { kind: 'invalid' };
    }
    default:
      return { kind: result.kind };
  }
}
