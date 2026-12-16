import { and, asc, count, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import {
  accountChallenges,
  accountDeviceCodes,
  accountPasskeys,
  accountSessions,
  accounts,
  memberLinks,
} from './schema/index';
import { sqlState } from './storable';
import { tokenHashesEqual } from '../auth/token';

/**
 * Store of accounts (D52). Only SHA-256 hashes of sessions, pairing codes, device codes and
 * recovery codes come in or go out; a passkey keeps its public key and counter.
 */

/** Most sessions (signed-in devices) and most passkeys of one account. */
const MAX_SESSIONS_PER_ACCOUNT = 20;
const MAX_PASSKEYS_PER_ACCOUNT = 20;

/** Why the store refused a change. The account routes turn each into a fixed error response. */
export type AccountRefusalReason = 'in_use' | 'passkey_limit' | 'last_passkey';

export class AccountRefusal extends Error {
  constructor(readonly reason: AccountRefusalReason) {
    super(`Account change refused: ${reason}`);
    this.name = 'AccountRefusal';
  }
}

/** Runs an insert or update; a unique violation (a hash or passkey stored already) is `in_use`. */
async function unique<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (sqlState(err) === '23505') throw new AccountRefusal('in_use');
    throw err;
  }
}

/** Kinds of one-use secrets in `account_challenges`. */
export type ChallengeKind = 'register' | 'sign_in' | 'add_passkey' | 'pair';

/** Stores a one-use secret (a passkey challenge, or the SHA-256 hex of a pairing code). */
export async function putChallenge(
  db: Database,
  challenge: { id: string; kind: ChallengeKind; secret: string; accountId: string | null },
  expiresAt: Date,
  now: Date,
): Promise<void> {
  await unique(() =>
    db.transaction(async (tx) => {
      await tx.delete(accountChallenges).where(lt(accountChallenges.expiresAt, now));
      await tx.insert(accountChallenges).values({ ...challenge, expiresAt });
    }),
  );
}

/** Deletes a challenge of this kind and returns it, unless it ran out. A second take finds nothing. */
export async function takeChallenge(
  db: Database,
  id: string,
  kind: Exclude<ChallengeKind, 'pair'>,
  now: Date,
): Promise<{ secret: string; accountId: string | null } | null> {
  const [row] = await db
    .delete(accountChallenges)
    .where(and(eq(accountChallenges.id, id), eq(accountChallenges.kind, kind)))
    .returning();
  return row === undefined || row.expiresAt <= now ? null : row;
}

/** A passkey from a checked registration. */
export interface NewPasskey {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: readonly string[];
  label: string;
}

async function insertPasskey(tx: Transaction, accountId: string, key: NewPasskey, date: string) {
  const transports = key.transports.join(',');
  await unique(() =>
    tx
      .insert(accountPasskeys)
      .values({ ...key, accountId, transports, createdOn: date, lastUsedOn: date }),
  );
}

/** Stores the session of a device. At the cap the oldest sessions of the account go. */
async function putSession(
  tx: Transaction,
  accountId: string,
  sessionHash: Uint8Array,
  date: string,
) {
  const ofAccount = eq(accountSessions.accountId, accountId);
  const [held] = await tx.select({ n: count() }).from(accountSessions).where(ofAccount);
  const over = (held?.n ?? 0) - MAX_SESSIONS_PER_ACCOUNT + 1;
  if (over > 0) {
    const oldest = tx
      .select({ id: accountSessions.id })
      .from(accountSessions)
      .where(ofAccount)
      .orderBy(asc(accountSessions.id))
      .limit(over);
    await tx.delete(accountSessions).where(inArray(accountSessions.id, oldest));
  }
  await tx
    .insert(accountSessions)
    .values({ sessionHash, accountId, createdOn: date })
    .onConflictDoNothing();
}

