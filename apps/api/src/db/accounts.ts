import { utcDate } from '@balance/core';
import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lte,
  notExists,
  type SQL,
} from 'drizzle-orm';
import type { Database, Transaction } from './client';
import {
  accountChallenges,
  accountDeviceCodes,
  accountPasskeys,
  accountSessions,
  accountSsoFlows,
  accountSsoLinks,
  accounts,
  memberLinks,
} from './schema/index';
import { sqlState } from './storable';
import { tokenHashesEqual } from '../auth/token';
import { refuse, type RefusalCode } from '../http/errors';

/** Accounts (D52) and SSO (D57): only hashes of sessions, codes and identities pass. */

const MAX_SESSIONS_PER_ACCOUNT = 20;
const MAX_PASSKEYS_PER_ACCOUNT = 20;

type Reader = Pick<Database, 'select'>;

/** A unique violation (hash or passkey stored already) is the refusal `code`. */
async function unique<T>(write: () => Promise<T>, code: RefusalCode = 'in_use'): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (sqlState(err) === '23505') refuse(code);
    throw err;
  }
}

async function lockAccount(tx: Transaction, accountId: string) {
  const [row] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .for('update');
  return row;
}

async function passkeyCount(tx: Reader, accountId: string): Promise<number> {
  const [held] = await tx
    .select({ n: count() })
    .from(accountPasskeys)
    .where(eq(accountPasskeys.accountId, accountId));
  return held?.n ?? 0;
}

/*
 * One-time rows: challenges, pair codes, device codes and SSO flows. A row lives until its
 * `expiresAt`; from then on it is gone, whether or not it was purged yet.
 */
type Expiring = typeof accountChallenges | typeof accountDeviceCodes | typeof accountSsoFlows;

function isLive<R extends { expiresAt: Date }>(row: R | undefined, now: Date): row is R {
  return row !== undefined && row.expiresAt > now;
}

/** Stores a one-time row with `insert`, purging the expired rows of its `table` first. */
async function putExpiring(
  db: Database,
  table: Expiring,
  now: Date,
  insert: (tx: Transaction) => PromiseLike<unknown>,
): Promise<void> {
  await unique(() =>
    db.transaction(async (tx) => {
      await tx.delete(table).where(lte(table.expiresAt, now));
      await insert(tx);
    }),
  );
}

export type ChallengeKind = 'register' | 'sign_in' | 'add_passkey' | 'pair';

export async function putChallenge(
  db: Database,
  challenge: { id: string; kind: ChallengeKind; secret: string; accountId: string | null },
  expiresAt: Date,
  now: Date,
): Promise<void> {
  await putExpiring(db, accountChallenges, now, (tx) =>
    tx.insert(accountChallenges).values({ ...challenge, expiresAt }),
  );
}

export async function takeChallenge(
  db: Database,
  id: string,
  kind: Exclude<ChallengeKind, 'pair'>,
  now: Date,
): Promise<{ secret: string; accountId: string | null } | null> {
  const where = and(eq(accountChallenges.id, id), eq(accountChallenges.kind, kind));
  const [row] = await db.delete(accountChallenges).where(where).returning();
  return isLive(row, now) ? row : null;
}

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

/** Left out: until signed out, everything (D57). */
interface SessionTerms {
  /** SSO sessions go back to the provider after this day. */
  expiresOn?: string | null;
  /** Account screen only: an unlinked account on an SSO-only server. */
  linkOnly?: boolean;
}

