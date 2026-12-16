import { project } from '@balance/core';
import { newId, type StoredEvent } from '@balance/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/db/schema';
import { CONFIRMED_STATE_CACHE_MAX_GROUPS } from '../src/group/constants';
import { buildMemberAdded } from '../src/group/events';
import { loadConfirmedState, loadState, toStoredEvent } from '../src/group/local';
import { resetAll, seedGroup } from './helpers';

afterEach(resetAll);

function memberEvent(groupId: string, authorId: string, name: string, seq: number): StoredEvent {
  const memberId = newId();
  const event = buildMemberAdded({
    groupId,
    deviceId: 'device-of-ana',
    authorMemberId: authorId,
    memberId,
    name,
    joinDate: '2025-09-02',
    now: new Date('2025-09-02T10:00:00Z'),
  });
  return toStoredEvent(event, seq);
}

describe('confirmed state cache (security review F2)', () => {
  it('does not refold when nothing changed, and folds only new events', async () => {
    const log = await seedGroup();
    const first = await loadConfirmedState(log.groupId);
    expect(first).toEqual(project(log.stored, log.groupId));
    // Same object: no fold at all for a re-render or an unrelated change.
    expect(await loadConfirmedState(log.groupId)).toBe(first);

    const next = memberEvent(log.groupId, log.creatorId, 'Dan', log.stored.length + 1);
    await getDb().events.put(next);
    const second = await loadConfirmedState(log.groupId);
    expect(second).toEqual(project([...log.stored, next], log.groupId));
    // Only the new event was folded: maps it did not touch are shared with the cached state.
    expect(second.expenses).toBe(first.expenses);
    expect(second.group).toBe(first.group);
    expect(await loadState(log.groupId)).toEqual(second);
  });

  it('starts over when the event at the cached head changed', async () => {
    const log = await seedGroup();
    const cached = await loadConfirmedState(log.groupId);
    const head = log.stored[log.stored.length - 1] as StoredEvent;
    await getDb().events.delete(head.id);
    const swapped = memberEvent(log.groupId, log.creatorId, 'Eve', head.seq);
    await getDb().events.put(swapped);
    const rebuilt = await loadConfirmedState(log.groupId);
    expect(rebuilt).not.toEqual(cached);
    expect(rebuilt).toEqual(project([...log.stored.slice(0, -1), swapped], log.groupId));
  });

  it('keeps at most the configured number of groups', async () => {
    const logs = [];
    for (let i = 0; i <= CONFIRMED_STATE_CACHE_MAX_GROUPS; i++) {
      const log = await seedGroup();
      logs.push({ log, state: await loadConfirmedState(log.groupId) });
    }
    const [oldest, ...rest] = logs;
    // The newest groups are still cached; the oldest was evicted and is folded again.
    for (const { log, state } of rest) {
      expect(await loadConfirmedState(log.groupId)).toBe(state);
    }
    const again = await loadConfirmedState(oldest!.log.groupId);
    expect(again).not.toBe(oldest!.state);
    expect(again).toEqual(oldest!.state);
  });
});
