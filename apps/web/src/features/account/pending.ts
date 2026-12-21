import { GroupToken, isUuidV7, normalizeSignInCode } from '@balance/schema';
import { z } from 'zod/mini';
import { buildGroupLink } from '../../group/link';
import { getDb, type BalanceDb } from '../../db/store';
import { createStore } from '../../state/store';

/*
 * Codes that arrive in a link (D52), kept until used. All sit in the URL fragment, so no server
 * log or Referer sees them, and they leave the address bar before anything renders.
 * - `/account#pair=<code>`: dropped (see consumePairCode).
 * - `/account#approve=<code>`: a new device's code, opened on a signed-in device. It opens nothing
 *   by itself: it waits until the person picks Add a device › Scan a code (Fable review, A3).
 * - Claim link: the group link plus `c=<code>&m=<member id>`, made by an admin for a free member.
 */

/** Meta keys (secrets). */
export const PENDING_PAIR_KEY = 'pending_pair_code';
const PENDING_CLAIM_KEY = 'pending_member_claim';

const PendingClaim = z.object({ groupId: z.string(), memberId: z.string(), code: z.string() });
export type PendingClaim = z.infer<typeof PendingClaim>;

export const pendingClaim = createStore<PendingClaim | null>(null);
export const pendingPair = createStore<string | null>(null);
/** In memory only: a device code is good for 5 minutes. */
export const pendingApprove = createStore<string | null>(null);

/** The device code of an approve link, once: it then stands for the scan. */
export function takePendingApprove(): string | null {
  const code = pendingApprove.get();
  pendingApprove.set(null);
  return code;
}

const params = (hash: string) => new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);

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
 * Removes a `#pair=` or `#approve=` fragment and keeps an approve code in memory. The group link
 * reader (`consumeLinkToken`) keeps the claim of a claim link.
 */
export function consumePairCode(env: Pick<Window, 'location' | 'history'> = window): void {
  const { hash, pathname, search } = env.location;
  const approve = /(^#|&)approve=/.test(hash);
  if (!approve && !/(^#|&)pair=/.test(hash)) return;
  env.history.replaceState(env.history.state, '', pathname + search);
  // Pairing links stay off: a link someone else sent would sign this device in to their account
  // with one tap, and the two-way check of device codes (A3) does not cover pairing yet.
  if (!approve) return;
  const raw = params(hash).get('approve');
  const device = raw === null ? null : normalizeSignInCode(raw);
  if (device !== null) pendingApprove.set(device);
}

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
  const kept = PendingClaim.safeParse(claim?.value);
  if (kept.success) pendingClaim.set(kept.data);
}

/** Used, refused, or run out. */
export async function clearPair(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(PENDING_PAIR_KEY);
  pendingPair.set(null);
}

export async function clearClaim(db: BalanceDb = getDb()): Promise<void> {
  await db.meta.delete(PENDING_CLAIM_KEY);
  pendingClaim.set(null);
}

export function buildClaimLink(
  input: { groupId: string; token: string; memberId: string; code: string },
  origin?: string,
): string {
  const link = buildGroupLink(input.groupId, input.token, origin);
  return `${link}&${new URLSearchParams({ c: input.code, m: input.memberId }).toString()}`;
}
