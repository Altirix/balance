import { and, asc, count, eq, inArray, lt } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import {
  accountChallenges,
  accountPasskeys,
  accountSessions,
  accounts,
  memberLinks,
} from './schema/index';
import { sqlState } from './storable';
import { tokenHashesEqual } from '../auth/token';

/**
 * Store functions of accounts (D51). No function here takes or returns a raw session, pairing
 * code, or recovery code: only their SHA-256 hashes. A passkey keeps its public key and counter.
 */

/** Most sessions (signed-in devices) of one account. The oldest goes first at the cap. */
export const MAX_SESSIONS_PER_ACCOUNT = 20;

/** Most passkeys of one account. */
export const MAX_PASSKEYS_PER_ACCOUNT = 20;

/** Kinds of one-use secrets in `account_challenges`. */
export type ChallengeKind = 'register' | 'sign_in' | 'add_passkey' | 'pair';

/** A recovery code hash that is stored already: the device makes another code. */
export class RecoveryInUseError extends Error {
  constructor() {
    super('Recovery code hash in use');
    this.name = 'RecoveryInUseError';
  }
}

/** The passkey of the answer is registered already. */
export class PasskeyInUseError extends Error {
  constructor() {
    super('Passkey in use');
    this.name = 'PasskeyInUseError';
  }
}

/** The account has `MAX_PASSKEYS_PER_ACCOUNT` passkeys, or the passkey to remove is its last. */
export class PasskeyLimitError extends Error {
  constructor(readonly reason: 'full' | 'last') {
    super(`Passkey limit: ${reason}`);
    this.name = 'PasskeyLimitError';
  }
}

/** SQLSTATE of a unique violation. */
const UNIQUE_VIOLATION = '23505';

function isUniqueViolation(err: unknown): boolean {
  return sqlState(err) === UNIQUE_VIOLATION;
}

/** A challenge or pairing code to store. */
export interface NewChallenge {
  id: string;
  kind: ChallengeKind;
  /** The challenge in clear, or the SHA-256 hex of a pairing code. */
  secret: string;
  accountId: string | null;
  expiresAt: Date;
}

/** Stores a one-use secret and drops the expired ones. */
export async function putChallenge(
  db: Database,
  challenge: NewChallenge,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(accountChallenges).where(lt(accountChallenges.expiresAt, now));
    await tx.insert(accountChallenges).values(challenge);
  });
}

/**
 * Takes a challenge for one use: deletes it and returns its secret and account, when it is of this
 * kind and has not expired. Null otherwise. A second take of the same ID finds nothing.
 */
export async function takeChallenge(
  db: Database | Transaction,
  id: string,
  kind: Exclude<ChallengeKind, 'pair'>,
  now: Date,
): Promise<{ secret: string; accountId: string | null } | null> {
  const [row] = await db
    .delete(accountChallenges)
    .where(and(eq(accountChallenges.id, id), eq(accountChallenges.kind, kind)))
    .returning({
      secret: accountChallenges.secret,
      accountId: accountChallenges.accountId,
      expiresAt: accountChallenges.expiresAt,
    });
  if (row === undefined || row.expiresAt.getTime() <= now.getTime()) return null;
  return { secret: row.secret, accountId: row.accountId };
}

/** A passkey to store, from a checked registration. */
export interface NewPasskey {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: readonly string[];
  label: string;
}

