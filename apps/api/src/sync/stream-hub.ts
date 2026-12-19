import { and, eq, inArray, sql } from 'drizzle-orm';
import { tokenHashesEqual } from '../auth/token';
import type { LimitsConfig } from '../config';
import { STREAM_MAX_QUEUED_CHUNKS, STREAM_POLL_CHUNK } from '../constants';
import type { Database } from '../db/client';
import { groups, pinGrants } from '../db/schema/index';
import { safeErrorLabel } from '../security/safe-error';
import type { HeadListener } from './head-listener';

/**
 * Live streams (D08) send only the head seq. Notices or polls trigger a recheck of the token and
 * grants; a failed check closes the group's streams (fail closed); polling also compares
 * credentials (S9). Per-group, IP (S7) and process caps.
 */

export function streamSettings(limits: LimitsConfig['stream']) {
  return {
    maxPerGroup: limits.maxPerGroup,
    maxPerIp: limits.maxPerIp,
    maxPerIpPerGroup: limits.maxPerIpPerGroup,
    maxPerInstance: limits.maxPerInstance,
    heartbeatMs: limits.heartbeatSeconds * 1000,
    recheckMs: limits.recheckSeconds * 1000,
    pollMs: limits.pollSeconds * 1000,
    retryMs: limits.retrySeconds * 1000,
    maxLifetimeMs: limits.maxLifetimeSeconds * 1000,
  };
}

export type StreamSettings = ReturnType<typeof streamSettings>;

/** `ip` covers the IP cap and the per-group IP cap. */
type StreamRefusal = 'instance' | 'ip' | 'group' | 'closing';

interface Subscriber {
  groupId: string;
  ipKey: string;
  tokenHash: Uint8Array;
  grantHash: Uint8Array | null;
  sent: number;
  until: number;
  controller: ReadableStreamDefaultController<Uint8Array> | null;
  done: boolean;
  detach: () => void;
}

/** `grantMark` is the newest grant ID (S9). */
interface StreamGroupRow {
  headSeq: number;
  tokenHash: Uint8Array;
  pinHash: string | null;
  grantMark: string | null;
}

function streamAllowed(
  sub: Subscriber,
  row: StreamGroupRow | undefined,
  grants: readonly Uint8Array[],
): boolean {
  if (row === undefined || !tokenHashesEqual(row.tokenHash, sub.tokenHash)) return false;
  if (row.pinHash === null) return true;
  const g = sub.grantHash;
  return g !== null && grants.some((x) => tokenHashesEqual(x, g));
}

interface GroupEntry {
  subs: Set<Subscriber>;
  byIp: Map<string, number>;
  head: number;
  seen: Omit<StreamGroupRow, 'headSeq'> | null;
  busy: boolean;
  again: boolean;
}

const encoder = new TextEncoder();
const PING = encoder.encode(':\n\n');

function hello(settings: StreamSettings): Uint8Array {
  const seconds = Math.round(settings.heartbeatMs / 1000);
  return encoder.encode(
    `retry: ${settings.retryMs}\nevent: ready\ndata: {"heartbeat_seconds":${seconds}}\n\n`,
  );
}

function head(seq: number): Uint8Array {
  return encoder.encode(`event: head\ndata: {"seq":${seq}}\n\n`);
}

/** Text compares exactly; the outer column is named in full, a bare `id` is the subquery's. */
function grantMark() {
  return sql<
    string | null
  >`(select max(g.id)::text from pin_grants g where g.group_id = "groups"."id")`;
}

const streamColumns = () => ({
  headSeq: groups.headSeq,
  tokenHash: groups.tokenHash,
  pinHash: groups.pinHash,
  deletedAt: groups.deletedAt,
  grantMark: grantMark(),
});

function count(map: Map<string, number>, key: string, delta: 1 | -1): void {
  const n = (map.get(key) ?? (delta < 0 ? 1 : 0)) + delta;
  if (n <= 0) map.delete(key);
  else map.set(key, n);
}

