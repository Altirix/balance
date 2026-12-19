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
import { getDb, type BalanceDb } from '../db/store';
import { saveGroup } from './local';
import { unlockWithPin, type SecurityOutcome } from './security';

const PULL_LIMIT = 500;
/** Guards against a server that never stops saying `has_more`. */
const MAX_PAGES = 200;

/**
 * `needsMember`: "Who are you" must show. `pin`: keep the link and ask for the PIN (D03).
 * `invalid`: a wrong or revoked link, or unusable server data; no detail is shown.
 */
export type JoinResult =
  | { kind: 'joined'; groupId: string; needsMember: boolean }
  | { kind: 'no-link' }
  | { kind: 'pin'; groupId: string }
  | { kind: 'invalid' }
  | { kind: 'unreachable' }
  | { kind: 'deleted' };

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
 * Opens the group of the pending link. The token leaves the pending slot only after the group is
 * saved, so a failed attempt can retry.
 */
export function joinFromPendingLink(db: BalanceDb = getDb()): Promise<JoinResult> {
  // One run at a time: a second call (for example a dev double render) shares the first.
  inflight ??= run(db).finally(() => {
    inflight = undefined;
  });
  return inflight;
}

let inflight: Promise<JoinResult> | undefined;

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

/** In order. */
const JOIN_FAILURES = [
  [(e) => e.kind === 'network' || (e.kind === 'http' && e.status >= 500), 'unreachable'],
  [(e) => e.isPinRequired, 'pin'],
  [(e) => e.isGroupDeleted, 'deleted'],
] as const satisfies ErrorTable<JoinResult['kind']>;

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

/** The PIN screen of the join flow: a right PIN saves the grant with the pending link. */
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