/** Another account's hash is refused before a one-use code is spent; this account's is a retry. */
async function putSession(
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
    if (holder.accountId !== accountId) refuse('in_use');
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

export interface StoredPasskey {
  id: number;
  accountId: string;
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
}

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

async function readSsoLink(db: Reader, accountId: string) {
  const [row] = await db
    .select({ linkedOn: accountSsoLinks.linkedOn, lastUsedOn: accountSsoLinks.lastUsedOn })
    .from(accountSsoLinks)
    .where(eq(accountSsoLinks.accountId, accountId));
  return row ?? null;
}

/** SSO-only (D57): a linked account must use SSO; an unlinked one gets a link-only session. */
async function passkeyTerms(tx: Transaction, accountId: string, ssoOnly: boolean) {
  if (!ssoOnly) return {};
  if ((await readSsoLink(tx, accountId)) !== null) refuse('sso_only');
  return { linkOnly: true };
}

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

export async function findAccountSession(
  db: Reader,
  sessionHash: Uint8Array,
  today: string = utcDate(new Date()),
): Promise<{ accountId: string; linkOnly: boolean } | null> {
  const [row] = await db
    .select()
    .from(accountSessions)
    .where(eq(accountSessions.sessionHash, sessionHash));
  if (row === undefined || !tokenHashesEqual(row.sessionHash, sessionHash)) return null;
  if (row.expiresOn !== null && row.expiresOn < today) return null;
  return { accountId: row.accountId, linkOnly: row.linkOnly };
}

/** A link-only session acts for no one (D57). */
export async function findSession(db: Reader, sessionHash: Uint8Array): Promise<string | null> {
  const found = await findAccountSession(db, sessionHash);
  return found === null || found.linkOnly ? null : found.accountId;
}

export async function readAccount(db: Database, accountId: string) {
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
  return {
    createdOn: account.createdOn,
    passkeys,
    sessions: sessions?.n ?? 0,
    sso: await readSsoLink(db, accountId),
    recovery: account.recoveryHash !== null,
  };
}

/** Under the account lock: never past the cap, never the last way in. */
export async function changePasskeys(
  db: Database,
  accountId: string,
  change: { add: NewPasskey; date: string } | { remove: number },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockAccount(tx, accountId);
    const n = await passkeyCount(tx, accountId);
    if ('add' in change) {
      if (n >= MAX_PASSKEYS_PER_ACCOUNT) refuse('passkey_limit');
      await insertPasskey(tx, accountId, change.add, change.date);
      return true;
    }
    const removed = await tx
      .delete(accountPasskeys)
      .where(and(eq(accountPasskeys.accountId, accountId), eq(accountPasskeys.id, change.remove)))
      .returning();
    if (removed.length === 0) return false;
    if (n <= 1 && (await readSsoLink(tx, accountId)) === null) refuse('last_passkey');
    return true;
  });
}

/** Recovery ends every other session and every pending way in: challenges and device codes (A2). */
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

export async function replaceRecovery(
  db: Database | Transaction,
  accountId: string,
  recoveryHash: Uint8Array,
): Promise<void> {
  await unique(() => db.update(accounts).set({ recoveryHash }).where(eq(accounts.id, accountId)));
}

export async function claimPair(
  db: Database,
  input: { codeHashHex: string; sessionHash: Uint8Array; date: string; now: Date },
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const where = and(
      eq(accountChallenges.kind, 'pair'),
      eq(accountChallenges.secret, input.codeHashHex),
    );
    const [row] = await tx.delete(accountChallenges).where(where).returning();
    if (!isLive(row, input.now) || row.accountId === null) return null;
    await putSession(tx, row.accountId, input.sessionHash, input.date);
    return row.accountId;
  });
}

export async function endSession(db: Database, sessionHash: Uint8Array): Promise<void> {
  await db.delete(accountSessions).where(eq(accountSessions.sessionHash, sessionHash));
}

/** Members stay in their groups, unlinked: `onUnlinked` runs for each in the transaction. */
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

const waitingCode = (codeHash: Uint8Array, now: Date) =>
  and(
    eq(accountDeviceCodes.codeHash, codeHash),
    isNull(accountDeviceCodes.accountId),
    gt(accountDeviceCodes.expiresAt, now),
  );

export async function putDeviceCode(
  db: Database,
  input: { codeHash: Uint8Array; secretHash: Uint8Array; label: string; expiresAt: Date },
  now: Date,
): Promise<void> {
  await putExpiring(db, accountDeviceCodes, now, (tx) =>
    tx.insert(accountDeviceCodes).values(input),
  );
}

export async function peekDeviceCode(db: Database, codeHash: Uint8Array, now: Date) {
  const [row] = await db.select().from(accountDeviceCodes).where(waitingCode(codeHash, now));
  return row?.label ?? null;
}

/** Returns the secret's hash, for the check both devices show. */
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

/** A waiting code stays; a wrong secret changes nothing. */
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
    if (!isLive(row, input.now)) return 'gone';
    if (!tokenHashesEqual(row.secretHash, input.secretHash)) return 'wrong';
    if (row.accountId === null) return 'waiting';
    await tx.delete(accountDeviceCodes).where(byCode);
    await putSession(tx, row.accountId, input.sessionHash, input.date);
    return { accountId: row.accountId, secretHash: row.secretHash };
  });
}

export interface SsoFlow {
  stateHash: Uint8Array;
  browserHash: Uint8Array;
  nonce: string;
  codeVerifier: string;
  sessionHash: Uint8Array | null;
  accountId: string | null;
  /** The sign-in makes no account. */
  existingOnly: boolean;
}

export async function putSsoFlow(
  db: Database,
  flow: SsoFlow,
  expiresAt: Date,
  now: Date,
): Promise<void> {
  await putExpiring(db, accountSsoFlows, now, (tx) =>
    tx.insert(accountSsoFlows).values({ ...flow, expiresAt }),
  );
}

export async function takeSsoFlow(
  db: Database,
  stateHash: Uint8Array,
  now: Date,
): Promise<SsoFlow | null> {
  const byState = eq(accountSsoFlows.stateHash, stateHash);
  const [row] = await db.delete(accountSsoFlows).where(byState).returning();
  return isLive(row, now) ? row : null;
}

