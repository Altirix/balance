import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea } from './bytea';
import { groupRef } from './groups';

/** The server's key pair for push services (VAPID, RFC 8292), one row, made at first use. */
export const pushKeys = pgTable(
  'push_keys',
  {
    id: smallint('id').primaryKey().default(1),
    /** Uncompressed P-256 point, base64url. */
    publicKey: text('public_key').notNull(),
    privateKey: text('private_key').notNull(),
  },
  (t) => [check('push_keys_single_row', sql`${t.id} = 1`)],
);

/**
 * A device that gets notifications for one member of a group (D61), keyed by the hash of its
 * endpoint, which only the device and its push service know. No device ID is kept.
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    groupId: groupRef(),
    endpointHash: bytea('endpoint_hash').notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    memberId: uuid('member_id').notNull(),
    kinds: text('kinds').array().notNull(),
    /** The worker told this device of events up to this seq. */
    seenSeq: bigint('seen_seq', { mode: 'number' }).notNull(),
    /** Who asked for a reminder that is not sent yet. */
    remindedBy: uuid('reminded_by'),
    /** The last reminder, for the limit of one a day. */
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    /** Orders the devices of a group for the cap. */
    id: bigint('id', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
  },
  (t) => [
    primaryKey({ name: 'push_subscriptions_pkey', columns: [t.groupId, t.endpointHash] }),
    index('push_subscriptions_group_id_id_idx').on(t.groupId, t.id),
    check('push_subscriptions_hash_len', sql`octet_length(${t.endpointHash}) = 32`),
  ],
);
