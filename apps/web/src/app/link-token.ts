import { getDb, type BalanceDb } from '../db/schema';

/** Meta key for a token that arrived by link before the group ID is known. */
export const PENDING_TOKEN_KEY = 'pending_group_token';

// URL-safe characters only, a sane length. The server decides if the token is real.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/** Read `t` from a URL fragment like `#t=abc`. Returns null if absent or malformed. */
export function parseTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = params.get('t');
  return token !== null && TOKEN_PATTERN.test(token) ? token : null;
}

type Env = Pick<Window, 'location' | 'history'>;

/**
 * Read the group token from the URL fragment once, remove the fragment from the
 * address bar, then store the token in IndexedDB.
 * The fragment is removed first and before any await, so history never keeps it.
 * Returns true when a token was stored. The token is never logged.
 */
export async function consumeLinkToken(
  env: Env = window,
  db: BalanceDb = getDb(),
): Promise<boolean> {
  const { hash, pathname, search } = env.location;
  if (!/(^#|&)t=/.test(hash)) return false;

  const token = parseTokenFromHash(hash);
  env.history.replaceState(env.history.state, '', pathname + search);
  if (token === null) return false;

  await db.meta.put({ key: PENDING_TOKEN_KEY, value: token });
  return true;
}

/** Read and clear the stored link token. The join flow calls this once it knows the group ID. */
export async function takePendingToken(db: BalanceDb = getDb()): Promise<string | undefined> {
  return db.transaction('rw', db.meta, async () => {
    const row = await db.meta.get(PENDING_TOKEN_KEY);
    if (row === undefined) return undefined;
    await db.meta.delete(PENDING_TOKEN_KEY);
    return typeof row.value === 'string' ? row.value : undefined;
  });
}

/** Also handle a link opened while the app is already running. Returns a cleanup function. */
export function watchLinkToken(
  onStored?: () => void,
  env: Window = window,
  db: BalanceDb = getDb(),
): () => void {
  const handler = () => {
    void consumeLinkToken(env, db).then((stored) => {
      if (stored) onStored?.();
    });
  };
  env.addEventListener('hashchange', handler);
  return () => env.removeEventListener('hashchange', handler);
}
