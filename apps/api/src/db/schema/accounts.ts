import type { SecurityLogKind } from '../member-access';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea } from './bytea';
import { groupRef } from './groups';

/** `account_id`, deleted with its account. */
const accountRef = () =>
  uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' });

/** Accounts (D52): no email, name or password; only passkeys and the hash of a recovery code. */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey(),
    recoveryHash: bytea('recovery_hash'),
    createdOn: date('created_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    uniqueIndex('accounts_recovery_hash_key').on(t.recoveryHash),
    check('accounts_recovery_hash_len', sql`octet_length(${t.recoveryHash}) = 32`),
  ],
);

/** Passkeys (D52): what WebAuthn needs; `label` is for the owner. */
export const accountPasskeys = pgTable(
  'account_passkeys',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: accountRef(),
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
 * Signed-in devices (D52): SHA-256 of the session; SSO sessions expire, link-only ones open the
 * account screen only (D57).
 */
export const accountSessions = pgTable(
  'account_sessions',
  {
    sessionHash: bytea('session_hash').primaryKey(),
    accountId: accountRef(),
    createdOn: date('created_on', { mode: 'string' }).notNull(),
    id: bigint('id', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
    expiresOn: date('expires_on', { mode: 'string' }),
    linkOnly: boolean('link_only').notNull().default(false),
  },
  (t) => [
    index('account_sessions_account_id_id_idx').on(t.accountId, t.id),
    check('account_sessions_session_hash_len', sql`octet_length(${t.sessionHash}) = 32`),
  ],
);

/** One-use secrets (D52): passkey challenges in clear (public), pairing codes as SHA-256. */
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

/** The SSO identity of an account (D57): SHA-256 of issuer and `sub`, no name or email. */
export const accountSsoLinks = pgTable(
  'account_sso_links',
  {
    accountId: uuid('account_id')
      .primaryKey()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    identityHash: bytea('identity_hash').notNull(),
    linkedOn: date('linked_on', { mode: 'string' }).notNull(),
    lastUsedOn: date('last_used_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    uniqueIndex('account_sso_links_identity_hash_key').on(t.identityHash),
    check('account_sso_links_identity_hash_len', sql`octet_length(${t.identityHash}) = 32`),
  ],
);

/** SSO sign-ins in flight (D57); `state` and the browser cookie as SHA-256. */
export const accountSsoFlows = pgTable(
  'account_sso_flows',
  {
    stateHash: bytea('state_hash').primaryKey(),
    browserHash: bytea('browser_hash').notNull(),
    nonce: text('nonce').notNull(),
    codeVerifier: text('code_verifier').notNull(),
    sessionHash: bytea('session_hash'),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    existingOnly: boolean('existing_only').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('account_sso_flows_expires_at_idx').on(t.expiresAt),
    check('account_sso_flows_state_hash_len', sql`octet_length(${t.stateHash}) = 32`),
    check('account_sso_flows_browser_hash_len', sql`octet_length(${t.browserHash}) = 32`),
    check('account_sso_flows_session_hash_len', sql`octet_length(${t.sessionHash}) = 32`),
    check('account_sso_flows_nonce_len', sql`length(${t.nonce}) between 1 and 128`),
    check('account_sso_flows_verifier_len', sql`length(${t.codeVerifier}) between 43 and 128`),
    check(
      'account_sso_flows_one_purpose',
      sql`(${t.sessionHash} is null) <> (${t.accountId} is null)`,
    ),
  ],
);

/** Device codes (D52): code and secret as SHA-256; `account_id` is set by the approval. */
export const accountDeviceCodes = pgTable(
  'account_device_codes',
  {
    codeHash: bytea('code_hash').primaryKey(),
    secretHash: bytea('secret_hash').notNull(),
    label: text('label').notNull(),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('account_device_codes_expires_at_idx').on(t.expiresAt),
    check('account_device_codes_code_hash_len', sql`octet_length(${t.codeHash}) = 32`),
    check('account_device_codes_secret_hash_len', sql`octet_length(${t.secretHash}) = 32`),
    check('account_device_codes_label_len', sql`length(${t.label}) between 1 and 40`),
  ],
);

/**
 * Members linked to an account (D52): one account per member, one member per account in a group.
 */
export const memberLinks = pgTable(
  'member_links',
  {
    groupId: groupRef(),
    memberId: uuid('member_id').notNull(),
    accountId: accountRef(),
    linkedOn: date('linked_on', { mode: 'string' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'member_links_pkey', columns: [t.groupId, t.memberId] }),
    uniqueIndex('member_links_group_account_key').on(t.groupId, t.accountId),
    index('member_links_account_id_idx').on(t.accountId),
  ],
);

/** Resets of linked members (D52); `due_at` is null until the votes are in. */
export const memberResets = pgTable(
  'member_resets',
  {
    groupId: groupRef(),
    memberId: uuid('member_id').notNull(),
    kind: text('kind').notNull(),
    needed: integer('needed').notNull(),
    startedOn: date('started_on', { mode: 'string' }).notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: 'member_resets_pkey', columns: [t.groupId, t.memberId] }),
    index('member_resets_due_at_idx')
      .on(t.dueAt)
      .where(sql`${t.dueAt} is not null`),
    check('member_resets_kind', sql`${t.kind} in ('vote', 'timed')`),
    check('member_resets_needed', sql`${t.needed} between 0 and 200`),
  ],
);

/** Votes for a member reset (D52). */
export const memberResetVotes = pgTable(
  'member_reset_votes',
  {
    groupId: uuid('group_id').notNull(),
    memberId: uuid('member_id').notNull(),
    voterMemberId: uuid('voter_member_id').notNull(),
  },
  (t) => [
    primaryKey({
      name: 'member_reset_votes_pkey',
      columns: [t.groupId, t.memberId, t.voterMemberId],
    }),
    foreignKey({
      name: 'member_reset_votes_reset_fk',
      columns: [t.groupId, t.memberId],
      foreignColumns: [memberResets.groupId, memberResets.memberId],
    }).onDelete('cascade'),
  ],
);

/** Admins of a group (D52): linked members who hand out claim links. */
export const groupAdmins = pgTable(
  'group_admins',
  {
    groupId: groupRef(),
    memberId: uuid('member_id').notNull(),
    since: date('since', { mode: 'string' }).notNull(),
  },
  (t) => [primaryKey({ name: 'group_admins_pkey', columns: [t.groupId, t.memberId] })],
);

/** Claim links (D52): one open code per free member, as SHA-256. */
export const memberClaims = pgTable(
  'member_claims',
  {
    groupId: groupRef(),
    memberId: uuid('member_id').notNull(),
    codeHash: bytea('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'member_claims_pkey', columns: [t.groupId, t.memberId] }),
    check('member_claims_code_hash_len', sql`octet_length(${t.codeHash}) = 32`),
  ],
);

/** Link, claim, admin and reset history of a group (D52), dates only, for every link holder. */
export const groupSecurityLog = pgTable(
  'group_security_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    groupId: groupRef(),
    on: date('on', { mode: 'string' }).notNull(),
    kind: text('kind').$type<SecurityLogKind>().notNull(),
    memberId: uuid('member_id').notNull(),
    actorMemberId: uuid('actor_member_id'),
  },
  (t) => [
    index('group_security_log_group_id_id_idx').on(t.groupId, t.id),
    check(
      'group_security_log_kind',
      sql`${t.kind} in ('linked', 'unlinked', 'claim_link', 'admin_added', 'admin_left', 'reset_started', 'reset_voted', 'reset_cancelled', 'reset_done')`,
    ),
  ],
);
