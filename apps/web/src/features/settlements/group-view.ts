import type { ProjectionState } from '@balance/core';
import type { GroupRow } from '../../db/schema';
import { todayOf } from '../../group/events';
import { memberTones } from '../../group/local';
import { useGroupSession } from '../../group/session';
import { useGroupState } from '../expenses/state';
import { buildBalanceView, type BalanceView } from './model';

/** The member who acts on this device, and their group. */
export interface Payer {
  groupId: string;
  memberId: string;
}

/** What every balances screen reads: the group, me, its state and its balances. */
export interface GroupView {
  group: GroupRow;
  who: Payer;
  state: ProjectionState;
  view: BalanceView;
  today: string;
  /** Avatar tones by member, in join order (components/MemberAvatar.tsx). */
  tones: ReadonlyMap<string, number>;
}

interface Built {
  view: BalanceView;
  tones: ReadonlyMap<string, number>;
}

/**
 * Balance views built for each state and member. A state is replaced, never changed, when the
 * group changes: each one is built once however often a screen draws.
 */
const built = new WeakMap<ProjectionState, Map<string, Built>>();

function buildOnce(state: ProjectionState, memberId: string): Built {
  const views = built.get(state) ?? new Map<string, Built>();
  built.set(state, views);
  const known = views.get(memberId);
  if (known !== undefined) return known;
  const next = { view: buildBalanceView(state, memberId), tones: memberTones(state) };
  views.set(memberId, next);
  return next;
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