export function createStreamHub(options: {
  db: Database;
  settings: StreamSettings;
  listener?: HeadListener;
  now?: () => number;
  onError?: (label: string) => void;
}) {
  const { db, settings } = options;
  const now = options.now ?? (() => Date.now());
  const byGroup = new Map<string, GroupEntry>();
  const byIp = new Map<string, number>();
  let total = 0;
  let closing = false;
  let listening = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let recheckTimer: ReturnType<typeof setInterval> | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let polling = false;
  let rechecking = false;
  const fail = (err: unknown) => options.onError?.(safeErrorLabel(err));
  const background = (task: Promise<void>): void => {
    task.catch(fail);
  };

  function remove(sub: Subscriber): void {
    if (sub.done) return;
    sub.done = true;
    sub.detach();
    const entry = byGroup.get(sub.groupId);
    if (entry !== undefined) {
      entry.subs.delete(sub);
      count(entry.byIp, sub.ipKey, -1);
      if (entry.subs.size === 0) byGroup.delete(sub.groupId);
    }
    count(byIp, sub.ipKey, -1);
    total -= 1;
    try {
      sub.controller?.close();
    } catch {
      // Already closed or cancelled by the client.
    }
    sub.controller = null;
    if (total === 0) stopTimers();
  }

  function send(sub: Subscriber, bytes: Uint8Array): void {
    const c = sub.controller;
    if (sub.done || c === null) return;
    if (c.desiredSize !== null && c.desiredSize < -STREAM_MAX_QUEUED_CHUNKS) {
      remove(sub);
      return;
    }
    try {
      c.enqueue(bytes);
    } catch {
      remove(sub);
    }
  }

  async function readStreamGroup(groupId: string): Promise<StreamGroupRow | undefined> {
    const [found] = await db
      .select(streamColumns())
      .from(groups)
      .where(eq(groups.id, groupId))
      .limit(1);
    return found === undefined || found.deletedAt !== null ? undefined : found;
  }

  async function liveGrants(groupId: string, entry: GroupEntry): Promise<Uint8Array[]> {
    const shown = [...entry.subs].flatMap((s) => (s.grantHash === null ? [] : [s.grantHash]));
    if (shown.length === 0) return [];
    const found = await db
      .select({ grantHash: pinGrants.grantHash })
      .from(pinGrants)
      .where(and(eq(pinGrants.groupId, groupId), inArray(pinGrants.grantHash, shown)));
    return found.map((g) => g.grantHash);
  }

  async function check(groupId: string, entry: GroupEntry): Promise<void> {
    let row: StreamGroupRow | undefined;
    let grants: Uint8Array[] = [];
    try {
      row = await readStreamGroup(groupId);
      if (row !== undefined && row.pinHash !== null) grants = await liveGrants(groupId, entry);
    } catch (err) {
      // Fail closed: the device pulls and reconnects.
      fail(err);
      for (const sub of [...entry.subs]) remove(sub);
      return;
    }
    for (const sub of [...entry.subs]) {
      if (!streamAllowed(sub, row, grants)) {
        remove(sub);
        continue;
      }
      if (row !== undefined && row.headSeq > sub.sent) {
        sub.sent = row.headSeq;
        send(sub, head(row.headSeq));
      }
    }
    if (row !== undefined) {
      entry.head = Math.max(entry.head, row.headSeq);
      entry.seen = { tokenHash: row.tokenHash, pinHash: row.pinHash, grantMark: row.grantMark };
    }
  }

  /** Notices during a check fold into one more check. */
  async function refresh(groupId: string): Promise<void> {
    const entry = byGroup.get(groupId);
    if (entry === undefined) return;
    if (entry.busy) {
      entry.again = true;
      return;
    }
    entry.busy = true;
    try {
      do {
        entry.again = false;
        await check(groupId, entry);
      } while (entry.again && byGroup.get(groupId) === entry);
    } finally {
      entry.busy = false;
    }
  }

  /** While no notice can be heard (S9). */
  async function poll(): Promise<void> {
    if (polling) return;
    polling = true;
    try {
      const ids = [...byGroup.keys()];
      for (let i = 0; i < ids.length; i += STREAM_POLL_CHUNK) {
        const chunk = ids.slice(i, i + STREAM_POLL_CHUNK);
        const rows = await db
          .select({ id: groups.id, ...streamColumns() })
          .from(groups)
          .where(inArray(groups.id, chunk));
        const byId = new Map(rows.map((r) => [r.id, r]));
        for (const id of chunk) {
          const entry = byGroup.get(id);
          if (entry === undefined) continue;
          const r = byId.get(id);
          const changed =
            r === undefined ||
            r.deletedAt !== null ||
            r.headSeq > entry.head ||
            entry.seen === null ||
            !tokenHashesEqual(r.tokenHash, entry.seen.tokenHash) ||
            r.pinHash !== entry.seen.pinHash ||
            r.grantMark !== entry.seen.grantMark;
          if (changed) background(refresh(id));
        }
      }
    } catch (err) {
      fail(err);
    } finally {
      polling = false;
    }
  }

  /** One group at a time, so the database sees one query at a time. */
  async function recheckAll(): Promise<void> {
    if (rechecking) return;
    rechecking = true;
    try {
      for (const id of [...byGroup.keys()]) await refresh(id);
    } finally {
      rechecking = false;
    }
  }

  function heartbeat(): void {
    const t = now();
    for (const entry of [...byGroup.values()]) {
      for (const sub of [...entry.subs]) {
        if (t >= sub.until) remove(sub);
        else send(sub, PING);
      }
    }
  }

  function setPoll(): void {
    const want = total > 0 && !listening && !closing;
    if (want && pollTimer === undefined) {
      pollTimer = setInterval(() => background(poll()), settings.pollMs);
      pollTimer.unref?.();
    } else if (!want && pollTimer !== undefined) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  }

  function startTimers(): void {
    if (heartbeatTimer === undefined) {
      heartbeatTimer = setInterval(heartbeat, settings.heartbeatMs);
      heartbeatTimer.unref?.();
    }
    if (recheckTimer === undefined) {
      recheckTimer = setInterval(() => background(recheckAll()), settings.recheckMs);
      recheckTimer.unref?.();
    }
    setPoll();
  }

  function stopTimers(): void {
    if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
    if (recheckTimer !== undefined) clearInterval(recheckTimer);
    heartbeatTimer = undefined;
    recheckTimer = undefined;
    setPoll();
  }

  function notify(groupId: string): void {
    if (closing || !byGroup.has(groupId)) return;
    background(refresh(groupId));
  }

  options.listener?.start({
    onNotice: (groupId) => notify(groupId),
    onReady: (ready) => {
      const was = listening;
      listening = ready;
      setPoll();
      // Notices sent while down are lost: read the heads once.
      if (ready && !was && total > 0) background(poll());
    },
  });

  return {
    open(input: {
      groupId: string;
      ipKey: string;
      credentials: { tokenHash: Uint8Array; grantHash: Uint8Array | null };
      headSeq: number;
      signal?: AbortSignal;
    }): { ok: true; body: ReadableStream<Uint8Array> } | { ok: false; reason: StreamRefusal } {
      if (closing) return { ok: false, reason: 'closing' };
      if (total >= settings.maxPerInstance) return { ok: false, reason: 'instance' };
      if ((byIp.get(input.ipKey) ?? 0) >= settings.maxPerIp) return { ok: false, reason: 'ip' };
      const existing = byGroup.get(input.groupId);
      if ((existing?.subs.size ?? 0) >= settings.maxPerGroup) return { ok: false, reason: 'group' };
      // A link holder alone cannot fill a group (S7).
      if ((existing?.byIp.get(input.ipKey) ?? 0) >= settings.maxPerIpPerGroup) {
        return { ok: false, reason: 'ip' };
      }

      const sub: Subscriber = {
        groupId: input.groupId,
        ipKey: input.ipKey,
        tokenHash: input.credentials.tokenHash,
        grantHash: input.credentials.grantHash,
        sent: input.headSeq,
        until: now() + settings.maxLifetimeMs,
        controller: null,
        done: false,
        detach: () => {},
      };
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          sub.controller = controller;
          controller.enqueue(hello(settings));
          controller.enqueue(head(input.headSeq));
        },
        cancel() {
          remove(sub);
        },
      });
      const entry: GroupEntry = existing ?? {
        subs: new Set(),
        byIp: new Map(),
        head: 0,
        seen: null,
        busy: false,
        again: false,
      };
      entry.subs.add(sub);
      count(entry.byIp, input.ipKey, 1);
      entry.head = Math.max(entry.head, input.headSeq);
      byGroup.set(input.groupId, entry);
      count(byIp, input.ipKey, 1);
      total += 1;

      const signal = input.signal;
      if (signal !== undefined) {
        const onAbort = () => remove(sub);
        if (signal.aborted) {
          remove(sub);
          return { ok: true, body };
        }
        signal.addEventListener('abort', onAbort, { once: true });
        sub.detach = () => signal.removeEventListener('abort', onAbort);
      }
      startTimers();
      // A notice since the auth read was missed: check now.
      background(refresh(input.groupId));
      return { ok: true, body };
    },
    notify(groupId: string) {
      notify(groupId);
    },
    /** A notice only while the listener cannot hear one. */
    appended(groupId: string) {
      if (!listening) notify(groupId);
    },
    stats() {
      const timers = [heartbeatTimer, recheckTimer, pollTimer].filter((t) => t !== undefined);
      return {
        streams: total,
        groups: byGroup.size,
        ips: byIp.size,
        timers: timers.length,
        listening,
      };
    },
    async close() {
      closing = true;
      for (const entry of [...byGroup.values()]) for (const sub of [...entry.subs]) remove(sub);
      stopTimers();
      await options.listener?.stop();
    },
  };
}

/** The hub reads the row again, so `seq` is unused. */
export interface StreamHub extends Omit<ReturnType<typeof createStreamHub>, 'notify' | 'appended'> {
  notify(groupId: string, seq: number): void;
  appended(groupId: string, seq: number): void;
}
