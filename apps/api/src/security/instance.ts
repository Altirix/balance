import { eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import type { Transaction } from '../db/client';
import { attachmentObjects, groups } from '../db/schema/index';
import { INSTANCE_FULL_CODE } from '@balance/schema';
import { errorBody } from '../http/errors';
import type { GroupQuota } from './quota';

export type InstanceFullKind = 'groups' | 'storage_bytes' | 'attachment_bytes';

/** One text for every cap: a client learns only that the server is full. */
const INSTANCE_FULL_MESSAGE = 'This server is full and accepts no new data right now.';

export class InstanceFullError extends Error {
  readonly kind: InstanceFullKind;
  constructor(kind: InstanceFullKind) {
    super(INSTANCE_FULL_MESSAGE);
    this.name = 'InstanceFullError';
    this.kind = kind;
  }
}

/** Reads are never refused this way. */
export function instanceFullResponse(c: Context): Response {
  return c.json(errorBody(INSTANCE_FULL_CODE, INSTANCE_FULL_MESSAGE), 413);
}

/** Bounds the cost of the storage check. */
export const INSTANCE_USAGE_TTL_SECONDS = 30;

/** Serialises group creation so the group cap is exact; the same in every API process. */
const GROUP_CREATE_LOCK_KEY = 7_340_011;

interface InstanceUsage {
  groups: number;
  storageBytes: number;
  attachmentBytes: number;
}

/**
 * Instance caps (F5). The group count is exact (advisory lock; demo groups not counted). Stored
 * bytes are approximate: totals are read every `INSTANCE_USAGE_TTL_SECONDS` plus this process's
 * commits, a disk safety net, not a billing limit.
 */
export interface InstanceGuard {
  assertCanCreateGroup(tx: Transaction): Promise<void>;
  /** 0 bytes never throws, so a retried push still succeeds on a full instance. */
  assertCanStore(tx: Transaction, newBytes: number): Promise<void>;
  /** File bytes only (S2): a full file store refuses uploads, never a push. */
  assertCanStoreAttachment(tx: Transaction, newBytes: number): Promise<void>;
  recordCommitted(delta: { groups: number; bytes: number; attachmentBytes?: number }): void;
}

export interface InstanceGuardOptions {
  quota: Pick<
    GroupQuota,
    'maxInstanceGroups' | 'maxInstanceStorageBytes' | 'maxInstanceAttachmentBytes'
  >;
  now?: () => number;
}

/** One per app: the cached totals are per process. */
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
