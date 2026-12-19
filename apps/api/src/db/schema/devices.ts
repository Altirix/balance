import { sql } from 'drizzle-orm';
import { check, date, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { groupRef } from './groups';

/** Devices seen in a group: dates only (06 Privacy); members exist only in the log. */
export const devices = pgTable(
  'devices',
  {
    groupId: groupRef(),
    deviceId: text('device_id').notNull(),
    lastMemberId: uuid('last_member_id'),
    firstSeen: date('first_seen', { mode: 'string' }).notNull(),
    lastSeen: date('last_seen', { mode: 'string' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'devices_pkey', columns: [t.groupId, t.deviceId] }),
    check('devices_device_id_len', sql`length(${t.deviceId}) between 1 and 64`),
  ],
);

export type DeviceRow = typeof devices.$inferSelect;
