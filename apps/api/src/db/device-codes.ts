import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import type { Database } from './client';
import { putSession } from './accounts';
import { accountDeviceCodes } from './schema';
import { sqlState } from './storable';
import { tokenHashesEqual } from '../auth/token';

/**
 * Store functions of device codes (D52): a new device offers a code, a signed-in device approves
 * it, and the new device collects its session with the secret it kept. Only hashes are stored.
 */

/** The device code is in use: the new device makes another one. */
export class DeviceCodeInUseError extends Error {
  constructor() {
    super('Device code in use');
    this.name = 'DeviceCodeInUseError';
  }
}

/** Stores a new device code and drops the expired ones. */
export async function putDeviceCode(
  db: Database,
  input: {
    codeHash: Uint8Array;
    secretHash: Uint8Array;
    label: string;
    expiresAt: Date;
    now: Date;
  },
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await tx.delete(accountDeviceCodes).where(lt(accountDeviceCodes.expiresAt, input.now));
      await tx.insert(accountDeviceCodes).values({
        codeHash: input.codeHash,
        secretHash: input.secretHash,
        label: input.label,
        expiresAt: input.expiresAt,
      });
    });
  } catch (err) {
    if (sqlState(err) === '23505') throw new DeviceCodeInUseError();
    throw err;
  }
}

/** The label of a code that waits for approval, or null. */
export async function peekDeviceCode(
  db: Database,
  input: { codeHash: Uint8Array; now: Date },
): Promise<string | null> {
  const [row] = await db
    .select({ label: accountDeviceCodes.label })
    .from(accountDeviceCodes)
    .where(
      and(
        eq(accountDeviceCodes.codeHash, input.codeHash),
        isNull(accountDeviceCodes.accountId),
        gt(accountDeviceCodes.expiresAt, input.now),
      ),
    );
  return row?.label ?? null;
}

/** Approves a waiting code for an account. False when no such code waits. */
export async function approveDeviceCode(
  db: Database,
  input: { codeHash: Uint8Array; accountId: string; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(accountDeviceCodes)
    .set({ accountId: input.accountId })
    .where(
      and(
        eq(accountDeviceCodes.codeHash, input.codeHash),
        isNull(accountDeviceCodes.accountId),
        gt(accountDeviceCodes.expiresAt, input.now),
      ),
    )
    .returning({ expiresAt: accountDeviceCodes.expiresAt });
  return rows.length > 0;
}

/** What a claim of a device code found. */
export type DeviceClaim =
  | { kind: 'signed_in'; accountId: string }
  | { kind: 'waiting' }
  | { kind: 'wrong' }
  | { kind: 'gone' };

/**
 * Collects the session of an approved code: checks the secret, deletes the code, and stores the
 * session, in one transaction. A code that waits stays; a wrong secret changes nothing.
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
): Promise<DeviceClaim> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(accountDeviceCodes)
      .where(eq(accountDeviceCodes.codeHash, input.codeHash))
      .for('update');
    if (row === undefined || row.expiresAt.getTime() <= input.now.getTime()) {
      return { kind: 'gone' };
    }
    if (!tokenHashesEqual(row.secretHash, input.secretHash)) return { kind: 'wrong' };
    if (row.accountId === null) return { kind: 'waiting' };
    await tx.delete(accountDeviceCodes).where(eq(accountDeviceCodes.codeHash, input.codeHash));
    await putSession(tx, row.accountId, input.sessionHash, input.date);
    return { kind: 'signed_in', accountId: row.accountId };
  });
}