async function insertPasskey(
  tx: Transaction,
  accountId: string,
  passkey: NewPasskey,
  date: string,
): Promise<void> {
  try {
    await tx.insert(accountPasskeys).values({
      accountId,
      credentialId: passkey.credentialId,
      publicKey: passkey.publicKey,
      counter: passkey.counter,
      transports: passkey.transports.join(','),
      label: passkey.label,
      createdOn: date,
      lastUsedOn: date,
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new PasskeyInUseError();
    throw err;
  }
}

/**
 * Stores a session for an account. Sessions are keyed by their hash, so a request only adds its
 * own. At the cap the oldest sessions of the account go.
 */
async function putSession(
  tx: Transaction,
  accountId: string,
  sessionHash: Uint8Array,
  date: string,
): Promise<void> {
  const [held] = await tx
    .select({ n: count() })
    .from(accountSessions)
    .where(eq(accountSessions.accountId, accountId));
  const over = (held?.n ?? 0) - MAX_SESSIONS_PER_ACCOUNT + 1;
  if (over > 0) {
    const oldest = tx
      .select({ id: accountSessions.id })
      .from(accountSessions)
      .where(eq(accountSessions.accountId, accountId))
      .orderBy(asc(accountSessions.id))
      .limit(over);
    await tx.delete(accountSessions).where(inArray(accountSessions.id, oldest));
  }
  await tx
    .insert(accountSessions)
    .values({ sessionHash, accountId, createdOn: date })
    .onConflictDoNothing();
}

/** Input of `createAccount`. */
export interface CreateAccountInput {
  accountId: string;
  recoveryHash: Uint8Array;
  passkey: NewPasskey;
  sessionHash: Uint8Array;
  date: string;
}

/** Creates an account with its first passkey and the session of the device. */
export async function createAccount(db: Database, input: CreateAccountInput): Promise<void> {
  await db.transaction(async (tx) => {
    try {
      await tx
        .insert(accounts)
        .values({ id: input.accountId, recoveryHash: input.recoveryHash, createdOn: input.date });
    } catch (err) {
      if (isUniqueViolation(err)) throw new RecoveryInUseError();
      throw err;
    }
    await insertPasskey(tx, input.accountId, input.passkey, input.date);
    await putSession(tx, input.accountId, input.sessionHash, input.date);
  });
}

/** A stored passkey, as the sign-in check needs it. */
export interface StoredPasskey {
  id: number;
  accountId: string;
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
}

/** Finds a passkey by the credential ID that the authenticator sent. */
export async function findPasskey(
  db: Database,
  credentialId: string,
): Promise<StoredPasskey | null> {
  const [row] = await db
    .select()
    .from(accountPasskeys)
    .where(eq(accountPasskeys.credentialId, credentialId))
    .limit(1);
  if (row === undefined) return null;
  return {
    id: row.id,
    accountId: row.accountId,
    credentialId: row.credentialId,
    publicKey: row.publicKey,
    counter: row.counter,
    transports: row.transports === '' ? [] : row.transports.split(','),
  };
}

/** Records a checked sign-in: the new counter of the passkey, and the session of the device. */
export async function storeSignIn(
  db: Database,
  input: {
    passkeyId: number;
    accountId: string;
    counter: number;
    sessionHash: Uint8Array;
    date: string;
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(accountPasskeys)
      .set({ counter: input.counter, lastUsedOn: input.date })
      .where(eq(accountPasskeys.id, input.passkeyId));
    await putSession(tx, input.accountId, input.sessionHash, input.date);
  });
}

/** The account of a session hash, or null. The hashes are compared in constant time. */
export async function findSession(
  db: Pick<Database, 'select'>,
  sessionHash: Uint8Array,
): Promise<string | null> {
  const [row] = await db
    .select({ hash: accountSessions.sessionHash, accountId: accountSessions.accountId })
    .from(accountSessions)
    .where(eq(accountSessions.sessionHash, sessionHash))
    .limit(1);
  return row !== undefined && tokenHashesEqual(row.hash, sessionHash) ? row.accountId : null;
}

/** What the owner sees of an account. */
export interface AccountInfo {
  accountId: string;
  createdOn: string;
  passkeys: { id: number; label: string; createdOn: string; lastUsedOn: string }[];
  sessions: number;
}

/** Reads the account of a session for its owner. Null when it is gone. */
export async function readAccount(db: Database, accountId: string): Promise<AccountInfo | null> {
  const [account] = await db
    .select({ createdOn: accounts.createdOn })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  if (account === undefined) return null;
  const passkeys = await db
    .select({
      id: accountPasskeys.id,
      label: accountPasskeys.label,
      createdOn: accountPasskeys.createdOn,
      lastUsedOn: accountPasskeys.lastUsedOn,
    })
    .from(accountPasskeys)
    .where(eq(accountPasskeys.accountId, accountId))
    .orderBy(asc(accountPasskeys.id));
  const [sessions] = await db
    .select({ n: count() })
    .from(accountSessions)
    .where(eq(accountSessions.accountId, accountId));
  return { accountId, createdOn: account.createdOn, passkeys, sessions: sessions?.n ?? 0 };
}

/** The credential IDs of an account, so a device does not register one passkey twice. */
export async function credentialIdsOf(db: Database, accountId: string): Promise<string[]> {
  const rows = await db
    .select({ id: accountPasskeys.credentialId })
    .from(accountPasskeys)
    .where(eq(accountPasskeys.accountId, accountId));
  return rows.map((r) => r.id);
}

/** Adds a passkey to an account, under `MAX_PASSKEYS_PER_ACCOUNT`. */
export async function addPasskey(
  db: Database,
  accountId: string,
  passkey: NewPasskey,
  date: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockAccount(tx, accountId);
    const [held] = await tx
      .select({ n: count() })
      .from(accountPasskeys)
      .where(eq(accountPasskeys.accountId, accountId));
    if ((held?.n ?? 0) >= MAX_PASSKEYS_PER_ACCOUNT) throw new PasskeyLimitError('full');
    await insertPasskey(tx, accountId, passkey, date);
  });
}

