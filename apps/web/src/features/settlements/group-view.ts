import type { ProjectionState } from '@balance/core';
import { useLiveQuery } from '../../db/live';
import { getDb, type GroupRow } from '../../db/store';
import { todayOf } from '../../group/events';
import { buildGroupLink, shareGroupLink, type ShareResult } from '../../group/link';
import { memberTones } from '../../group/local';
import { useGroupSession } from '../../group/session';
import { photoRowsOf, releaseDrafts, type PhotoRow } from '../attachments/photos';
import { kickUploads } from '../attachments/queue';
import { useGroupState } from '../expenses/state';
import { buildBalanceView, type BalanceView } from './model';

/** What every balances screen reads: the group, me, its state and its balances. */
export interface GroupView {
  group: GroupRow;
  who: { groupId: string; memberId: string };
  state: ProjectionState;
  view: BalanceView;
  today: string;
  /** Avatar tones by member, in join order (components/MemberAvatar.tsx). */
  tones: ReadonlyMap<string, number>;
}

type Built = Pick<GroupView, 'view' | 'tones'>;

// A state is replaced, never changed: each view is built once per state and member.
const built = new WeakMap<ProjectionState, Map<string, Built>>();

function buildOnce(state: ProjectionState, memberId: string): Built {
  const views = built.get(state) ?? new Map<string, Built>();
  built.set(state, views);
  const view = views.get(memberId) ?? {
    view: buildBalanceView(state, memberId),
    tones: memberTones(state),
  };
  views.set(memberId, view);
  return view;
}

/** The group view, or null while the session or the state loads. */
export function useGroupView(): GroupView | null {
  const session = useGroupSession();
  const ready = session.status === 'ready' ? session : null;
  const state = useGroupState(ready?.group.group_id);
  if (ready === null || state === undefined) return null;
  const who = { groupId: ready.group.group_id, memberId: ready.memberId };
  return {
    group: ready.group,
    who,
    state,
    ...buildOnce(state, who.memberId),
    today: todayOf(state),
  };
}

/** The link that lets someone into the group, as the invite card shows and copies it. */
export const inviteLinkOf = (group: Pick<GroupRow, 'group_id' | 'token'>): string =>
  buildGroupLink(group.group_id, group.token);

/** Shares the group link with the share sheet, or copies it. */
export function shareGroup(group: GroupRow, message: string): Promise<ShareResult> {
  return shareGroupLink(group.group_id, group.token, group.name, message);
}

/** The photos picked for a new payment, live: drafts on this device until it is saved. */
export function usePaymentPhotos(paymentId: string): PhotoRow[] {
  return useLiveQuery(() => photoRowsOf(getDb(), paymentId), [paymentId], []);
}

/** The payment is queued: its photos may upload now. It never waits for them. */
export async function releasePaymentPhotos(groupId: string, paymentId: string): Promise<void> {
  await releaseDrafts(getDb(), paymentId);
  kickUploads(groupId);
}
