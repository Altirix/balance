import { sql } from 'drizzle-orm';
import { check, date, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { bytea } from './bytea';
import { groups } from './groups';

/**
 * PIN grants (D03, M2-14). One row for each device that entered the group PIN. `grant_hash` is
 * SHA-256 of the 128-bit grant the device made; the grant itself is never stored. A PIN change,
 * a PIN removal, and a link rotation delete every row of the group. Dates only, no times
 * (07 Privacy). The device ID is a claim by the device, like in the event log (F7).
 */
export const pinGrants = pgTable(
  'pin_grants',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    grantHash: bytea('grant_hash').notNull(),
    createdOn: date('created_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'pin_grants_pkey', columns: [t.groupId, t.deviceId] }),
    uniqueIndex('pin_grants_grant_hash_key').on(t.grantHash),
    check('pin_grants_grant_hash_len', sql`octet_length(${t.grantHash}) = 32`),
    check('pin_grants_device_id_len', sql`length(${t.deviceId}) between 1 and 64`),
  ],
);

/** Row read from `pin_grants`. */
export type PinGrantRow = typeof pinGrants.$inferSelect;