/** Removes one passkey of an account. Never its last one. False when there is no such passkey. */
export async function removePasskey(
  db: Database,
  accountId: string,
  passkeyId: number,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockAccount(tx, accountId);
    const [held] = await tx
      .select({ n: count() })
      .from(accountPasskeys)
      .where(eq(accountPasskeys.accountId, accountId));
    const removed = await tx
      .delete(accountPasskeys)
      .where(and(eq(accountPasskeys.accountId, accountId), eq(accountPasskeys.id, passkeyId)))
      .returning({ id: accountPasskeys.id });
    if (removed.length === 0) return false;
    if ((held?.n ?? 0) <= 1) throw new PasskeyLimitError('last');
    return true;
  });
}

/** Locks the account row, so two passkey changes of one account do not race. */
async function lockAccount(tx: Transaction, accountId: string): Promise<void> {
  await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .for('update');
}

/**
 * Signs a device in with the recovery code (a lost passkey). Every other session of the account
 * ends, and the code is replaced. Returns the account, or null when no account has this code.
 */
export async function recoverAccount(
  db: Database,
  input: {
    recoveryHash: Uint8Array;
    newRecoveryHash: Uint8Array;
    sessionHash: Uint8Array;
    date: string;
  },
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: accounts.id, hash: accounts.recoveryHash })
      .from(accounts)
      .where(eq(accounts.recoveryHash, input.recoveryHash))
      .for('update');
    if (row === undefined || !tokenHashesEqual(row.hash, input.recoveryHash)) return null;
    try {
      await tx
        .update(accounts)
        .set({ recoveryHash: input.newRecoveryHash })
        .where(eq(accounts.id, row.id));
    } catch (err) {
      if (isUniqueViolation(err)) throw new RecoveryInUseError();
      throw err;
    }
    await tx.delete(accountSessions).where(eq(accountSessions.accountId, row.id));
    await putSession(tx, row.id, input.sessionHash, input.date);
    return row.id;
  });
}

/** Replaces the recovery code of a signed-in account. */
export async function replaceRecovery(
  db: Database,
  accountId: string,
  recoveryHash: Uint8Array,
): Promise<void> {
  try {
    await db.update(accounts).set({ recoveryHash }).where(eq(accounts.id, accountId));
  } catch (err) {
    if (isUniqueViolation(err)) throw new RecoveryInUseError();
    throw err;
  }
}

/**
 * Uses a pairing code: deletes it, and signs the new device in to its account when the code was
 * good. Returns the account, or null.
 */
