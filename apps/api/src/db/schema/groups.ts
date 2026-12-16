import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea } from './bytea';

/**
 * Groups (data model section 2). One row for each group link.
 * `token_hash` is SHA-256 of the 128-bit group token; the raw token is never stored (D01).
 * `head_seq` is the last assigned event `seq`; the append transaction locks this row (I02).
 * `last_activity_at` moves only for member events and the "Keep group" call, never for a worker
 * post or a read (O3). `retention_warned_at` is when the worker first saw the group inside the
 * warning period; member activity clears it. `deleted_at` marks a group delete (D27, O3) that is
 * in progress: every route treats the group as gone from that commit on, and the purge removes
 * the row at the end (`apps/api/src/db/group-delete.ts`). `demo` marks the public demo group.
 */
export const groups = pgTable(
  'groups',
  {
    id: uuid('id').primaryKey(),
    tokenHash: bytea('token_hash').notNull(),
    name: text('name').notNull(),
    baseCurrency: char('base_currency', { length: 3 }).notNull(),
    timeZone: text('time_zone').notNull(),
    pinHash: text('pin_hash'),
    headSeq: bigint('head_seq', { mode: 'number' }).notNull().default(0),
    storageBytes: bigint('storage_bytes', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
    retentionWarnedAt: timestamp('retention_warned_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * True for a public demo group (D36). Set when the group is made and never changed. A demo
     * group does not count against `quota.maxInstanceGroups`, is skipped by the retention rule,
     * and refuses uploads, the server scan, PIN and link changes, and a member delete.
     */
    demo: boolean('demo').notNull().default(false),
  },
  (t) => [
    uniqueIndex('groups_token_hash_key').on(t.tokenHash),
    // The retention scan (O3) reads live groups by their last activity.
    index('groups_retention_idx')
      .on(t.lastActivityAt)
      .where(sql`${t.deletedAt} is null`),
    // Purges that a crash interrupted, for the worker to finish.
    index('groups_deleted_at_idx')
      .on(t.deletedAt)
      .where(sql`${t.deletedAt} is not null`),
    check('groups_token_hash_len', sql`octet_length(${t.tokenHash}) = 32`),
    check('groups_base_currency_format', sql`${t.baseCurrency} ~ '^[A-Z]{3}$'`),
    check('groups_time_zone_nonempty', sql`length(${t.timeZone}) between 1 and 64`),
    check('groups_head_seq_nonneg', sql`${t.headSeq} >= 0`),
    check('groups_storage_bytes_nonneg', sql`${t.storageBytes} >= 0`),
  ],
);

/** Row read from `groups`. */
export type GroupRow = typeof groups.$inferSelect;
/** Row written to `groups`. */
export type NewGroupRow = typeof groups.$inferInsert;
