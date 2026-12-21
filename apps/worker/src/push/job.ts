import { and, asc, eq, gt, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import {
  events,
  groups,
  lockGroupRow,
  pushSubscriptions,
  rowToStoredEvent,
  safeErrorLabel,
  type Database,
  type GroupStateLoader,
  type Log,
  type Transaction,
} from '@balance/api/store';
import { NOTIFIED, newsFor, reminderFor, type PushMessage } from './messages';
import type { SendPush } from './send';

/** Groups handled by one run. The rest wait for the next. */
const GROUPS_PER_RUN = 200;
/** New entries read for one message: past this the count in it is a floor. */
const EVENTS_PER_GROUP = 100;

type Device = typeof pushSubscriptions.$inferSelect;
interface Outgoing {
  device: Device;
  message: PushMessage;
}

export interface PushJobOptions {
  db: Database;
  loader: GroupStateLoader;
  send: SendPush;
  log: Log;
}

/** Groups with a device that has not heard of the head, or waits for a reminder. */
async function waitingGroups(db: Database): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: groups.id })
    .from(pushSubscriptions)
    .innerJoin(groups, eq(groups.id, pushSubscriptions.groupId))
    .where(
      and(
        isNull(groups.deletedAt),
        or(gt(groups.headSeq, pushSubscriptions.seenSeq), isNotNull(pushSubscriptions.remindedBy)),
      ),
    )
    .limit(GROUPS_PER_RUN);
  return rows.map((r) => r.id);
}

/** Entries of members and bills after `seq`; an import (a batch) notifies nobody. */
async function newEntries(tx: Transaction, groupId: string, seq: number) {
  const types = Object.keys(NOTIFIED);
  const rows = await tx
    .select()
    .from(events)
    .where(
      and(
        eq(events.groupId, groupId),
        gt(events.seq, seq),
        inArray(events.type, types),
        isNull(events.batchId),
      ),
    )
    .orderBy(asc(events.seq))
    .limit(EVENTS_PER_GROUP);
  return rows.map(rowToStoredEvent);
}

/**
 * Works out the messages of a group and moves its devices to the head in one transaction, under
 * the group row lock: two workers never tell a device twice. The caller sends after the commit,
 * so a crash loses a message rather than repeating it.
 */
async function takeMessages(options: PushJobOptions, groupId: string): Promise<Outgoing[]> {
  return options.db.transaction(async (tx) => {
    const group = await lockGroupRow(tx, groupId);
    if (group === undefined || group.deletedAt !== null) return [];
    const ofGroup = eq(pushSubscriptions.groupId, groupId);
    const devices = await tx.select().from(pushSubscriptions).where(ofGroup);
    const { state } = await options.loader.load(tx, groupId, group.headSeq);
    const from = Math.min(...devices.map((d) => d.seenSeq));
    const entries = await newEntries(tx, groupId, from);
    await tx
      .update(pushSubscriptions)
      .set({ seenSeq: group.headSeq, remindedBy: null })
      .where(ofGroup);
    return devices.flatMap((device) => {
      const fresh = entries.filter((e) => e.seq > device.seenSeq);
      const messages = [
        newsFor(state, fresh, device),
        device.remindedBy === null ? null : reminderFor(state, device, device.remindedBy),
      ];
      return messages.flatMap((message) => (message === null ? [] : [{ device, message }]));
    });
  });
}

/** Sends what is new to every device that waits for it (D60). */
export function createPushJob(options: PushJobOptions) {
  const { db, send, log } = options;
  const deliver = async ({ device, message }: Outgoing) => {
    const result = await send(device, message);
    if (result === 'gone') {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
    }
    return result;
  };
  return {
    async run(): Promise<void> {
      for (const groupId of await waitingGroups(db)) {
        try {
          const results = await Promise.all((await takeMessages(options, groupId)).map(deliver));
          const failed = results.filter((r) => r === 'failed').length;
          if (failed > 0) log('warn', `notifications not sent: ${failed} of ${results.length}`);
        } catch (err) {
          // One bad group does not hold up the others.
          log('error', `notifications of a group failed: ${safeErrorLabel(err)}`);
        }
      }
    },
  };
}
