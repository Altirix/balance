import { sql } from 'drizzle-orm';
import { bigint, check, date, index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { bytea } from './bytea';
import { groups } from './groups';

/**
 * PIN grants (D03, M2-14). One row for each grant a device made after it entered the group PIN.
 * `grant_hash` is SHA-256 of the 128-bit grant; the grant itself is never stored. Rows are keyed
 * by (group, grant hash) (review R4, R7): an unlock adds its own grant and can never replace the
 * grant of another device. `id` only orders the rows, so the oldest grant is dropped first at the
 * cap (R5). A PIN change, a PIN removal, and a link rotation delete every row of the group.
 * Dates only, no times (07 Privacy). The device ID is a claim by the device, kept as information
 * only, like in the event log (F7).
 */
export const pinGrants = pgTable(
  'pin_grants',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    grantHash: bytea('grant_hash').notNull(),
    deviceId: text('device_id').notNull(),
    createdOn: date('created_on', { mode: 'string' }).notNull(),
    id: bigint('id', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
  },
  (t) => [
    primaryKey({ name: 'pin_grants_pkey', columns: [t.groupId, t.grantHash] }),
    index('pin_grants_group_id_id_idx').on(t.groupId, t.id),
    check('pin_grants_grant_hash_len', sql`octet_length(${t.grantHash}) = 32`),
    check('pin_grants_device_id_len', sql`length(${t.deviceId}) between 1 and 64`),
  ],
);

/** Row read from `pin_grants`. */
export type PinGrantRow = typeof pinGrants.$inferSelect;
