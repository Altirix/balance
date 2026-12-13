import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea } from './bytea';
import { groups } from './groups';

/**
 * Accounts (D51). An account holds no email, no name, and no password: only passkeys and the
 * SHA-256 of one recovery code. Dates only, no times (06 Privacy).
 */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey(),
    recoveryHash: bytea('recovery_hash').notNull(),
    createdOn: date('created_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    uniqueIndex('accounts_recovery_hash_key').on(t.recoveryHash),
    check('accounts_recovery_hash_len', sql`octet_length(${t.recoveryHash}) = 32`),
  ],
);

/**
 * Passkeys of an account (D51): the public key and the signature counter that WebAuthn needs.
 * `credential_id` is the ID the authenticator chose; it is unique on the server. `label` is a
 * name the device gave ("Phone"), shown to the owner only.
 */
export const accountPasskeys = pgTable(
  'account_passkeys',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    credentialId: text('credential_id').notNull(),
    publicKey: bytea('public_key').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: text('transports').notNull().default(''),
    label: text('label').notNull(),
    createdOn: date('created_on', { mode: 'string' }).notNull(),
    lastUsedOn: date('last_used_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    uniqueIndex('account_passkeys_credential_id_key').on(t.credentialId),
    index('account_passkeys_account_id_idx').on(t.accountId),
    check('account_passkeys_credential_id_len', sql`length(${t.credentialId}) between 1 and 1366`),
    check('account_passkeys_public_key_len', sql`octet_length(${t.publicKey}) between 1 and 2048`),
    check('account_passkeys_counter_nonneg', sql`${t.counter} >= 0`),
    check('account_passkeys_label_len', sql`length(${t.label}) between 1 and 40`),
  ],
);

/**
 * Sessions of an account (D51): one row for each signed-in device. `session_hash` is SHA-256 of
 * the 128-bit session; the session itself is never stored. `id` orders the rows, so the oldest
 * session is dropped first at the cap.
 */
export const accountSessions = pgTable(
  'account_sessions',
  {
    sessionHash: bytea('session_hash').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    createdOn: date('created_on', { mode: 'string' }).notNull(),
    id: bigint('id', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
  },
  (t) => [
    index('account_sessions_account_id_id_idx').on(t.accountId, t.id),
    check('account_sessions_session_hash_len', sql`octet_length(${t.sessionHash}) = 32`),
  ],
);

/**
 * One-use secrets with an expiry (D51): passkey challenges (`register`, `sign_in`, `add_passkey`)
 * and pairing codes (`pair`). A challenge is stored in clear: it is public and only binds an
 * answer to this server. A pairing code is stored as its SHA-256. `account_id` is set for
 * `add_passkey` and `pair`. A row is deleted when it is used; expired rows go on the next insert.
 */
export const accountChallenges = pgTable(
  'account_challenges',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    secret: text('secret').notNull(),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('account_challenges_expires_at_idx').on(t.expiresAt),
    uniqueIndex('account_challenges_pair_secret_key')
      .on(t.secret)
      .where(sql`${t.kind} = 'pair'`),
    check(
      'account_challenges_kind',
      sql`${t.kind} in ('register', 'sign_in', 'add_passkey', 'pair')`,
    ),
    check('account_challenges_secret_len', sql`length(${t.secret}) between 1 and 128`),
  ],
);

/**
 * Members linked to an account (D51). At most one account for each member, and at most one member
 * for each account in a group. A linked member is locked: only a session of its account may
 * change it or write as it. The row goes with the group, or when the owner unlinks.
 */
export const memberLinks = pgTable(
  'member_links',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    linkedOn: date('linked_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'member_links_pkey', columns: [t.groupId, t.memberId] }),
    uniqueIndex('member_links_group_account_key').on(t.groupId, t.accountId),
    index('member_links_account_id_idx').on(t.accountId),
  ],
);

/** Row read from `member_links`. */
export type MemberLinkRow = typeof memberLinks.$inferSelect;
