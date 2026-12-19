import { and, asc, count, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import {
  accountChallenges,
  accountDeviceCodes,
  accountPasskeys,
  accountSessions,
  accountSsoLinks,
  accounts,
  memberLinks,
} from './schema/index';
import { sqlState } from './storable';
import { tokenHashesEqual } from '../auth/token';
import { utcDate } from '../local-date';

/**
 * Store of accounts (D52). Only SHA-256 hashes of sessions, pairing codes, device codes and
 * recovery codes come in or go out; a passkey keeps its public key and counter.
 */

/** Most sessions (signed-in devices) and most passkeys of one account. */
const MAX_SESSIONS_PER_ACCOUNT = 20;
const MAX_PASSKEYS_PER_ACCOUNT = 20;

/** Why the store refused a change. The account routes turn each into a fixed error response. */
export type AccountRefusalReason =
  | 'in_use'
  | 'passkey_limit'
  | 'last_passkey'
  | 'sso_only'
  | 'sso_in_use'
  | 'sso_linked'
  | 'no_sso'
  | 'last_way_in';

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

/** How long a session lasts and what it opens (D57). Left out: until signed out, everything. */
export interface SessionTerms {
  /** Last day the session works: SSO sessions go back to the provider after it. */
  expiresOn?: string | null;
  /** Opens the account screen only (an unlinked account on an SSO-only server). */
  linkOnly?: boolean;
}

/**
 * Stores the session of a device. At the cap the oldest sessions of the account go. A session hash
 * that another account holds is refused (`in_use`), so the caller's transaction rolls back and no
 * one-use code is spent: the device would else think it signed in to this account while its
 * session still opens the other one. The same hash on the same account is kept (a retried call).
 */
export async function putSession(
  tx: Transaction,
  accountId: string,
  sessionHash: Uint8Array,
  date: string,
  terms: SessionTerms = {},
) {
  const [holder] = await tx
    .select({ accountId: accountSessions.accountId })
    .from(accountSessions)
    .where(eq(accountSessions.sessionHash, sessionHash));
  if (holder !== undefined) {
    if (holder.accountId !== accountId) throw new AccountRefusal('in_use');
    return;
  }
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
  // A hash stored by another transaction meanwhile is a unique violation: `in_use`.
  await unique(() =>
    tx.insert(accountSessions).values({
      sessionHash,
      accountId,
      createdOn: date,
      expiresOn: terms.expiresOn ?? null,
      linkOnly: terms.linkOnly ?? false,
    }),
  );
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

/** True when the account is linked to SSO (D57), which is a way in of its own. */
async function hasSsoLink(tx: Pick<Database, 'select'>, accountId: string): Promise<boolean> {
  const [link] = await tx
    .select({ id: accountSsoLinks.accountId })
    .from(accountSsoLinks)
    .where(eq(accountSsoLinks.accountId, accountId));
  return link !== undefined;
}

/**
 * The terms of a session made without SSO (passkey or recovery code). On an SSO-only server
 * (D57) an account linked to SSO must sign in there, and an unlinked one gets a link-only session.
 */
async function passkeyTerms(
  tx: Transaction,
  accountId: string,
  ssoOnly: boolean,
): Promise<SessionTerms> {
  if (!ssoOnly) return {};
  if (await hasSsoLink(tx, accountId)) throw new AccountRefusal('sso_only');
  return { linkOnly: true };
}

/** Records a checked sign-in: the new counter of the passkey, and the session of the device. */
export async function storeSignIn(
  db: Database,
  key: StoredPasskey,
  input: { counter: number; sessionHash: Uint8Array; date: string; ssoOnly: boolean },
): Promise<void> {
  await db.transaction(async (tx) => {
    const terms = await passkeyTerms(tx, key.accountId, input.ssoOnly);
    await tx
      .update(accountPasskeys)
      .set({ counter: input.counter, lastUsedOn: input.date })
      .where(eq(accountPasskeys.id, key.id));
    await putSession(tx, key.accountId, input.sessionHash, input.date, terms);
  });
}

/** A session that still works on `today`, with what it opens. */
export interface FoundSession {
  accountId: string;
  linkOnly: boolean;
}

/**
 * The session of a hash, or null when there is none or it ran out (D57). The hashes are compared
 * in constant time. A `linkOnly` session opens the account routes only.
 */
export async function findAccountSession(
  db: Pick<Database, 'select'>,
  sessionHash: Uint8Array,
  today: string = utcDate(new Date()),
): Promise<FoundSession | null> {
  const [row] = await db
    .select()
    .from(accountSessions)
    .where(eq(accountSessions.sessionHash, sessionHash));
  if (row === undefined || !tokenHashesEqual(row.sessionHash, sessionHash)) return null;
  if (row.expiresOn !== null && row.expiresOn < today) return null;
  return { accountId: row.accountId, linkOnly: row.linkOnly };
}

/**
 * The account a session acts for in a group, or null. A `linkOnly` session acts for no one: on an
 * SSO-only server an account must link SSO before it can change its members (D57).
 */
export async function findSession(
  db: Pick<Database, 'select'>,
  sessionHash: Uint8Array,
): Promise<string | null> {
  const found = await findAccountSession(db, sessionHash);
  return found === null || found.linkOnly ? null : found.accountId;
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
    if (n <= 1 && !(await hasSsoLink(tx, accountId))) throw new AccountRefusal('last_passkey');
    return true;
  });
}

