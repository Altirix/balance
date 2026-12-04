import { date, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { groups } from './groups';

/**
 * Devices seen in a group (data model section 2). Dates only, no times or user agents (07 Privacy).
 * `last_member_id` gets its foreign key to `members` when that table arrives in M1.
 */
export const devices = pgTable(
  'devices',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    lastMemberId: uuid('last_member_id'),
    firstSeen: date('first_seen', { mode: 'string' }).notNull(),
    lastSeen: date('last_seen', { mode: 'string' }).notNull(),
  },
  (t) => [primaryKey({ name: 'devices_pkey', columns: [t.groupId, t.deviceId] })],
);

/** Row read from `devices`. */
export type DeviceRow = typeof devices.$inferSelect;
