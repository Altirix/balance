import { project, ProjectionError } from '@balance/core';
import type { StoredEvent } from '@balance/schema';
import { ApiError, getGroup, pullEvents } from '../api/client';
import { clearPendingLink, peekPendingLink, whenLinkTokenStored } from '../app/link-token';
import { getDb, type BalanceDb } from '../db/schema';
import { saveGroup } from './local';

/** Events for each pull request. */
const PULL_LIMIT = 500;
/** Guard against a server that never stops saying `has_more`. */
const MAX_PAGES = 200;

export type JoinResult =
  /** The group is stored. `needsMember` is true when "Who are you" must show. */
  | { kind: 'joined'; groupId: string; needsMember: boolean }
  /** This device holds no link. The screen then uses the stored group, if any. */
  | { kind: 'no-link' }
  /** The link is wrong, revoked, or the server data is not usable. No detail is shown. */
  | { kind: 'invalid' }
  /** No answer from the server. A retry may work. */
  | { kind: 'unreachable' };

/** Pull every event after `after`, page by page. */
async function pullAll(groupId: string, token: string, after: number): Promise<StoredEvent[]> {
  const events: StoredEvent[] = [];
  let cursor = after;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await pullEvents(groupId, token, { after: cursor, limit: PULL_LIMIT });
    events.push(...result.events);
    if (!result.hasMore) return events;
    if (result.next <= cursor) throw new ApiError('response', 200, 'invalid_response');
    cursor = result.next;
  }
  throw new ApiError('response', 200, 'invalid_response');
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

async function run(db: BalanceDb): Promise<JoinResult> {
  await whenLinkTokenStored();
  const link = await peekPendingLink(db);
  if (!link) return { kind: 'no-link' };
  if (!link.groupId) {
    await clearPendingLink(db);
    return { kind: 'invalid' };
  }
  const { token, groupId } = link;

  try {
    const info = await getGroup(groupId, token);
    const known = await db.groups.get(groupId);
    const events = await pullAll(groupId, token, 0);
    // A broken log (gap, wrong group, bad event) must not reach the screen.
    project(events, groupId);
    const cursorSeq = events.reduce((max, e) => Math.max(max, e.seq), 0);
    await saveGroup({
      groupId,
      token,
      name: info.name,
      baseCurrency: info.base_currency,
      events,
      cursorSeq,
    });
    await clearPendingLink(db);
    return {
      kind: 'joined',
      groupId,
      needsMember: (known?.selected_member_id ?? null) === null,
    };
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'network') return { kind: 'unreachable' };
    if (error instanceof ApiError && error.kind === 'http' && error.status >= 500) {
      return { kind: 'unreachable' };
    }
    if (error instanceof ApiError || error instanceof ProjectionError) {
      if (error instanceof ApiError && error.isAccessDenied) await clearPendingLink(db);
      return { kind: 'invalid' };
    }
    throw error;
  }
}