/**
 * Signs a device in with the recovery code: the code is replaced, every other session ends, and
 * every way to make a new session that another device set up goes too: the account's open
 * challenges (pairing codes among them) and the device codes it approved (Fable review, A2).
 * Returns the account, or null when no account has this code.
 */
export async function recoverAccount(
  db: Database,
  input: {
    recoveryHash: Uint8Array;
    newRecoveryHash: Uint8Array;
    sessionHash: Uint8Array;
    date: string;
    ssoOnly: boolean;
  },
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(accounts)
      .where(eq(accounts.recoveryHash, input.recoveryHash))
      .for('update');
    if (row?.recoveryHash == null || !tokenHashesEqual(row.recoveryHash, input.recoveryHash)) {
      return null;
    }
    const terms = await passkeyTerms(tx, row.id, input.ssoOnly);
    await replaceRecovery(tx, row.id, input.newRecoveryHash);
    await tx.delete(accountSessions).where(eq(accountSessions.accountId, row.id));
    await tx.delete(accountChallenges).where(eq(accountChallenges.accountId, row.id));
    await tx.delete(accountDeviceCodes).where(eq(accountDeviceCodes.accountId, row.id));
    await putSession(tx, row.id, input.sessionHash, input.date, terms);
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

/**
 * Approves a waiting code for an account. Returns the hash of the code's secret, for the check
 * both devices show, or null when no such code waits.
 */
export async function approveDeviceCode(
  db: Database,
  codeHash: Uint8Array,
  accountId: string,
  now: Date,
): Promise<{ secretHash: Uint8Array } | null> {
  const [row] = await db
    .update(accountDeviceCodes)
    .set({ accountId })
    .where(waitingCode(codeHash, now))
    .returning({ secretHash: accountDeviceCodes.secretHash });
  return row ?? null;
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
): Promise<{ accountId: string; secretHash: Uint8Array } | 'waiting' | 'wrong' | 'gone'> {
  return db.transaction(async (tx) => {
    const byCode = eq(accountDeviceCodes.codeHash, input.codeHash);
    const [row] = await tx.select().from(accountDeviceCodes).where(byCode).for('update');
    if (row === undefined || row.expiresAt <= input.now) return 'gone';
    if (!tokenHashesEqual(row.secretHash, input.secretHash)) return 'wrong';
    if (row.accountId === null) return 'waiting';
    await tx.delete(accountDeviceCodes).where(byCode);
    await putSession(tx, row.accountId, input.sessionHash, input.date);
    return { accountId: row.accountId, secretHash: row.secretHash };
  });
}
