import { eq, sql } from 'drizzle-orm';
import type { Transaction } from './client';
import { groups } from './schema/index';

/** "New head" notices (D08): payload `<group id>:<seq>` only, no data, no secrets. */
export const HEAD_NOTIFY_CHANNEL = 'balance_group_head';

const NOTICE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{1,15})$/;

export function parseHeadNotice(
  payload: string | undefined,
): { groupId: string; seq: number } | null {
  const match = payload === undefined ? null : NOTICE.exec(payload);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { groupId: match[1], seq: Number(match[2]) };
}

/** Queues a notice: Postgres sends it at commit only, so no listener hears of an unstored seq. */
export async function notifyGroupHead(
  tx: Transaction,
  groupId: string,
  seq: number,
): Promise<void> {
  await tx.execute(sql`select pg_notify(${HEAD_NOTIFY_CHANNEL}, ${`${groupId}:${seq}`})`);
}

/** Credentials changed: open streams recheck. Call while the group row exists. */
export async function notifyGroupChanged(tx: Transaction, groupId: string): Promise<void> {
  const [row] = await tx
    .select({ headSeq: groups.headSeq })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (row !== undefined) await notifyGroupHead(tx, groupId, row.headSeq);
}
