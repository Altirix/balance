import { and, arrayContains, eq, exists, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { MS_PER_DAY } from '@balance/core';
import {
  events,
  groups,
  lockGroupRow,
  pushSubscriptions,
  type Database,
  type Transaction,
} from '@balance/api/store';
import { AUTO_REMINDER_LOCK } from '../constants';
import { deliverGroups, type Outgoing, type PushJobOptions } from './deliver';
import { groupReminderFor } from './messages';

/** A member hears from a group once in this time, counted from any reminder, asked for or not. */
const REMIND_EVERY_MS = 7 * MS_PER_DAY;
/** Reminders go out in the morning of the group: from the first hour until the second. */
const MORNING = { from: 9, until: 12 };

type Device = Outgoing['device'];

const before = (at: Date, ms: number) => new Date(at.getTime() - ms);

function isMorning(timeZone: string, at: Date): boolean {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(at),
  );
  return hour >= MORNING.from && hour < MORNING.until;
}

/**
 * Groups that ever turned reminders on, with a device whose reminder is due. Whether they are on
 * now is in the state of the group.
 */
async function groupsToRemind(db: Database, at: Date): Promise<string[]> {
  const turnedOn = db
    .select({ one: sql`1` })
    .from(events)
    .where(
      and(
        eq(events.groupId, groups.id),
        eq(events.entityType, 'group'),
        eq(events.entityId, groups.id),
        sql`${events.payload}->>'pay_reminders' = 'true'`,
      ),
    );
  const rows = await db
    .selectDistinct({ id: groups.id })
    .from(pushSubscriptions)
    .innerJoin(groups, eq(groups.id, pushSubscriptions.groupId))
    .where(
      and(
        isNull(groups.deletedAt),
        eq(groups.demo, false),
        arrayContains(pushSubscriptions.kinds, ['reminders']),
        or(
          isNull(pushSubscriptions.remindedAt),
          lte(pushSubscriptions.remindedAt, before(at, REMIND_EVERY_MS)),
        ),
        exists(turnedOn),
      ),
    );
  return rows.map((r) => r.id);
}

/** Of these devices, the endpoints that any group reminded in the last day. */
async function remindedToday(
  tx: Transaction,
  devices: readonly Device[],
  at: Date,
): Promise<ReadonlySet<string>> {
  const rows = await tx
    .select({ endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(
      and(
        inArray(
          pushSubscriptions.endpointHash,
          devices.map((d) => d.endpointHash),
        ),
        gt(pushSubscriptions.remindedAt, before(at, MS_PER_DAY)),
      ),
    );
  return new Set(rows.map((r) => r.endpoint));
}

/**
 * The reminders due in a group, marked as sent under its row lock like `takeMessages`. The lock
 * before it makes groups take turns, so two of them never remind one device on the same day.
 */
async function takeReminders(
  { db, loader }: PushJobOptions,
  groupId: string,
  at: Date,
): Promise<Outgoing[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${AUTO_REMINDER_LOCK}::int, 0)`);
    const group = await lockGroupRow(tx, groupId);
    if (group === undefined || group.deletedAt !== null) return [];
    const { state } = await loader.load(tx, groupId, group.headSeq);
    const settings = state.group?.data;
    if (settings?.pay_reminders !== true || !isMorning(settings.time_zone, at)) return [];
    const devices = await tx
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.groupId, groupId));
    const today = await remindedToday(tx, devices, at);
    const since = before(at, REMIND_EVERY_MS).getTime();
    const recent = (d: Device) => today.has(d.endpoint) || (d.remindedAt?.getTime() ?? 0) > since;
    const resting = new Set(devices.filter(recent).map((d) => d.memberId));
    const due = devices.flatMap((device) => {
      if (resting.has(device.memberId) || !device.kinds.includes('reminders')) return [];
      const message = groupReminderFor(state, device.memberId, at);
      return message === null ? [] : [{ device, message }];
    });
    if (due.length === 0) return [];
    await tx
      .update(pushSubscriptions)
      .set({ remindedAt: at })
      .where(
        and(
          eq(pushSubscriptions.groupId, groupId),
          inArray(
            pushSubscriptions.id,
            due.map((x) => x.device.id),
          ),
        ),
      );
    return due;
  });
}

/** Reminds the members who owe, in the groups that turned it on (D63). */
export function createReminderJob(options: PushJobOptions) {
  return {
    async run(at: Date): Promise<void> {
      const due = await groupsToRemind(options.db, at);
      await deliverGroups(options, due, (groupId) => takeReminders(options, groupId, at));
    },
  };
}
