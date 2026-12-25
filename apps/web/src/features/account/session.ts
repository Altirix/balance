import { setAccountSession } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/store';
import { createStore } from '../../state/store';

// Apart from account.ts so start-up code reads the session without loading the passkey library.

/** Meta key of the account session (secret). */
const ACCOUNT_SESSION_KEY = 'account_session';

/** As far as this page knows. */
export const signedIn = createStore<boolean>(false);

function hold(session: string | null): void {
  setAccountSession(session);
  signedIn.set(session !== null);
}

/** Call at start, and before a step that must know whether this device is signed in. */
export async function loadAccountSession(db: BalanceDb = getDb()): Promise<void> {
  const row = await db.meta.get(ACCOUNT_SESSION_KEY);
  hold(typeof row?.value === 'string' ? row.value : null);
}

/** A session that this device made and the server accepted. */
export async function keepSession(session: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: ACCOUNT_SESSION_KEY, value: session });
  hold(session);
}

export async function forgetSession(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(ACCOUNT_SESSION_KEY);
  hold(null);
}
