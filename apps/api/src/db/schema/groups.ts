import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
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
  },
  (t) => [
    uniqueIndex('groups_token_hash_key').on(t.tokenHash),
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