/** Creates an account with its first passkey and the session of the device. */
export async function createAccount(
  db: Database,
  input: {
    accountId: string;
    recoveryHash: Uint8Array;
    passkey: NewPasskey;
    sessionHash: Uint8Array;
    date: string;
  },
): Promise<void> {
  const { accountId, recoveryHash, date } = input;
  await db.transaction(async (tx) => {
    await unique(() =>
      tx.insert(accounts).values({ id: accountId, recoveryHash, createdOn: date }),
    );
    await insertPasskey(tx, accountId, input.passkey, date);
    await putSession(tx, accountId, input.sessionHash, date);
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
    .where(eq(accountPasskeys.credentialId, credentialId));
  if (row === undefined) return null;
  return { ...row, transports: row.transports === '' ? [] : row.transports.split(',') };
}

/** Records a checked sign-in: the new counter of the passkey, and the session of the device. */
export async function storeSignIn(
  db: Database,
  key: StoredPasskey,
  input: { counter: number; sessionHash: Uint8Array; date: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(accountPasskeys)
      .set({ counter: input.counter, lastUsedOn: input.date })
      .where(eq(accountPasskeys.id, key.id));
    await putSession(tx, key.accountId, input.sessionHash, input.date);
  });
}

/** The account of a session hash, or null. The hashes are compared in constant time. */
export async function findSession(
  db: Pick<Database, 'select'>,
  sessionHash: Uint8Array,
): Promise<string | null> {
  const [row] = await db
    .select()
    .from(accountSessions)
    .where(eq(accountSessions.sessionHash, sessionHash));
  return row !== undefined && tokenHashesEqual(row.sessionHash, sessionHash) ? row.accountId : null;
}

/** What the owner sees of an account. */
export interface AccountInfo {
  createdOn: string;
  passkeys: {
    id: number;
    label: string;
    createdOn: string;
    lastUsedOn: string;
    credentialId: string;
  }[];
  sessions: number;
}

/** Reads an account for its owner. Null when it is gone. */
export async function readAccount(db: Database, accountId: string): Promise<AccountInfo | null> {
  const [account] = await db.select().from(accounts).where(eq(accounts.id, accountId));
  if (account === undefined) return null;
  const passkeys = await db
    .select({
      id: accountPasskeys.id,
      label: accountPasskeys.label,
      createdOn: accountPasskeys.createdOn,
      lastUsedOn: accountPasskeys.lastUsedOn,
      credentialId: accountPasskeys.credentialId,
    })
    .from(accountPasskeys)
    .where(eq(accountPasskeys.accountId, accountId))
    .orderBy(asc(accountPasskeys.id));
  const [sessions] = await db
    .select({ n: count() })
    .from(accountSessions)
    .where(eq(accountSessions.accountId, accountId));
  return { createdOn: account.createdOn, passkeys, sessions: sessions?.n ?? 0 };
}

/**
 * Changes the passkeys of an account with its row locked, so two changes do not race: adds one
 * under the cap, or removes one but never the last. False when there is no such passkey.
 */
export async function changePasskeys(
  db: Database,
  accountId: string,
  change: { add: NewPasskey; date: string } | { remove: number },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.select().from(accounts).where(eq(accounts.id, accountId)).for('update');
    const ofAccount = eq(accountPasskeys.accountId, accountId);
    const [held] = await tx.select({ n: count() }).from(accountPasskeys).where(ofAccount);
    const n = held?.n ?? 0;
    if ('add' in change) {
      if (n >= MAX_PASSKEYS_PER_ACCOUNT) throw new AccountRefusal('passkey_limit');
      await insertPasskey(tx, accountId, change.add, change.date);
      return true;
    }
    const removed = await tx
      .delete(accountPasskeys)
      .where(and(ofAccount, eq(accountPasskeys.id, change.remove)))
      .returning();
    if (removed.length === 0) return false;
    if (n <= 1) throw new AccountRefusal('last_passkey');
    return true;
  });
}

/**
 * Signs a device in with the recovery code: the code is replaced and every other session ends.
 * Returns the account, or null when no account has this code.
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
      .select()
      .from(accounts)
      .where(eq(accounts.recoveryHash, input.recoveryHash))
      .for('update');
    if (row === undefined || !tokenHashesEqual(row.recoveryHash, input.recoveryHash)) return null;
    await replaceRecovery(tx, row.id, input.newRecoveryHash);
    await tx.delete(accountSessions).where(eq(accountSessions.accountId, row.id));
    await putSession(tx, row.id, input.sessionHash, input.date);
    return row.id;
  });
}

/** Replaces the recovery code of an account. */
export async function replaceRecovery(
  db: Database | Transaction,
  accountId: string,
  recoveryHash: Uint8Array,
): Promise<void> {
  await unique(() => db.update(accounts).set({ recoveryHash }).where(eq(accounts.id, accountId)));
}

