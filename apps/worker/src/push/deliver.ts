import { eq } from 'drizzle-orm';
import {
  pushSubscriptions,
  safeErrorLabel,
  type Database,
  type GroupStateLoader,
  type Log,
} from '@balance/api/store';
import type { PushMessage } from './messages';
import type { SendPush } from './send';

export interface Outgoing {
  device: typeof pushSubscriptions.$inferSelect;
  message: PushMessage;
}

export interface PushJobOptions {
  db: Database;
  loader: GroupStateLoader;
  send: SendPush;
  log: Log;
}

/** Sends what `take` gives for each group, and forgets the devices that are gone. */
export async function deliverGroups(
  { db, send, log }: PushJobOptions,
  groupIds: readonly string[],
  take: (groupId: string) => Promise<Outgoing[]>,
): Promise<void> {
  const deliver = async ({ device, message }: Outgoing) => {
    const result = await send(device, message);
    if (result === 'gone') {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
    }
    return result;
  };
  for (const groupId of groupIds) {
    try {
      const results = await Promise.all((await take(groupId)).map(deliver));
      const failed = results.filter((r) => r === 'failed').length;
      if (failed > 0) log('warn', `notifications not sent: ${failed} of ${results.length}`);
    } catch (err) {
      // One bad group does not hold up the others.
      log('error', `notifications of a group failed: ${safeErrorLabel(err)}`);
    }
  }
}
