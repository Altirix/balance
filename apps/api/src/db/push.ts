import { createHash, generateKeyPairSync } from 'node:crypto';
import { and, arrayContains, desc, eq, inArray, sql } from 'drizzle-orm';
import { ownEntry } from '@balance/core';
import type { PushKind, RemindResponse, SubscribePushRequest } from '@balance/schema';
import { refuse } from '../http/errors';
import type { GroupStateLoader } from '../sync/state-loader';
import type { Database, Transaction } from './client';
import { lockForWrite, type RequestCredentials } from './group-security';
import { notifyGroupChanged } from './head-notify';
import { readMemberLocks } from './member-access';
import { pushKeys, pushSubscriptions } from './schema/index';

/** Push notifications (D61): the devices of a group, and reminders to pay. The worker sends. */

/** Devices kept for each group. At least one a member, as a group has at most as many members. */
const MAX_DEVICES_PER_GROUP = 200;
/** A member is reminded at most once in this time, whoever asks. */
const REMIND_EVERY_MS = 24 * 3_600_000;

const REMINDERS: PushKind = 'reminders';

export interface PushKeys {
  publicKey: string;
  privateKey: string;
}

/** Makes the key pair at first use. The API and the worker may both be first: one row wins. */
export async function ensurePushKeys(db: Database): Promise<PushKeys> {
  const read = async () => (await db.select().from(pushKeys).limit(1))[0];
  const known = await read();
  if (known !== undefined) return known;
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { d = '', x = '', y = '' } = pair.privateKey.export({ format: 'jwk' });
  const point = [Buffer.of(4), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')];
  const publicKey = Buffer.concat(point).toString('base64url');
  const privateKey = d;
  await db.insert(pushKeys).values({ publicKey, privateKey }).onConflictDoNothing();
  return (await read()) ?? { publicKey, privateKey };
}

const hashEndpoint = (endpoint: string) =>
  new Uint8Array(createHash('sha256').update(endpoint, 'utf8').digest());

const ofDevice = (groupId: string, endpoint: string) =>
  and(
    eq(pushSubscriptions.groupId, groupId),
    eq(pushSubscriptions.endpointHash, hashEndpoint(endpoint)),
  );

/** Members with a device that takes reminders. */
export async function reachableMembers(db: Database, groupId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ memberId: pushSubscriptions.memberId })
    .from(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.groupId, groupId),
        arrayContains(pushSubscriptions.kinds, [REMINDERS]),
      ),
    );
  return rows.map((r) => r.memberId);
}

interface Asked {
  groupId: string;
  credentials: RequestCredentials;
}

/** A device starts at the head: it hears of what comes next, never of the history. */
export async function storeSubscription(
  db: Database,
  loader: GroupStateLoader,
  input: Asked & { device: SubscribePushRequest },
): Promise<void> {
  const { groupId, device } = input;
  await db.transaction(async (tx) => {
    const group = await lockForWrite(tx, groupId, input.credentials);
    const { state } = await loader.load(tx, groupId, group.headSeq);
    if (ownEntry(state.members, device.member_id) === undefined) refuse('no_member');
    const fields = {
      endpoint: device.endpoint,
      p256dh: device.p256dh,
      auth: device.auth,
      memberId: device.member_id,
      kinds: [...new Set(device.kinds)],
    };
    await tx
      .insert(pushSubscriptions)
      .values({
        ...fields,
        groupId,
        endpointHash: hashEndpoint(device.endpoint),
        seenSeq: group.headSeq,
      })
      .onConflictDoUpdate({
        target: [pushSubscriptions.groupId, pushSubscriptions.endpointHash],
        set: fields,
      });
    await dropOldest(tx, groupId);
  });
}

/**
 * Over the cap, each member keeps their newest device before anyone keeps a second one, so many
 * devices of one member never push out the others.
 */
async function dropOldest(tx: Transaction, groupId: string): Promise<void> {
  const { id, memberId } = pushSubscriptions;
  const over = tx
    .select({ id })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.groupId, groupId))
    .orderBy(sql`row_number() over (partition by ${memberId} order by ${id} desc)`, desc(id))
    .offset(MAX_DEVICES_PER_GROUP);
  await tx.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, over));
}

export async function removeSubscription(
  db: Database,
  groupId: string,
  endpoint: string,
): Promise<void> {
  await db.delete(pushSubscriptions).where(ofDevice(groupId, endpoint));
}

/** Marks the member's devices for the worker, which works out the amount when it sends. */
export async function askReminder(
  db: Database,
  input: Asked & { from: string; to: string; sessionHash: Uint8Array | null; now: Date },
): Promise<RemindResponse['result']> {
  const { groupId, from, to, now } = input;
  return db.transaction(async (tx) => {
    await lockForWrite(tx, groupId, input.credentials);
    // As for an event: only its account may speak as a locked member (D52).
    const locks = await readMemberLocks(tx, groupId, input.sessionHash);
    if (locks?.linked.has(from) === true && locks.acting !== from) refuse('account_required');
    const devices = await tx
      .select()
      .from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.groupId, groupId), eq(pushSubscriptions.memberId, to)));
    const since = now.getTime() - REMIND_EVERY_MS;
    if (devices.some((d) => (d.remindedAt?.getTime() ?? 0) > since)) return 'recent';
    const reached = devices.filter((d) => d.kinds.includes(REMINDERS)).map((d) => d.id);
    if (reached.length === 0) return 'off';
    await tx
      .update(pushSubscriptions)
      .set({ remindedBy: from, remindedAt: now })
      .where(inArray(pushSubscriptions.id, reached));
    // Wakes the worker.
    await notifyGroupChanged(tx, groupId);
    return 'sent';
  });
}
