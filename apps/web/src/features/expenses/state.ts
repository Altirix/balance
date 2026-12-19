import type { ProjectionState } from '@balance/core';
import { liveCacheFamily, useLiveQuery } from '../../db/live';
import { loadState } from '../../group/local';
import { useGroupSession } from '../../group/session';

/**
 * Live current state of a group: the confirmed log with pending outbox events on top
 * (core `project` and `applyPending`). Updates when IndexedDB changes, so a saved expense shows
 * at once. Returns undefined for the first moment.
 */
const KEPT = liveCacheFamily<ProjectionState | undefined>();

export function useGroupState(groupId: string | undefined): ProjectionState | undefined {
  return useLiveQuery(
    () => (groupId === undefined ? undefined : loadState(groupId)),
    [groupId],
    undefined,
    KEPT(groupId ?? ''),
  );
}

/** What every expense screen needs: who and where, once the group and state are loaded. */
export interface ExpenseScreenContext {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  /** Group base currency. Null when the group record is not in the state yet. */
  currency: string;
  timeZone: string;
}

/** Group session plus live state. Null while loading. Group screens sit behind `RequireMember`. */
export function useExpenseScreenContext(): ExpenseScreenContext | null {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const state = useGroupState(groupId);
  if (session.status !== 'ready' || state === undefined || state.group === null) return null;
  return {
    groupId: session.group.group_id,
    memberId: session.memberId,
    state,
    currency: state.group.data.base_currency,
    timeZone: state.group.data.time_zone,
  };
}
