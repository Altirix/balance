import { createHash } from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import { tokenHashesEqual } from '../auth/token';
import { linksOfGroup } from './accounts';
import type { Database, Transaction } from './client';
import { groupAdmins, groupSecurityLog, memberClaims } from './schema/index';

/**
 * Group admins, claim links, and the security log of a group (D51). An admin hands out claim
 * links for members that no account holds yet. That is all: an admin cannot change, claim, or
 * unlink a linked member, and every action goes in the security log that every link holder reads.
 */

/** Days a claim link stays good. */
export const CLAIM_LINK_TTL_DAYS = 7;

/** Most security log entries a read returns, newest first. */
export const SECURITY_LOG_READ_LIMIT = 100;

/** Kinds of security log entries. */
export type SecurityLogKind =
  | 'linked'
  | 'unlinked'
  | 'claim_link'
  | 'admin_added'
  | 'admin_left'
  | 'reset_started'
  | 'reset_voted'
  | 'reset_cancelled'
  | 'reset_done';

/** A refused admin or claim action. */
export class AdminError extends Error {
  constructor(
    readonly reason: 'not_admin' | 'linked' | 'not_linked' | 'claim_needed' | 'last_admin',
  ) {
    super(`Admin: ${reason}`);
    this.name = 'AdminError';
  }
}

/** SHA-256 of a claim code. 128 random bits: a fast hash is enough. */
export function hashClaimCode(code: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(code, 'utf8').digest());
}

/** The admin members of a group. */
export async function adminsOf(db: Pick<Database, 'select'>, groupId: string): Promise<string[]> {
  const rows = await db
    .select({ memberId: groupAdmins.memberId })
    .from(groupAdmins)
    .where(eq(groupAdmins.groupId, groupId))
    .orderBy(asc(groupAdmins.since), asc(groupAdmins.memberId));
  return rows.map((r) => r.memberId);
}

/** Adds one entry to the security log of a group. */
export async function logSecurity(
  tx: Transaction,
  entry: {
    groupId: string;
    date: string;
    kind: SecurityLogKind;
    memberId: string;
    actor: string | null;
  },
): Promise<void> {
  await tx.insert(groupSecurityLog).values({
    groupId: entry.groupId,
    on: entry.date,
    kind: entry.kind,
    memberId: entry.memberId,
    actorMemberId: entry.actor,
  });
}

/** The newest security log entries of a group. */
export async function readSecurityLog(
  db: Pick<Database, 'select'>,
  groupId: string,
): Promise<
  { on: string; kind: SecurityLogKind; memberId: string; actorMemberId: string | null }[]
> {
  const rows = await db
    .select({
      on: groupSecurityLog.on,
      kind: groupSecurityLog.kind,
      memberId: groupSecurityLog.memberId,
      actorMemberId: groupSecurityLog.actorMemberId,
    })
    .from(groupSecurityLog)
    .where(eq(groupSecurityLog.groupId, groupId))
    .orderBy(desc(groupSecurityLog.id))
    .limit(SECURITY_LOG_READ_LIMIT);
  return rows.map((r) => ({ ...r, kind: r.kind as SecurityLogKind }));
}

/**
 * Keeps the admin rule after a link change, inside the group transaction: a member that is not
 * linked is never admin, and a group with links and no admin gets its longest linked member.
 */
export async function settleAdmins(tx: Transaction, groupId: string, date: string): Promise<void> {
  const links = await linksOfGroup(tx, groupId);
  const linked = new Set(links.map((l) => l.memberId));
  for (const admin of await adminsOf(tx, groupId)) {
    if (!linked.has(admin)) {
      await tx
        .delete(groupAdmins)
        .where(and(eq(groupAdmins.groupId, groupId), eq(groupAdmins.memberId, admin)));
      await logSecurity(tx, { groupId, date, kind: 'admin_left', memberId: admin, actor: null });
    }
  }
  const first = links[0];
  if (first !== undefined && (await adminsOf(tx, groupId)).length === 0) {
    await tx.insert(groupAdmins).values({ groupId, memberId: first.memberId, since: date });
    await logSecurity(tx, {
      groupId,
      date,
      kind: 'admin_added',
      memberId: first.memberId,
      actor: null,
    });
  }
}

/** Throws unless `actor` is an admin of the group. */
export async function assertAdmin(
  tx: Transaction,
  groupId: string,
  actor: string | null,
): Promise<string> {
  if (actor === null || !(await adminsOf(tx, groupId)).includes(actor)) {
    throw new AdminError('not_admin');
  }
  return actor;
}

/**
 * Stores the claim link of a member that no account holds, for `CLAIM_LINK_TTL_DAYS`. It replaces
 * an open claim link of that member.
 */
export async function putClaim(
  tx: Transaction,
  input: { groupId: string; memberId: string; codeHash: Uint8Array; now: Date },
): Promise<void> {
  const links = await linksOfGroup(tx, input.groupId);
  if (links.some((l) => l.memberId === input.memberId)) throw new AdminError('linked');
  const expiresAt = new Date(input.now.getTime() + CLAIM_LINK_TTL_DAYS * 86_400_000);
  await tx
    .insert(memberClaims)
    .values({
      groupId: input.groupId,
      memberId: input.memberId,
      codeHash: input.codeHash,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: [memberClaims.groupId, memberClaims.memberId],
      set: { codeHash: input.codeHash, expiresAt },
    });
}

/**
 * Uses the claim link of a member, inside the group transaction: true when `codeHash` is its open
 * code. The code is deleted, so it works once.
 */
export async function takeClaim(
  tx: Transaction,
  input: { groupId: string; memberId: string; codeHash: Uint8Array; now: Date },
): Promise<boolean> {
  const [row] = await tx
    .delete(memberClaims)
    .where(and(eq(memberClaims.groupId, input.groupId), eq(memberClaims.memberId, input.memberId)))
    .returning({ codeHash: memberClaims.codeHash, expiresAt: memberClaims.expiresAt });
  if (row === undefined) return false;
  const good =
    tokenHashesEqual(row.codeHash, input.codeHash) && row.expiresAt.getTime() > input.now.getTime();
  if (!good) {
    // A wrong code must not burn the real one: put it back.
    await tx
      .insert(memberClaims)
      .values({ groupId: input.groupId, memberId: input.memberId, ...row });
  }
  return good;
}

/** Makes another linked member an admin. Only an admin may; the member must be linked. */
export async function addAdmin(
  tx: Transaction,
  input: { groupId: string; memberId: string; date: string },
): Promise<void> {
  const links = await linksOfGroup(tx, input.groupId);
  if (!links.some((l) => l.memberId === input.memberId)) throw new AdminError('not_linked');
  await tx
    .insert(groupAdmins)
    .values({ groupId: input.groupId, memberId: input.memberId, since: input.date })
    .onConflictDoNothing();
}

/** An admin steps down, when another admin stays. */
export async function leaveAdmin(
  tx: Transaction,
  input: { groupId: string; memberId: string },
): Promise<void> {
  const admins = await adminsOf(tx, input.groupId);
  if (!admins.includes(input.memberId)) throw new AdminError('not_admin');
  if (admins.length < 2) throw new AdminError('last_admin');
  await tx
    .delete(groupAdmins)
    .where(and(eq(groupAdmins.groupId, input.groupId), eq(groupAdmins.memberId, input.memberId)));
}
