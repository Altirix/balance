import { eq, sql } from 'drizzle-orm';
import type { Transaction } from './client';
import { groups } from './schema/index';

/**
 * Postgres channel of the "new head" notices (D08, M3-06). The payload is `<group id>:<seq>` and
 * nothing else: no event data, no names, no secrets. Every API process listens on this channel
 * with one shared connection and tells its open streams.
 */
export const HEAD_NOTIFY_CHANNEL = 'balance_group_head';

const NOTICE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{1,15})$/;

/** One parsed notice. */
export interface HeadNotice {
  groupId: string;
  seq: number;
}

/** Builds the payload of a notice. */
export function headNoticePayload(groupId: string, seq: number): string {
  return `${groupId}:${seq}`;
}

/** Parses a notice payload. Returns null for anything that is not `<uuid>:<seq>`. */
export function parseHeadNotice(payload: string | undefined): HeadNotice | null {
  const match = payload === undefined ? null : NOTICE.exec(payload);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { groupId: match[1], seq: Number(match[2]) };
}

/**
 * Queues a notice inside the open transaction. Postgres sends it only when the transaction
 * commits, and drops it when the transaction or the savepoint rolls back, so a listener never
 * hears of a seq that is not stored. The append path calls it for client pushes and for worker
 * posts alike, because the worker appends through the same function.
 */
export async function notifyGroupHead(
  tx: Transaction,
  groupId: string,
  seq: number,
): Promise<void> {
  await tx.execute(
    sql`select pg_notify(${HEAD_NOTIFY_CHANNEL}, ${headNoticePayload(groupId, seq)})`,
  );
}

/**
 * Queues a notice with the current head of the group, for a change of its credentials (a link
 * rotation, a PIN change, a purge). Open streams of the group check their credentials again when
 * they hear it, so a revoked stream closes at once. Call it while the group row still exists.
 */
export async function notifyGroupChanged(tx: Transaction, groupId: string): Promise<void> {
  const [row] = await tx
    .select({ headSeq: groups.headSeq })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (row !== undefined) await notifyGroupHead(tx, groupId, row.headSeq);
}
