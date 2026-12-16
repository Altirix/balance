import { GroupToken, isUuidV7 } from '@balance/schema';
import { PUBLIC_ORIGIN } from '../../config';
import { buildGroupLink } from '../../group/link';
import { getDb, type BalanceDb } from '../../db/schema';
import { createStore } from '../../state/create-store';

/**
 * Codes that arrive in a link (D52), kept until used. Both sit in the URL fragment, so no server
 * log or Referer sees them, and both leave the address bar before anything renders.
 *
 * - Pairing link `/account#pair=<code>`: a signed-in device offers it for 5 minutes.
 * - Approve link `/account#approve=<code>`: a new device shows it; a signed-in device opens it.
 * - Claim link: the group link plus `c=<code>&m=<member id>`. An admin makes it for one free member.
 */

/** Meta key of a pairing code from a link (secret). */
export const PENDING_PAIR_KEY = 'pending_pair_code';

/** Meta key of a claim from a link (secret): `{ groupId, memberId, code }`. */
const PENDING_CLAIM_KEY = 'pending_member_claim';

/** A claim link that this device opened and has not used yet. */
export interface PendingClaim {
  groupId: string;
  memberId: string;
  code: string;
}

/** The pending claim, for the screens. Loaded at start and after each change. */
export const pendingClaim = createStore<PendingClaim | null>(null);

/** The pending pairing code, for the account screen. */
export const pendingPair = createStore<string | null>(null);

/**
 * A device code from a scanned link `/account#approve=<code>`, for a signed-in device to approve.
 * Kept in memory only: it is good for 5 minutes, and approving needs a tap on this page.
 */
export const pendingApprove = createStore<string | null>(null);

type Env = Pick<Window, 'location' | 'history'>;

function params(hash: string): URLSearchParams {
  return new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
}

/** The claim in a group link fragment, or null. */
export function parseClaim(hash: string): PendingClaim | null {
  const p = params(hash);
  const groupId = p.get('g');
  const memberId = p.get('m');
  const code = GroupToken.safeParse(p.get('c'));
  if (groupId === null || memberId === null || !code.success) return null;
  if (!isUuidV7(groupId) || !isUuidV7(memberId)) return null;
  return { groupId, memberId, code: code.data };
}

/**
 * Reads a pairing code from `#pair=` and keeps it. Removes the fragment first. The group link
 * reader (`consumeLinkToken`) keeps the claim of a claim link; it calls `keepClaim`.
 */
export async function consumePairCode(env: Env = window, db: BalanceDb = getDb()): Promise<void> {
  const { hash, pathname, search } = env.location;
  const approve = /(^#|&)approve=/.test(hash);
  if (!approve && !/(^#|&)pair=/.test(hash)) return;
  env.history.replaceState(env.history.state, '', pathname + search);
  if (approve) {
    const device = GroupToken.safeParse(params(hash).get('approve'));
    if (device.success) pendingApprove.set(device.data);
    return;
  }
  const code = GroupToken.safeParse(params(hash).get('pair'));
  if (!code.success) return;
  await db.meta.put({ key: PENDING_PAIR_KEY, value: code.data });
  pendingPair.set(code.data);
}

/** Keeps a claim from a link. */
export async function keepClaim(claim: PendingClaim, db: BalanceDb = getDb()): Promise<void> {
  await db.meta.put({ key: PENDING_CLAIM_KEY, value: claim });
  pendingClaim.set(claim);
}

/** Loads both pending codes into their stores. Call once at start. Never clears a store. */
export async function loadPending(db: BalanceDb = getDb()): Promise<void> {
  const [pair, claim] = await Promise.all([
    db.meta.get(PENDING_PAIR_KEY),
    db.meta.get(PENDING_CLAIM_KEY),
  ]);
  if (typeof pair?.value === 'string') pendingPair.set(pair.value);
  const value = claim?.value as Partial<PendingClaim> | undefined;
  if (
    typeof value?.groupId === 'string' &&
    typeof value.memberId === 'string' &&
    typeof value.code === 'string'
  ) {
    pendingClaim.set({ groupId: value.groupId, memberId: value.memberId, code: value.code });
  }
}

/** Forgets the pairing code: used, refused, or run out. */
export async function clearPair(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(PENDING_PAIR_KEY);
  pendingPair.set(null);
}

/** Forgets the claim: used or refused. */
export async function clearClaim(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(PENDING_CLAIM_KEY);
  pendingClaim.set(null);
}

/** The pairing link that a signed-in device shows as a QR code. */
export function buildPairLink(
  code: string,
  origin: string = PUBLIC_ORIGIN || window.location.origin,
): string {
  return `${origin}/account#${new URLSearchParams({ pair: code }).toString()}`;
}

/** The claim link for one member: the group link plus the claim code and the member. */
export function buildClaimLink(
  input: { groupId: string; token: string; memberId: string; code: string },
  origin?: string,
): string {
  const link = buildGroupLink(input.groupId, input.token, origin);
  return `${link}&${new URLSearchParams({ c: input.code, m: input.memberId }).toString()}`;
}

/** The pairing code in a pasted or scanned link, or a bare code. Null when there is none. */
export function parsePairLink(text: string): string | null {
  const trimmed = text.trim();
  const bare = GroupToken.safeParse(trimmed);
  if (bare.success) return bare.data;
  const at = trimmed.indexOf('#');
  if (at < 0) return null;
  const code = GroupToken.safeParse(params(trimmed.slice(at)).get('pair'));
  return code.success ? code.data : null;
}
