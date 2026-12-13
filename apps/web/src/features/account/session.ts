import { setAccountSession } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/schema';
import { createStore } from '../../state/create-store';

/**
 * The account session of this device (D51): one for the whole app, not for each group. It lives in
 * the `meta` store only, like the group token in its row. Never log it.
 */

/** Meta key of the account session (secret). */
export const ACCOUNT_SESSION_KEY = 'account_session';

/** True while this device holds an account session, as far as this page knows. */
export const signedIn = createStore<boolean>(false);

/** Reads the stored session and sends it from now on. Call once at start. */
export async function loadAccountSession(db: BalanceDb = getDb()): Promise<void> {
  const row = await db.meta.get(ACCOUNT_SESSION_KEY);
  const session = typeof row?.value === 'string' ? row.value : null;
  setAccountSession(session);
  signedIn.set(session !== null);
}

/** Keeps a new session, made on this device and accepted by the server. */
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