const newLink = (accountId: string, identityHash: Uint8Array, date: string) => ({
  accountId,
  identityHash,
  linkedOn: date,
  lastUsedOn: date,
});

/**
 * An unknown identity makes a new account with no passkey and no recovery code. Null: it is unknown
 * and `existingOnly` is set.
 */
export async function ssoSignIn(
  db: Database,
  input: {
    identityHash: Uint8Array;
    sessionHash: Uint8Array;
    newAccountId: string;
    date: string;
    expiresOn: string;
    existingOnly: boolean;
  },
): Promise<{ accountId: string; created: boolean } | null> {
  return db.transaction(async (tx) => {
    const { identityHash, date } = input;
    const [link] = await tx
      .select()
      .from(accountSsoLinks)
      .where(eq(accountSsoLinks.identityHash, identityHash))
      .for('update');
    if (link === undefined && input.existingOnly) return null;
    const accountId = link?.accountId ?? input.newAccountId;
    if (link === undefined) {
      await tx.insert(accounts).values({ id: accountId, recoveryHash: null, createdOn: date });
      await tx.insert(accountSsoLinks).values(newLink(accountId, identityHash, date));
    } else {
      await tx
        .update(accountSsoLinks)
        .set({ lastUsedOn: date })
        .where(eq(accountSsoLinks.accountId, accountId));
    }
    await putSession(tx, accountId, input.sessionHash, date, { expiresOn: input.expiresOn });
    return { accountId, created: link === undefined };
  });
}

/** `expiresOn` (SSO-only server): the account's sessions with no end get this one. */
export async function linkSso(
  db: Database,
  input: { accountId: string; identityHash: Uint8Array; date: string; expiresOn: string | null },
): Promise<void> {
  const { accountId, identityHash } = input;
  await db.transaction(async (tx) => {
    if ((await lockAccount(tx, accountId)) === undefined) refuse('no_sso');
    const [held] = await tx
      .select()
      .from(accountSsoLinks)
      .where(eq(accountSsoLinks.accountId, accountId));
    if (held === undefined) {
      const link = newLink(accountId, identityHash, input.date);
      await unique(() => tx.insert(accountSsoLinks).values(link), 'sso_in_use');
    } else if (!Buffer.from(held.identityHash).equals(Buffer.from(identityHash))) {
      refuse('sso_linked');
    }
    await tx
      .update(accountSessions)
      .set({ linkOnly: false })
      .where(eq(accountSessions.accountId, accountId));
    if (input.expiresOn !== null) {
      await tx
        .update(accountSessions)
        .set({ expiresOn: input.expiresOn })
        .where(and(eq(accountSessions.accountId, accountId), isNull(accountSessions.expiresOn)));
    }
  });
}

export async function unlinkSso(db: Database, accountId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockAccount(tx, accountId);
    if ((await passkeyCount(tx, accountId)) === 0) refuse('last_way_in');
    const removed = await tx
      .delete(accountSsoLinks)
      .where(eq(accountSsoLinks.accountId, accountId))
      .returning();
    if (removed.length === 0) refuse('no_sso');
  });
}

/** Sessions stay: devices signed in now stay signed in. */
export async function moveToSsoOnly(db: Database, accountId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockAccount(tx, accountId);
    if ((await readSsoLink(tx, accountId)) === null) refuse('no_sso');
    await tx.delete(accountPasskeys).where(eq(accountPasskeys.accountId, accountId));
    await tx.update(accounts).set({ recoveryHash: null }).where(eq(accounts.id, accountId));
  });
}

/**
 * At start (D57): link-only exactly for unlinked accounts while SSO is the only way in. Then a linked
 * account's sessions with no end get one, `expiresOn`: only the provider signs in and out there.
 * `expiresOn` is null when SSO is not the only way in. Returns how many sessions changed.
 */
export async function applySsoOnly(db: Database, expiresOn: string | null): Promise<number> {
  const link = db
    .select({ id: accountSsoLinks.accountId })
    .from(accountSsoLinks)
    .where(eq(accountSsoLinks.accountId, accountSessions.accountId));
  const change = async (set: Partial<typeof accountSessions.$inferInsert>, where?: SQL) => {
    const rows = await db
      .update(accountSessions)
      .set(set)
      .where(where)
      .returning({ id: accountSessions.id });
    return rows.length;
  };
  if (expiresOn === null) return change({ linkOnly: false }, eq(accountSessions.linkOnly, true));
  return (
    (await change({ linkOnly: true }, and(eq(accountSessions.linkOnly, false), notExists(link)))) +
    (await change({ expiresOn }, and(isNull(accountSessions.expiresOn), exists(link))))
  );
}
