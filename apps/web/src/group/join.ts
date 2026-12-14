import { project, ProjectionError } from '@balance/core';
import type { StoredEvent } from '@balance/schema';
import {
  ApiError,
  classifyError,
  type ErrorTable,
  getGroup,
  invalidResponse,
  pullEvents,
  type GroupAuth,
} from '../api/client';
import { forgetDeletedGroup } from './deleted';
import {
  clearPendingLink,
  peekPendingGrant,
  peekPendingLink,
  savePendingGrant,
  whenLinkTokenStored,
} from '../app/link-token';
import { getDb, type BalanceDb } from '../db/schema';
import { saveGroup } from './local';
import { unlockWithPin, type SecurityOutcome } from './security';

/** Events for each pull request. */
const PULL_LIMIT = 500;
/** Guard against a server that never stops saying `has_more`. */
const MAX_PAGES = 200;

export type JoinResult =
  /** The group is stored. `needsMember` is true when "Who are you" must show. */
  | { kind: 'joined'; groupId: string; needsMember: boolean }
  /** This device holds no link. The screen then uses the stored group, if any. */
  | { kind: 'no-link' }
  /** The link works, but the group has a PIN. Keep the link; ask for the PIN (D03). */
  | { kind: 'pin'; groupId: string }
  /** The link is wrong, revoked, or the server data is not usable. No detail is shown. */
  | { kind: 'invalid' }
  /** No answer from the server. A retry may work. */
  | { kind: 'unreachable' }
  /** The group was deleted (410 `group_deleted`). Its data left this device. */
  | { kind: 'deleted' };

/** Pull every event after `after`, page by page. */
async function pullAll(groupId: string, token: GroupAuth, after: number): Promise<StoredEvent[]> {
  const events: StoredEvent[] = [];
  let cursor = after;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await pullEvents(groupId, token, { after: cursor, limit: PULL_LIMIT });
    events.push(...result.events);
    if (!result.hasMore) return events;
    if (result.next <= cursor) invalidResponse(200);
    cursor = result.next;
  }
  return invalidResponse(200);
}

/**
 * Open the group from the link that this device holds: check the token, pull the log,
 * project it, store group and events. The token leaves the pending slot only after
 * the group is saved, so a failed attempt can retry.
 */
export function joinFromPendingLink(db: BalanceDb = getDb()): Promise<JoinResult> {
  // One run at a time: a second call (for example a dev double render) shares the first.
  inflight ??= run(db).finally(() => {
    inflight = undefined;
  });
  return inflight;
}

let inflight: Promise<JoinResult> | undefined;

/** Checks the token, pulls and projects the log, and stores the group. Throws what failed. */
async function joinWith(
  db: BalanceDb,
  groupId: string,
  auth: { token: string; grant: string | null },
  needsMember: boolean,
): Promise<JoinResult> {
  const info = await getGroup(groupId, auth);
  const events = await pullAll(groupId, auth, 0);
  // A broken log (gap, wrong group, bad event) must not reach the screen.
  project(events, groupId);
  const cursorSeq = events.reduce((max, e) => Math.max(max, e.seq), 0);
  await saveGroup({
    groupId,
    token: auth.token,
    name: info.name,
    baseCurrency: info.base_currency,
    events,
    cursorSeq,
    grant: info.pin_set ? auth.grant : null,
    pinSet: info.pin_set,
    demo: info.demo,
  });
  await clearPendingLink(db);
  return { kind: 'joined', groupId, needsMember };
}

/** What a failed join shows, by API error in the order they are checked. */
const JOIN_FAILURES = [
  [(e) => e.kind === 'network' || (e.kind === 'http' && e.status >= 500), 'unreachable'],
  [(e) => e.isPinRequired, 'pin'],
  [(e) => e.isGroupDeleted, 'deleted'],
] as const satisfies ErrorTable<JoinResult['kind']>;

/** What a failed join shows. A deleted group leaves this device; a refused link is dropped. */
async function joinFailure(db: BalanceDb, groupId: string, error: unknown): Promise<JoinResult> {
  if (error instanceof ProjectionError) return { kind: 'invalid' };
  if (!(error instanceof ApiError)) throw error;
  const kind = classifyError(error, JOIN_FAILURES, 'invalid');
  if (kind === 'deleted' || (kind === 'invalid' && error.isAccessDenied))
    await clearPendingLink(db);
  if (kind === 'deleted') await forgetDeletedGroup(groupId, db);
  return kind === 'pin' ? { kind, groupId } : { kind };
}

async function run(db: BalanceDb): Promise<JoinResult> {
  await whenLinkTokenStored();
  const link = await peekPendingLink(db);
  if (!link) return { kind: 'no-link' };
  if (!link.groupId) {
    await clearPendingLink(db);
    return { kind: 'invalid' };
  }
  const { token, groupId } = link;

  const known = await db.groups.get(groupId);
  // A grant from the PIN screen for this link, or the grant this device holds with this token.
  const grant =
    (await peekPendingGrant(db)) ?? (known?.token === token ? (known.grant ?? null) : null);

  try {
    const needsMember = (known?.selected_member_id ?? null) === null;
    return await joinWith(db, groupId, { token, grant }, needsMember);
  } catch (error) {
    return joinFailure(db, groupId, error);
  }
}

/**
 * The PIN screen of the join flow: sends the PIN for the pending link. After a right PIN the
 * grant is saved with the pending link, and `joinFromPendingLink` can run again. The token stays
 * in IndexedDB; the screen never holds it.
 */
export async function unlockPendingLink(
  pin: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome | { kind: 'unlocked' }> {
  const link = await peekPendingLink(db);
  if (!link?.groupId) return { kind: 'link-invalid' };
  const result = await unlockWithPin(link.groupId, link.token, pin, db);
  if (result.kind !== 'unlocked') return result;
  if (result.grant !== null) await savePendingGrant(result.grant, db);
  return { kind: 'unlocked' };
}
