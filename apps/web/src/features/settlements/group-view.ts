import { countedState, type ProjectionState } from '@balance/core';
import { useLiveQuery } from '../../db/live';
import { getDb, type GroupRow } from '../../db/store';
import { todayOf } from '../../group/events';
import { buildGroupLink, shareGroupLink, type ShareResult } from '../../group/link';
import { memberTones } from '../../group/local';
import { useGroupSession } from '../../group/session';
import { photoRowsOf, releaseDrafts, type PhotoRow } from '../attachments/photos';
import { kickUploads } from '../attachments/queue';
import { useGroupState } from '../expenses/data';
import type { Who } from '../../group/queue';
import { buildBalanceView, type BalanceView } from './model';

/** What every group screen reads: the group, me, its live state, and its balances on demand. */
export interface GroupView extends Who {
  group: GroupRow;
  who: Who;
  state: ProjectionState;
  /** `state` without expenses dated after today: what every balance and total is worked out from. */
  counted: ProjectionState;
  /** Group base currency. */
  currency: string;
  timeZone: string;
  today: string;
  /** Avatar tones by member, in join order (components/MemberAvatar.tsx). */
  tones: ReadonlyMap<string, number>;
  /** The balances, built on first read: only the screens that show them pay for them. */
  readonly view: BalanceView;
}

// A state is replaced, never changed: its tones and each member's view are built once.
const tonesKept = new WeakMap<ProjectionState, ReadonlyMap<string, number>>();
const countedKept = new WeakMap<ProjectionState, { today: string; counted: ProjectionState }>();
const viewsKept = new WeakMap<ProjectionState, Map<string, BalanceView>>();

function tonesOf(state: ProjectionState): ReadonlyMap<string, number> {
  const tones = tonesKept.get(state) ?? memberTones(state);
  tonesKept.set(state, tones);
  return tones;
}

function countedOf(state: ProjectionState, today: string): ProjectionState {
  const kept = countedKept.get(state);
  if (kept?.today === today) return kept.counted;
  const counted = countedState(state, today);
  countedKept.set(state, { today, counted });
  return counted;
}

function viewOf(state: ProjectionState, memberId: string): BalanceView {
  const views = viewsKept.get(state) ?? new Map<string, BalanceView>();
  viewsKept.set(state, views);
  const view = views.get(memberId) ?? buildBalanceView(state, memberId);
  views.set(memberId, view);
  return view;
}

/** The group screen's data, or null while the session or the state loads. */
export function useGroupView(): GroupView | null {
  const session = useGroupSession();
  const ready = session.status === 'ready' ? session : null;
  const state = useGroupState(ready?.group.group_id);
  if (ready === null || state === undefined || state.group === null) return null;
  const today = todayOf(state);
  const counted = countedOf(state, today);
  const who = { groupId: ready.group.group_id, memberId: ready.memberId };
  return {
    ...who,
    group: ready.group,
    who,
    state,
    counted,
    currency: state.group.data.base_currency,
    timeZone: state.group.data.time_zone,
    today,
    tones: tonesOf(state),
    get view() {
      return viewOf(counted, who.memberId);
    },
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
