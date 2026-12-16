import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea } from './bytea';
import { groups } from './groups';

/**
 * The immutable event log (data model sections 2 and 3, D04 to D07).
 * A trigger rejects UPDATE, DELETE, and TRUNCATE (migration `0001_events_immutable`).
 * `payload_hash` is SHA-256 of the canonical client event; it detects ID reuse (I03).
 */
export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    type: text('type').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    baseVersion: integer('base_version').notNull(),
    entityVersion: integer('entity_version').notNull(),
    authorKind: text('author_kind').notNull(),
    authorMemberId: uuid('author_member_id'),
    deviceId: text('device_id').notNull(),
    batchId: uuid('batch_id'),
    clientTs: timestamp('client_ts', { withTimezone: true }).notNull(),
    serverTs: timestamp('server_ts', { withTimezone: true }).notNull().defaultNow(),
    conflict: boolean('conflict').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    payloadHash: bytea('payload_hash').notNull(),
  },
  (t) => [
    uniqueIndex('events_group_id_seq_key').on(t.groupId, t.seq),
    index('events_group_entity_seq_idx').on(t.groupId, t.entityType, t.entityId, t.seq),
    index('events_group_batch_idx').on(t.groupId, t.batchId),
    check('events_seq_positive', sql`${t.seq} >= 1`),
    check('events_base_version_nonneg', sql`${t.baseVersion} >= 0`),
    check('events_entity_version_positive', sql`${t.entityVersion} >= 1`),
    check('events_schema_version_positive', sql`${t.schemaVersion} >= 1`),
    check(
      'events_entity_type_known',
      sql`${t.entityType} in ('group', 'member', 'expense', 'settlement', 'preset', 'recurring', 'category', 'attachment', 'batch', 'budget')`,
    ),
    check(
      'events_author',
      sql`(${t.authorKind} = 'member' and ${t.authorMemberId} is not null) or (${t.authorKind} = 'system' and ${t.authorMemberId} is null and ${t.deviceId} = 'system')`,
    ),
    check('events_device_id_len', sql`length(${t.deviceId}) between 1 and 64`),
    check('events_payload_hash_len', sql`octet_length(${t.payloadHash}) = 32`),
  ],
);

/** Row read from `events`. */
export type EventRow = typeof events.$inferSelect;
/** Row written to `events`. */
export type NewEventRow = typeof events.$inferInsert;
