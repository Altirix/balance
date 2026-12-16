import { eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import type { Transaction } from '../db/client';
import { attachmentObjects, groups } from '../db/schema/index';
import { INSTANCE_FULL_CODE } from '@balance/schema';
import { errorBody } from '../http/errors';
import type { GroupQuota } from './quota';

// Error code (413) of a create or push that a full instance refuses. Shared with the web client.
export { INSTANCE_FULL_CODE };

/** Which instance cap a refused request hit. */
export type InstanceFullKind = 'groups' | 'storage_bytes' | 'attachment_bytes';

/** One fixed text for both caps, so a client and an observer learn only that the server is full. */
export const INSTANCE_FULL_MESSAGE = 'This server is full and accepts no new data right now.';

/** Thrown inside the append transaction, so the transaction rolls back and nothing is stored. */
export class InstanceFullError extends Error {
  readonly kind: InstanceFullKind;
  constructor(kind: InstanceFullKind) {
    super(INSTANCE_FULL_MESSAGE);
    this.name = 'InstanceFullError';
    this.kind = kind;
  }
}

/** The 413 response for a request the full instance refuses. Reads are never refused this way. */
export function instanceFullResponse(c: Context): Response {
  return c.json(errorBody(INSTANCE_FULL_CODE, INSTANCE_FULL_MESSAGE), 413);
}

/** Seconds that a read of the instance totals stays valid. Bounds the cost of the storage check. */
export const INSTANCE_USAGE_TTL_SECONDS = 30;

/**
 * Key of the Postgres advisory lock that serialises group creation, so the group count cap is
 * exact. The value is arbitrary and only has to be the same in every API process.
 */
export const GROUP_CREATE_LOCK_KEY = 7_340_011;

/** Totals of the instance. `storageBytes` counts events, `attachmentBytes` counts files. */
export interface InstanceUsage {
  groups: number;
  storageBytes: number;
  attachmentBytes: number;
}

/**
 * Instance-wide caps (F5). Reads are never checked: a full instance keeps serving what it holds.
 *
 * Exactness, by design:
 * - Group count is EXACT. Creating a group takes a Postgres advisory lock for the whole
 *   transaction and counts the groups under it, so two creates cannot both take the last place.
 *   Demo groups (D36) are not counted, and the demo reset does not call this guard.
 *   Creation is rare and has its own instance-wide budget, so the lock costs nothing in practice.
 * - Stored bytes are APPROXIMATE, with one cap for event bytes and one for attachment file bytes.
 *   An exact cap needs one shared counter that every push locks,
 *   which would make all groups wait for each other. Instead the total is read from the groups
 *   table at most every `INSTANCE_USAGE_TTL_SECONDS` seconds and this process adds its own
 *   commits to it. The overshoot is what other API processes store inside one interval, plus what
 *   one process commits while a read is in flight. With one API process it is a few requests.
 *   The cap is a safety net against filling the disk, not a billing limit, so that is enough.
 */
export interface InstanceGuard {
  /**
   * Inside the create transaction, before the group row is inserted: takes the creation lock and
   * throws `InstanceFullError('groups')` when the group cap is reached.
   */
  assertCanCreateGroup(tx: Transaction): Promise<void>;
  /**
   * Inside the transaction, before rows are written: throws `InstanceFullError('storage_bytes')`
   * when `newBytes` would pass the storage cap. A call with 0 bytes never throws, so a retry of a
   * stored push still succeeds on a full instance.
   */
  assertCanStore(tx: Transaction, newBytes: number): Promise<void>;
  /**
   * Inside the upload reservation: throws `InstanceFullError('attachment_bytes')` when `newBytes`
   * of file would pass `quota.maxInstanceAttachmentBytes`. Event bytes are not part of this cap
   * (M3 security review, S2), so a full file store refuses uploads only, never a push.
   */
  assertCanStoreAttachment(tx: Transaction, newBytes: number): Promise<void>;
  /**
   * After a commit: adds the new groups, event bytes, and attachment file bytes to the cached
   * totals. `attachmentBytes` may be left out.
   */
  recordCommitted(delta: { groups: number; bytes: number; attachmentBytes?: number }): void;
}

/** Settings of `createInstanceGuard`. `now` is for tests and returns milliseconds. */
export interface InstanceGuardOptions {
  quota: Pick<
    GroupQuota,
    'maxInstanceGroups' | 'maxInstanceStorageBytes' | 'maxInstanceAttachmentBytes'
  >;
  now?: () => number;
}

/** Builds the guard. One for each app, so the cached totals are per process. */
export function createInstanceGuard(options: InstanceGuardOptions): InstanceGuard {
  const { quota } = options;
  const now = options.now ?? (() => Date.now());
  let cached: (InstanceUsage & { at: number }) | null = null;

  async function read(tx: Transaction): Promise<InstanceUsage> {
    const t = now();
    if (cached !== null && t - cached.at < INSTANCE_USAGE_TTL_SECONDS * 1000) return cached;
    const [row] = await tx
      .select({
        groups: sql<number>`count(*)::int`,
        bytes: sql<string>`coalesce(sum(${groups.storageBytes}), 0)::text`,
      })
      .from(groups);
    // Attachment files have a cap of their own (S2): their bytes are in their own table.
    const [files] = await tx
      .select({ bytes: sql<string>`coalesce(sum(${attachmentObjects.bytes}), 0)::text` })
      .from(attachmentObjects);
    cached = {
      groups: row?.groups ?? 0,
      storageBytes: Number(row?.bytes ?? 0),
      attachmentBytes: Number(files?.bytes ?? 0),
      at: t,
    };
    return cached;
  }

  return {
    async assertCanCreateGroup(tx) {
      await tx.execute(sql`select pg_advisory_xact_lock(${GROUP_CREATE_LOCK_KEY})`);
      // The public demo group (D36) is not counted: it never takes the place of a real group.
      const [row] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(groups)
        .where(eq(groups.demo, false));
      if ((row?.n ?? 0) >= quota.maxInstanceGroups) throw new InstanceFullError('groups');
    },
    async assertCanStore(tx, newBytes) {
      if (newBytes <= 0) return;
      const usage = await read(tx);
      if (usage.storageBytes + newBytes > quota.maxInstanceStorageBytes) {
        throw new InstanceFullError('storage_bytes');
      }
    },
    async assertCanStoreAttachment(tx, newBytes) {
      if (newBytes <= 0) return;
      const usage = await read(tx);
      if (usage.attachmentBytes + newBytes > quota.maxInstanceAttachmentBytes) {
        throw new InstanceFullError('attachment_bytes');
      }
    },
    recordCommitted(delta) {
      if (cached === null) return;
      cached = {
        ...cached,
        groups: cached.groups + delta.groups,
        storageBytes: cached.storageBytes + delta.bytes,
        attachmentBytes: cached.attachmentBytes + (delta.attachmentBytes ?? 0),
      };
    },
  };
}
