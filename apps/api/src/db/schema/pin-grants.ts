import { sql } from 'drizzle-orm';
import { bigint, check, date, index, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { bytea } from './bytea';
import { groupRef } from './groups';

/**
 * PIN grants (D03): SHA-256 of the grant, keyed by (group, hash) so an unlock never replaces
 * another device's grant (R4, R7); `id` orders them for the cap (R5). Dates only.
 */
export const pinGrants = pgTable(
  'pin_grants',
  {
    groupId: groupRef(),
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

export type PinGrantRow = typeof pinGrants.$inferSelect;
