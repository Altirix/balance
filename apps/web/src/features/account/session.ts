import { setAccountSession } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/schema';
import { createStore } from '../../state/create-store';

/**
 * The account session on this device. Kept apart from account.ts so that start-up code can read
 * it without loading the passkey library, which only the account screens need.
 */

/** Meta key of the account session (secret). */
const ACCOUNT_SESSION_KEY = 'account_session';

/** True while this device holds an account session, as far as this page knows. */
export const signedIn = createStore<boolean>(false);

/** Reads the stored session and sends it from now on. Call once at start. */
export async function loadAccountSession(db: BalanceDb = getDb()): Promise<void> {
  const row = await db.meta.get(ACCOUNT_SESSION_KEY);
  const session = typeof row?.value === 'string' ? row.value : null;
  setAccountSession(session);
  signedIn.set(session !== null);
}

/** Keeps a session that this device made and the server accepted. */
export async function keepSession(session: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: ACCOUNT_SESSION_KEY, value: session });
  setAccountSession(session);
  signedIn.set(true);
}

/** Forgets the session on this device (signed out, ended, or the account was deleted). */
export async function forgetSession(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(ACCOUNT_SESSION_KEY);
  setAccountSession(null);
  signedIn.set(false);
}