/** Uses a pairing code once and signs the device in to its account. Null when it was not good. */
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
      .returning();
    if (row?.accountId == null || row.expiresAt <= input.now) return null;
    await putSession(tx, row.accountId, input.sessionHash, input.date);
    return row.accountId;
  });
}

/** Ends one session (sign out on this device). */
export async function endSession(db: Database, sessionHash: Uint8Array): Promise<void> {
  await db.delete(accountSessions).where(eq(accountSessions.sessionHash, sessionHash));
}

/**
 * Deletes an account with its passkeys, sessions, codes and member links. Its members stay in
 * their groups, unlinked: `onUnlinked` runs for each in the same transaction.
 */
export async function deleteAccount(
  db: Database,
  accountId: string,
  onUnlinked: (tx: Transaction, link: { groupId: string; memberId: string }) => Promise<void>,
): Promise<void> {
  await db.transaction(async (tx) => {
    const links = await tx
      .delete(memberLinks)
      .where(eq(memberLinks.accountId, accountId))
      .returning({ groupId: memberLinks.groupId, memberId: memberLinks.memberId });
    await tx.delete(accounts).where(eq(accounts.id, accountId));
    for (const link of links) await onUnlinked(tx, link);
  });
}

/** A device code (D52) that waits for approval: not approved and not run out. */
const waitingCode = (codeHash: Uint8Array, now: Date) =>
  and(
    eq(accountDeviceCodes.codeHash, codeHash),
    isNull(accountDeviceCodes.accountId),
    gt(accountDeviceCodes.expiresAt, now),
  );

/** Stores the code a new device offers, and drops the ones that ran out. */
export async function putDeviceCode(
  db: Database,
  input: { codeHash: Uint8Array; secretHash: Uint8Array; label: string; expiresAt: Date },
  now: Date,
): Promise<void> {
  await unique(() =>
    db.transaction(async (tx) => {
      await tx.delete(accountDeviceCodes).where(lt(accountDeviceCodes.expiresAt, now));
      await tx.insert(accountDeviceCodes).values(input);
    }),
  );
}

/** The label of a waiting code, or null. */
export async function peekDeviceCode(db: Database, codeHash: Uint8Array, now: Date) {
  const [row] = await db.select().from(accountDeviceCodes).where(waitingCode(codeHash, now));
  return row?.label ?? null;
}

/** Approves a waiting code for an account. False when no such code waits. */
export async function approveDeviceCode(
  db: Database,
  codeHash: Uint8Array,
  accountId: string,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(accountDeviceCodes)
    .set({ accountId })
    .where(waitingCode(codeHash, now))
    .returning();
  return rows.length > 0;
}

/**
 * Collects the session of an approved code with the secret the new device kept: the code goes and
 * the session is stored. A waiting code stays; a wrong secret changes nothing.
 */
export async function claimDeviceCode(
  db: Database,
  input: {
    codeHash: Uint8Array;
    secretHash: Uint8Array;
    sessionHash: Uint8Array;
    date: string;
    now: Date;
  },
): Promise<{ accountId: string } | 'waiting' | 'wrong' | 'gone'> {
  return db.transaction(async (tx) => {
    const byCode = eq(accountDeviceCodes.codeHash, input.codeHash);
    const [row] = await tx.select().from(accountDeviceCodes).where(byCode).for('update');
    if (row === undefined || row.expiresAt <= input.now) return 'gone';
    if (!tokenHashesEqual(row.secretHash, input.secretHash)) return 'wrong';
    if (row.accountId === null) return 'waiting';
    await tx.delete(accountDeviceCodes).where(byCode);
    await putSession(tx, row.accountId, input.sessionHash, input.date);
    return { accountId: row.accountId };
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
