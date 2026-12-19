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
import { groups } from './groups';

/**
 * Accounts (D52). An account holds no email, no name, and no password: only passkeys and the
 * SHA-256 of one recovery code. Dates only, no times (06 Privacy). An account that signs in only
 * through SSO (D57) has no recovery code: the provider is its way back in.
 */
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

/**
 * Passkeys of an account (D52): the public key and the signature counter that WebAuthn needs.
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
 * Sessions of an account (D52): one row for each signed-in device. `session_hash` is SHA-256 of
 * the 128-bit session; the session itself is never stored. `id` orders the rows, so the oldest
 * session is dropped first at the cap. A session made through SSO (D57) ends after `expires_on`.
 * A `link_only` session (an account with no SSO link on a server with `SSO_ONLY=true`) opens the
 * account screen only: it cannot act as a linked member until the account links SSO.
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
    expiresOn: date('expires_on', { mode: 'string' }),
    linkOnly: boolean('link_only').notNull().default(false),
  },
  (t) => [
    index('account_sessions_account_id_id_idx').on(t.accountId, t.id),
    check('account_sessions_session_hash_len', sql`octet_length(${t.sessionHash}) = 32`),
  ],
);

/**
 * One-use secrets with an expiry (D52): passkey challenges (`register`, `sign_in`, `add_passkey`)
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
 * The SSO identity of an account (D57): at most one for each account, and each identity on one
 * account. `identity_hash` is SHA-256 of the issuer and the `sub` claim; no name or email is kept.
 */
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

/**
 * SSO sign-ins in flight (D57): one row from the start to the callback, deleted when used. The
 * `state` and the browser cookie are stored as SHA-256; the nonce and the PKCE verifier only bind
 * the answer of the provider to this row. A sign-in carries the session hash the device made; a
 * link carries the account it links.
 */
export const accountSsoFlows = pgTable(
  'account_sso_flows',
  {
    stateHash: bytea('state_hash').primaryKey(),
    browserHash: bytea('browser_hash').notNull(),
    nonce: text('nonce').notNull(),
    codeVerifier: text('code_verifier').notNull(),
    sessionHash: bytea('session_hash'),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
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

/**
 * Device codes (D52): a new device shows one and waits; a signed-in device approves it. Both the
 * code and the secret the new device keeps are stored as SHA-256. `label` names the new device on
 * the approving screen. `account_id` is set by the approval. A row is deleted when it is
 * collected; expired rows go on the next insert.
 */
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
 * Members linked to an account (D52). At most one account for each member, and at most one member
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

/**
 * Resets of linked members (D52): the way back for a member whose owner lost every passkey and the
 * recovery code, and the repair of a link that the wrong person made. Any link holder starts one.
 * With at least two other linked members it needs the votes of a majority of them (`needed`),
 * then waits 48 hours; with fewer it waits 7 days. `due_at` is null until then. The owner can
 * cancel it. When it is due, the worker unlinks the member and clears its payment details.
 */
export const memberResets = pgTable(
  'member_resets',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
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

/** Votes for a member reset (D52): one for each other linked member that agreed. */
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

/**
 * Admins of a group (D52): linked members who hand out claim links. The first member linked in a
 * group becomes its admin; an admin can add another linked member. An admin cannot change or
 * claim a linked member. When a member stops being linked, its admin role ends with it; a group
 * with links and no admin gets its longest linked member as admin.
 */
export const groupAdmins = pgTable(
  'group_admins',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id').notNull(),
    since: date('since', { mode: 'string' }).notNull(),
  },
  (t) => [primaryKey({ name: 'group_admins_pkey', columns: [t.groupId, t.memberId] })],
);

/**
 * Claim links (D52): one open claim code for each member that no account holds yet. An admin makes
 * it; the person it was sent to links the member with it, once, before `expires_at`. The code is
 * stored as its SHA-256.
 */
export const memberClaims = pgTable(
  'member_claims',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id').notNull(),
    codeHash: bytea('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'member_claims_pkey', columns: [t.groupId, t.memberId] }),
    check('member_claims_code_hash_len', sql`octet_length(${t.codeHash}) = 32`),
  ],
);

/**
 * What happened to links, claim links, admins, and resets of a group (D52), for every link holder
 * to see. Dates only. `actor_member_id` is the member the request acted as, or null (no account,
 * or the worker).
 */
export const groupSecurityLog = pgTable(
  'group_security_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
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

export type MemberLinkRow = typeof memberLinks.$inferSelect;
