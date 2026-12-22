import { type GroupRow, getDb } from '../../db/store';
import { useLiveQuery } from '../../db/live';
import { forgetLastCurrency } from '../currency/last';
import { forgetPush } from '../push';
import { joinFromPendingLink } from '../../group/join';
import { shareGroupLink } from '../../group/link';
import { leaveGroupOnDevice } from '../../group/security';
import { readSession } from '../../group/session';

// Who may open a group on this device (D01, D03, D26): its link, its PIN, joining, and leaving.

export { unlockPendingLink } from '../../group/join';
export { buildGroupLink as groupLink } from '../../group/link';
export {
  refreshPinState,
  removePin,
  rotateLink,
  setPin,
  unlockStoredGroup,
  type SecurityOutcome,
} from '../../group/security';
export { useUnsentCount } from '../../group/deleted';

/** The stored row's token and PIN state, live; undefined while it loads or once it is gone. */
export function useGroupAccess(groupId: string): { token: string; pinSet: boolean } | undefined {
  return useLiveQuery(async () => {
    const row = await getDb().groups.get(groupId);
    return row && { token: row.token, pinSet: row.pin_set === true };
  }, [groupId]);
}

/** Undefined while it loads, and for a row from before the PIN state was kept. */
export const usePinSet = (groupId: string): boolean | undefined =>
  useLiveQuery(async () => (await getDb().groups.get(groupId))?.pin_set, [groupId]);

/** The share sheet, or a copy. */
export const shareGroup = (group: GroupRow, message: string) =>
  shareGroupLink(group.group_id, group.token, group.name, message);

/** "Leave group on this device" (F11): the group and its data leave; the server keeps it. */
export async function leaveGroup(groupId: string): Promise<void> {
  await forgetPush(groupId);
  await leaveGroupOnDevice(groupId);
  forgetLastCurrency(groupId);
}

export type JoinStep =
  { kind: 'go'; to: '/who' | '/group' | '/deleted' } | { kind: 'invalid' | 'unreachable' | 'pin' };

/** Opens the group of the link this device holds (`/g`); with no link, the stored group. */
export async function joinStep(): Promise<JoinStep> {
  const result = await joinFromPendingLink();
  switch (result.kind) {
    case 'joined':
      return { kind: 'go', to: result.needsMember ? '/who' : '/group' };
    case 'deleted':
      return { kind: 'go', to: '/deleted' };
    case 'no-link': {
      const { status } = await readSession();
      if (status === 'ready') return { kind: 'go', to: '/group' };
      return status === 'no-member' ? { kind: 'go', to: '/who' } : { kind: 'invalid' };
    }
    default:
      return { kind: result.kind };
  }
}