export async function claimPair(
  db: Database,
  input: { codeHashHex: string; sessionHash: Uint8Array; date: string; now: Date },
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .delete(accountChallenges)
      .where(
        and(eq(accountChallenges.kind, 'pair'), eq(accountChallenges.secret, input.codeHashHex)),
      )
      .returning({
        accountId: accountChallenges.accountId,
        expiresAt: accountChallenges.expiresAt,
      });
    if (row?.accountId == null || row.expiresAt.getTime() <= input.now.getTime()) return null;
    await putSession(tx, row.accountId, input.sessionHash, input.date);
    return row.accountId;
  });
}

/** Ends one session (sign out on this device). */
export async function endSession(db: Database, sessionHash: Uint8Array): Promise<void> {
  await db.delete(accountSessions).where(eq(accountSessions.sessionHash, sessionHash));
}

/**
 * Deletes an account with its passkeys, sessions, codes, and member links, in one transaction. The
 * members it was linked to stay in their groups, unlinked: `onUnlinked` runs for each, in the same
 * transaction, to log it and keep the admin rule. Returns the groups that had a linked member.
 */
export async function deleteAccount(
  db: Database,
  accountId: string,
  onUnlinked: (tx: Transaction, link: { groupId: string; memberId: string }) => Promise<void>,
): Promise<string[]> {
  return db.transaction(async (tx) => {
    const links = await tx
      .delete(memberLinks)
      .where(eq(memberLinks.accountId, accountId))
      .returning({ groupId: memberLinks.groupId, memberId: memberLinks.memberId });
    await tx.delete(accounts).where(eq(accounts.id, accountId));
    for (const link of links) await onUnlinked(tx, link);
    return [...new Set(links.map((l) => l.groupId))];
  });
}

/** The member links of a group, oldest first. */
export async function linksOfGroup(
  db: Pick<Database, 'select'>,
  groupId: string,
): Promise<{ memberId: string; accountId: string; linkedOn: string }[]> {
  return db
    .select({
      memberId: memberLinks.memberId,
      accountId: memberLinks.accountId,
      linkedOn: memberLinks.linkedOn,
    })
    .from(memberLinks)
    .where(eq(memberLinks.groupId, groupId))
    .orderBy(asc(memberLinks.linkedOn), asc(memberLinks.memberId));
}

/**
 * The linked members of a group as every link holder sees them, and the member that `accountId`
 * is linked to in it (null when none, or no account).
 */
export async function groupLinkView(
  db: Pick<Database, 'select'>,
  groupId: string,
  accountId: string | null,
): Promise<{ links: { memberId: string; linkedOn: string }[]; actingMemberId: string | null }> {
  const rows = await linksOfGroup(db, groupId);
  const acting = accountId === null ? undefined : rows.find((r) => r.accountId === accountId);
  return {
    links: rows.map((r) => ({ memberId: r.memberId, linkedOn: r.linkedOn })),
    actingMemberId: acting?.memberId ?? null,
  };
}

/** The member is linked already, or the account is linked to another member of the group. */
export class MemberLinkedError extends Error {
  constructor() {
    super('Member or account linked already');
    this.name = 'MemberLinkedError';
  }
}

/** Links a member to an account, inside the caller's group transaction (row locked). */
export async function insertLink(
  tx: Transaction,
  input: { groupId: string; memberId: string; accountId: string; date: string },
): Promise<void> {
  const inserted = await tx
    .insert(memberLinks)
    .values({
      groupId: input.groupId,
      memberId: input.memberId,
      accountId: input.accountId,
      linkedOn: input.date,
    })
    .onConflictDoNothing()
    .returning({ memberId: memberLinks.memberId });
  if (inserted.length === 0) throw new MemberLinkedError();
}

/** Unlinks a member from its account, inside the caller's group transaction. False when unlinked. */
export async function deleteLink(
  tx: Transaction,
  input: { groupId: string; memberId: string; accountId: string | null },
): Promise<boolean> {
  const where = [eq(memberLinks.groupId, input.groupId), eq(memberLinks.memberId, input.memberId)];
  if (input.accountId !== null) where.push(eq(memberLinks.accountId, input.accountId));
  const removed = await tx
    .delete(memberLinks)
    .where(and(...where))
    .returning({ memberId: memberLinks.memberId });
  return removed.length > 0;
}
