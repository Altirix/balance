import { GroupToken, isUuidV7, normalizeSignInCode } from '@balance/schema';
import { buildGroupLink } from '../../group/link';
import { getDb, type BalanceDb } from '../../db/schema';
import { createStore } from '../../state/create-store';

/**
 * Codes that arrive in a link (D52), kept until used. Both sit in the URL fragment, so no server
 * log or Referer sees them, and both leave the address bar before anything renders.
 *
 * - Pairing link `/account#pair=<code>`: a signed-in device offers it for 5 minutes. Opening one
 *   keeps nothing for now (see consumePairCode).
 * - Approve link `/account#approve=<code>`: a new device shows it; a signed-in device opens it.
 *   It opens nothing by itself: the person picks Add a device › Scan a code, which then holds it.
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
 * Kept in memory only: it is good for 5 minutes. It waits until the person picks "Scan a code"
 * under Add a device, so a link alone never opens the approve card (Fable review, A3).
 */
export const pendingApprove = createStore<string | null>(null);

/**
 * The device code of an approve link, once the person picked "Scan a code": it then stands for
 * the scan. Forgotten here, so it opens the approve card once. Null when no link brought one.
 */
export function takePendingApprove(): string | null {
  const code = pendingApprove.get();
  pendingApprove.set(null);
  return code;
}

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

/** The sign-in code under `key` in a link fragment, in canonical form, or null. */
function signInCodeIn(hash: string, key: 'approve'): string | null {
  const raw = params(hash).get(key);
  return raw === null ? null : normalizeSignInCode(raw);
}

/**
 * Reads a sign-in code from `#approve=` and keeps it in memory, and drops one from `#pair=`.
 * Removes the fragment first. The group link reader (`consumeLinkToken`) keeps the claim of a claim link; it calls `keepClaim`.
 */
export function consumePairCode(env: Env = window): void {
  const { hash, pathname, search } = env.location;
  const approve = /(^#|&)approve=/.test(hash);
  if (!approve && !/(^#|&)pair=/.test(hash)) return;
  env.history.replaceState(env.history.state, '', pathname + search);
  // Pairing links stay off: a link someone else sent would sign this device in to their account
  // with one tap, and the two-way check of device codes (Fable review, A3) does not cover pairing
  // yet. The fragment is removed and nothing is kept: pair with the in-app scanner or a typed code.
  if (!approve) return;
  const device = signInCodeIn(hash, 'approve');
  if (device !== null) pendingApprove.set(device);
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
  const value: unknown = claim?.value;
  if (
    typeof value === 'object' &&
    value !== null &&
    'groupId' in value &&
    'memberId' in value &&
    'code' in value &&
    typeof value.groupId === 'string' &&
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

/** The claim link for one member: the group link plus the claim code and the member. */
export function buildClaimLink(
  input: { groupId: string; token: string; memberId: string; code: string },
  origin?: string,
): string {
  const link = buildGroupLink(input.groupId, input.token, origin);
  return `${link}&${new URLSearchParams({ c: input.code, m: input.memberId }).toString()}`;
}
