import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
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
 * Groups: one row for each group link, with SHA-256 of the token (D01). The append locks this row
 * (I02). `last_activity_at` moves only for member events and "Keep group" (O3); `deleted_at` marks
 * a delete in progress (D27): every route treats the group as gone from that commit on.
 */
export const groups = pgTable(
  'groups',
  {
    id: uuid('id').primaryKey(),
    tokenHash: bytea('token_hash').notNull(),
    name: text('name').notNull(),
    baseCurrency: text('base_currency').notNull(),
    timeZone: text('time_zone').notNull(),
    pinHash: text('pin_hash'),
    headSeq: bigint('head_seq', { mode: 'number' }).notNull().default(0),
    storageBytes: bigint('storage_bytes', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
    retentionWarnedAt: timestamp('retention_warned_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** The public demo group (D36), set once; it refuses uploads, scans, PIN and link changes. */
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

export type GroupRow = typeof groups.$inferSelect;
export type NewGroupRow = typeof groups.$inferInsert;

/** `group_id`, deleted with its group. */
export const groupRef = () =>
  uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' });
