import { isUuidV7 } from '@balance/schema';
import { getDb, type BalanceDb } from '../db/schema';
import { keepClaim, parseClaim } from '../features/account/pending';

/** Meta key for a token that arrived by link before the group ID is known. */
export const PENDING_TOKEN_KEY = 'pending_group_token';

/** Meta key for the group ID that came in the same link as the pending token. */
export const PENDING_GROUP_KEY = 'pending_group_id';

/**
 * Meta key for the PIN grant (secret) this device got for the pending link, after a right PIN on
 * the join screen. The join flow saves it with the group, then clears it with the link.
 */
export const PENDING_GRANT_KEY = 'pending_group_grant';

// URL-safe characters only, a sane length. The server decides if the token is real.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/** Read `t` from a URL fragment like `#t=abc`. Returns null if absent or malformed. */
export function parseTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = params.get('t');
  return token !== null && TOKEN_PATTERN.test(token) ? token : null;
}

/**
 * Read the group ID `g` from a URL fragment like `#t=abc&g=<uuid>`.
 * The group link is `/g#t=<token>&g=<group id>`. Returns null if absent or not a UUIDv7.
 */
function parseGroupIdFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const id = params.get('g');
  return id !== null && isUuidV7(id) ? id : null;
}

type Env = Pick<Window, 'location' | 'history'>;

/**
 * Read the group token from the URL fragment once, remove the fragment from the
 * address bar, then store the token in IndexedDB.
 * The fragment is removed first and before any await, so history never keeps it.
 * Returns true when a token was stored. The token is never logged.
 */
export function consumeLinkToken(env: Env = window, db: BalanceDb = getDb()): Promise<boolean> {
  const { hash, pathname, search } = env.location;
  if (!/(^#|&)t=/.test(hash)) return Promise.resolve(false);

  const token = parseTokenFromHash(hash);
  const groupId = parseGroupIdFromHash(hash);
  // A claim link (D52) is the group link plus a claim code for one member.
  const claim = parseClaim(hash);
  env.history.replaceState(env.history.state, '', pathname + search);
  if (token === null) return Promise.resolve(false);
  if (claim !== null) void keepClaim(claim, db).catch(() => undefined);

  const stored = db
    .transaction('rw', db.meta, async () => {
      await db.meta.put({ key: PENDING_TOKEN_KEY, value: token });
      await db.meta.delete(PENDING_GRANT_KEY);
      if (groupId === null) await db.meta.delete(PENDING_GROUP_KEY);
      else await db.meta.put({ key: PENDING_GROUP_KEY, value: groupId });
      return true;
    })
    .finally(() => {
      if (lastStore === stored) lastStore = undefined;
    });
  lastStore = stored;
  return stored;
}

let lastStore: Promise<boolean> | undefined;

/** Resolves when a link token that is being stored has reached IndexedDB. */
export async function whenLinkTokenStored(): Promise<void> {
  await lastStore?.catch(() => false);
}

/** A link that this device opened and has not used yet. */
export interface PendingLink {
  token: string;
  /** Null when the link did not carry a valid group ID. */
  groupId: string | null;
}

/** Read the pending link without clearing it, so a failed attempt can retry. */
export async function peekPendingLink(db: BalanceDb = getDb()): Promise<PendingLink | undefined> {
  const [tokenRow, groupRow] = await Promise.all([
    db.meta.get(PENDING_TOKEN_KEY),
    db.meta.get(PENDING_GROUP_KEY),
  ]);
  if (typeof tokenRow?.value !== 'string') return undefined;
  return {
    token: tokenRow.value,
    groupId: typeof groupRow?.value === 'string' ? groupRow.value : null,
  };
}

/** Forget the pending link and its grant. Call it when the group is saved or the link is rejected. */
export async function clearPendingLink(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.bulkDelete([PENDING_TOKEN_KEY, PENDING_GROUP_KEY, PENDING_GRANT_KEY]);
}

/** The PIN grant saved for the pending link, if any. */
export async function peekPendingGrant(db: BalanceDb = getDb()): Promise<string | undefined> {
  const row = await db.meta.get(PENDING_GRANT_KEY);
  return typeof row?.value === 'string' ? row.value : undefined;
}

/** Save the PIN grant of the pending link after a right PIN. */
export async function savePendingGrant(grant: string, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: PENDING_GRANT_KEY, value: grant });
}

/**
 * Parse a pasted group link like `https://host/g#t=<token>&g=<group id>`. Returns null when the
 * text is not a link with a token and a group ID. Never logs the text.
 */
export function parseGroupLink(text: string): { token: string; groupId: string } | null {
  let hash: string;
  try {
    hash = new URL(text.trim()).hash;
  } catch {
    return null;
  }
  const token = parseTokenFromHash(hash);
  const groupId = parseGroupIdFromHash(hash);
  return token === null || groupId === null ? null : { token, groupId };
}

/**
 * Store a link as the pending link, as if it was opened. The join screen (`/g`) then uses it.
 * An old pending grant is dropped: it belongs to another link.
 */
export async function storePendingLink(
  link: { token: string; groupId: string },
  db: BalanceDb = getDb(),
): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    await db.meta.put({ key: PENDING_TOKEN_KEY, value: link.token });
    await db.meta.put({ key: PENDING_GROUP_KEY, value: link.groupId });
    await db.meta.delete(PENDING_GRANT_KEY);
  });
}

/** Read and clear the stored link token. The join flow calls this once it knows the group ID. */
export async function takePendingToken(db: BalanceDb = getDb()): Promise<string | undefined> {
  return db.transaction('rw', db.meta, async () => {
    const row = await db.meta.get(PENDING_TOKEN_KEY);
    if (row === undefined) return undefined;
    await db.meta.bulkDelete([PENDING_TOKEN_KEY, PENDING_GROUP_KEY, PENDING_GRANT_KEY]);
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
