import { newId } from '@balance/schema';
import { getDb } from '../src/db/schema';
import { buildMemberAdded } from '../src/group/events';
import { toStoredEvent } from '../src/group/local';
import { seedGroup } from './helpers';

/** The seeded group (Ana, Ben, Chloe, all joined 2025-09-01) plus Dan, who joins 2025-10-15. */
export async function seedWithDan() {
  const log = await seedGroup();
  const danId = newId();
  const event = buildMemberAdded({
    groupId: log.groupId,
    deviceId: 'device-of-ana',
    authorMemberId: log.creatorId,
    now: new Date('2025-10-15T10:00:00Z'),
    memberId: danId,
    name: 'Dan',
    joinDate: '2025-10-15',
  });
  await getDb().events.put(toStoredEvent(event, log.stored.length + 1));
  const [ana, ben, chloe] = log.events.slice(1).map((e) => e.entity_id);
  return {
    groupId: log.groupId,
    ana: ana as string,
    ben: ben as string,
    chloe: chloe as string,
    dan: danId,
    lastSeq: log.stored.length + 1,
  };
}

/** Events in the outbox of the device, in local order. */
export async function outboxEvents() {
  const rows = await outboxRows();
  return rows.map((r) => r.event);
}

/** Outbox rows in local order. */
export async function outboxRows() {
  const rows = await getDb().outbox.toArray();
  return rows.sort((a, b) => a.local_order - b.local_order);
}

/** Adds a member who joined on 15 Oct 2025 to a seeded group (for big-group screens). */
export async function seedMember(
  g: { groupId: string; lastSeq: number; ana: string },
  name: string,
) {
  const memberId = newId();
  const event = buildMemberAdded({
    groupId: g.groupId,
    deviceId: 'device-of-ana',
    authorMemberId: g.ana,
    now: new Date('2025-10-15T11:00:00Z'),
    memberId,
    name,
    joinDate: '2025-10-15',
  });
  g.lastSeq += 1;
  await getDb().events.put(toStoredEvent(event, g.lastSeq));
  return memberId;
}
