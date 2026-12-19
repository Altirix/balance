import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea } from './bytea';
import { groupRef } from './groups';

/**
 * One row for each attachment file (D19): the quota ledger, written before the object, whose key
 * is always `<group_id>/<attachment_id>`. A PDF has no picture size. `removed_at` is set while the
 * attachment is removed (S6); a removed file is never served and goes after its retention.
 */
export const attachmentObjects = pgTable(
  'attachment_objects',
  {
    groupId: groupRef(),
    attachmentId: uuid('attachment_id').notNull(),
    bytes: integer('bytes').notNull(),
    sha256: bytea('sha256').notNull(),
    mime: text('mime').notNull(),
    width: integer('width'),
    height: integer('height'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: 'attachment_objects_pkey', columns: [t.groupId, t.attachmentId] }),
    index('attachment_objects_created_at_idx').on(t.createdAt),
    index('attachment_objects_removed_at_idx')
      .on(t.removedAt)
      .where(sql`${t.removedAt} is not null`),
    check('attachment_objects_bytes_range', sql`${t.bytes} between 1 and 5242880`),
    check(
      'attachment_objects_photo_bytes',
      sql`${t.mime} = 'application/pdf' or ${t.bytes} <= 2097152`,
    ),
    check('attachment_objects_sha256_len', sql`octet_length(${t.sha256}) = 32`),
    check(
      'attachment_objects_mime_known',
      sql`${t.mime} in ('image/webp', 'image/jpeg', 'application/pdf')`,
    ),
    check(
      'attachment_objects_size_by_type',
      sql`(${t.mime} = 'application/pdf') = (${t.width} is null and ${t.height} is null)`,
    ),
    check('attachment_objects_width_range', sql`${t.width} between 1 and 12000`),
    check('attachment_objects_height_range', sql`${t.height} between 1 and 12000`),
    check(
      'attachment_objects_picture_size',
      sql`least(${t.width}, ${t.height}) <= 1600 and ${t.width} * ${t.height} <= 10240000`,
    ),
  ],
);

export type AttachmentObjectRow = typeof attachmentObjects.$inferSelect;
