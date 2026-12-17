import { and, count, eq, lt, notExists } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import { AccountRefusal, putSession } from './accounts';
import {
  accountPasskeys,
  accountSessions,
  accountSsoFlows,
  accountSsoLinks,
  accounts,
} from './schema/index';
import { sqlState } from './storable';

/**
 * Store of SSO sign-in (D53). An identity is SHA-256 of the issuer and `sub`; the store never sees
 * a name, an email, or a token of the provider.
 */

/** One SSO sign-in in flight, from the start route to the callback. */
export interface SsoFlow {
  stateHash: Uint8Array;
  browserHash: Uint8Array;
  nonce: string;
  codeVerifier: string;
  /** Sign-in: the session hash the device made. Link: null. */
  sessionHash: Uint8Array | null;
  /** Link: the account to link. Sign-in: null. */
  accountId: string | null;
}

/** Stores a flow; expired flows go first. */
export async function putSsoFlow(
  db: Database,
  flow: SsoFlow,
  expiresAt: Date,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(accountSsoFlows).where(lt(accountSsoFlows.expiresAt, now));
    await tx.insert(accountSsoFlows).values({ ...flow, expiresAt });
  });
}

/** Deletes the flow of a state and returns it, unless it ran out. A second take finds nothing. */
export async function takeSsoFlow(
  db: Database,
  stateHash: Uint8Array,
  now: Date,
): Promise<SsoFlow | null> {
  const [row] = await db
    .delete(accountSsoFlows)
    .where(eq(accountSsoFlows.stateHash, stateHash))
    .returning();
  return row === undefined || row.expiresAt <= now ? null : row;
}

/**
 * Signs a device in with a checked SSO identity. An unknown identity makes a new account with no
 * passkey and no recovery code when `create` is set; else null.
 */
export async function ssoSignIn(
  db: Database,
  input: {
    identityHash: Uint8Array;
    sessionHash: Uint8Array;
    newAccountId: string;
    date: string;
    expiresOn: string;
  },
): Promise<{ accountId: string; created: boolean }> {
  return db.transaction(async (tx) => {
    const [link] = await tx
      .select()
      .from(accountSsoLinks)
      .where(eq(accountSsoLinks.identityHash, input.identityHash))
      .for('update');
    let accountId = link?.accountId;
    const created = accountId === undefined;
    if (accountId === undefined) {
      accountId = input.newAccountId;
      await tx
        .insert(accounts)
        .values({ id: accountId, recoveryHash: null, createdOn: input.date });
      await tx.insert(accountSsoLinks).values({
        accountId,
        identityHash: input.identityHash,
        linkedOn: input.date,
        lastUsedOn: input.date,
      });
    } else {
      await tx
        .update(accountSsoLinks)
        .set({ lastUsedOn: input.date })
        .where(eq(accountSsoLinks.accountId, accountId));
    }
    await putSession(tx, accountId, input.sessionHash, input.date, { expiresOn: input.expiresOn });
    return { accountId, created };
  });
}

/**
 * Links a checked SSO identity to an account. Its link-only sessions then open everything. Refuses
 * an identity on another account (`sso_in_use`) and a second identity (`sso_linked`).
 */
export async function linkSso(
  db: Database,
  input: { accountId: string; identityHash: Uint8Array; date: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, input.accountId))
      .for('update');
    if (account === undefined) throw new AccountRefusal('no_sso');
    const [held] = await tx
      .select()
      .from(accountSsoLinks)
      .where(eq(accountSsoLinks.accountId, input.accountId));
    if (held !== undefined) {
      const same = Buffer.from(held.identityHash).equals(Buffer.from(input.identityHash));
      if (!same) throw new AccountRefusal('sso_linked');
    } else {
      try {
        await tx.insert(accountSsoLinks).values({
          accountId: input.accountId,
          identityHash: input.identityHash,
          linkedOn: input.date,
          lastUsedOn: input.date,
        });
      } catch (err) {
        if (sqlState(err) === '23505') throw new AccountRefusal('sso_in_use');
        throw err;
      }
    }
    await tx
      .update(accountSessions)
      .set({ linkOnly: false })
      .where(eq(accountSessions.accountId, input.accountId));
  });
}

/** The SSO link of an account, or null. */
export async function readSsoLink(
  db: Pick<Database, 'select'>,
  accountId: string,
): Promise<{ linkedOn: string; lastUsedOn: string } | null> {
  const [row] = await db
    .select({ linkedOn: accountSsoLinks.linkedOn, lastUsedOn: accountSsoLinks.lastUsedOn })
    .from(accountSsoLinks)
    .where(eq(accountSsoLinks.accountId, accountId));
  return row ?? null;
}

/** True when the account has a recovery code. */
export async function hasRecovery(db: Pick<Database, 'select'>, accountId: string) {
  const [row] = await db
    .select({ hash: accounts.recoveryHash })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  return row?.hash != null;
}

/** Locks the account row and counts its passkeys. */
async function lockedPasskeyCount(tx: Transaction, accountId: string) {
  await tx.select().from(accounts).where(eq(accounts.id, accountId)).for('update');
  const [held] = await tx
    .select({ n: count() })
    .from(accountPasskeys)
    .where(eq(accountPasskeys.accountId, accountId));
  return held?.n ?? 0;
}

/**
 * Removes the SSO link. Refused when the account has no passkey left (`last_way_in`): an account
 * always keeps a way in. No link: `no_sso`.
 */
export async function unlinkSso(db: Database, accountId: string): Promise<void> {
  await db.transaction(async (tx) => {
    if ((await lockedPasskeyCount(tx, accountId)) === 0) throw new AccountRefusal('last_way_in');
    const removed = await tx
      .delete(accountSsoLinks)
      .where(eq(accountSsoLinks.accountId, accountId))
      .returning();
    if (removed.length === 0) throw new AccountRefusal('no_sso');
  });
}

/**
 * Moves an account to SSO only (D53): its passkeys and its recovery code go, in one step, and only
 * while it has an SSO link (`no_sso`). Sessions stay: devices signed in now stay signed in.
 */
export async function moveToSsoOnly(db: Database, accountId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockedPasskeyCount(tx, accountId);
    const link = await readSsoLink(tx, accountId);
    if (link === null) throw new AccountRefusal('no_sso');
    await tx.delete(accountPasskeys).where(eq(accountPasskeys.accountId, accountId));
    await tx.update(accounts).set({ recoveryHash: null }).where(eq(accounts.id, accountId));
  });
}

/**
 * Brings the sessions in line with `SSO_ONLY` at start (D53). On: every session of an account with
 * no SSO link becomes link-only. Off: no session is link-only.
 */
export async function applySsoOnly(db: Database, ssoOnly: boolean): Promise<number> {
  const unlinked = notExists(
    db
      .select({ id: accountSsoLinks.accountId })
      .from(accountSsoLinks)
      .where(eq(accountSsoLinks.accountId, accountSessions.accountId)),
  );
  const changed = await db
    .update(accountSessions)
    .set({ linkOnly: ssoOnly })
    .where(
      ssoOnly
        ? and(eq(accountSessions.linkOnly, false), unlinked)
        : eq(accountSessions.linkOnly, true),
    )
    .returning({ id: accountSessions.id });
  return changed.length;
}
