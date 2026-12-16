import { and, eq, inArray, sql } from 'drizzle-orm';
import { tokenHashesEqual } from '../auth/token';
import type { LimitsConfig } from '../config';
import { STREAM_MAX_QUEUED_CHUNKS, STREAM_POLL_CHUNK } from '../constants';
import type { Database } from '../db/client';
import { groups, pinGrants } from '../db/schema/index';
import { safeErrorLabel } from '../security/safe-error';
import type { HeadListener } from './head-listener';

/**
 * Live update streams (D08). One hub for each API process holds every open stream.
 *
 * | Rule | How |
 * |---|---|
 * | No data on the stream | It sends the head seq only. Devices pull the events, so the pull route stays the one place that returns data and checks auth and limits. |
 * | New heads | One shared LISTEN connection (`HeadListener`). While it is down, or when there is none, a timer reads the heads of the open groups. |
 * | Revocation | On every notice and every `recheckMs`, each group row is read again with the grants its streams showed. A stream whose token or grant no longer opens the group is closed. A database error closes the streams of that group (fail closed). While no notice can be heard, the poll also reads the token hash, the PIN hash, the delete mark, and the newest grant ID, and checks a group at once when one of them changed (M3 security review, S9). |
 * | Caps | Streams for each group, each IP key, each IP key inside one group, and the process. Over a cap, `open` refuses and the route answers 429. One IP key cannot fill a group alone (S7). |
 * | Memory | A stream is a small record and its queue. A client that does not read is closed after `STREAM_MAX_QUEUED_CHUNKS`. Everything is dropped when the stream ends. Timers run only while a stream is open. |
 */

/** Hub settings in milliseconds, from the `stream` section of config/limits.json. */
export interface StreamSettings {
  maxPerGroup: number;
  maxPerIp: number;
  /** Streams of one group from one IP key (M3 security review, S7). */
  maxPerIpPerGroup: number;
  maxPerInstance: number;
  heartbeatMs: number;
  recheckMs: number;
  pollMs: number;
  retryMs: number;
  maxLifetimeMs: number;
}

/** Converts the `stream` limits to hub settings. */
export function streamSettings(limits: LimitsConfig['stream']): StreamSettings {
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

/** Credentials a stream was opened with, as hashes. Checked again while the stream is open. */
interface StreamCredentials {
  tokenHash: Uint8Array;
  /** Hash of the PIN grant of the request, or null when the group had no PIN. */
  grantHash: Uint8Array | null;
}

/** What `open` needs. */
interface StreamOpenInput {
  groupId: string;
  /** Rate limit key of the client IP. Used as a map key only. */
  ipKey: string;
  credentials: StreamCredentials;
  /** Head seq seen at auth. Sent as the first notice. */
  headSeq: number;
  /** Aborted when the client goes away. */
  signal?: AbortSignal;
}

/** Why `open` refused. `ip` covers both the IP cap and the cap of one IP key in one group. */
type StreamRefusal = 'instance' | 'ip' | 'group' | 'closing';

/** Result of `open`. */
type StreamOpenResult =
  { ok: true; body: ReadableStream<Uint8Array> } | { ok: false; reason: StreamRefusal };

/** Counts for tests and health checks. */
interface StreamHubStats {
  streams: number;
  groups: number;
  ips: number;
  /** Timers running now. 0 when no stream is open. */
  timers: number;
  /** True when the shared listener hears notices. */
  listening: boolean;
}

/** The stream hub of one API process. */
export interface StreamHub {
  /** Opens a stream, or refuses when a cap is reached. */
  open(input: StreamOpenInput): StreamOpenResult;
  /** A notice from the listener: the group has a new head or new credentials. */
  notify(groupId: string, seq: number): void;
  /**
   * A push in this process stored events. Acts as a notice only while the listener cannot hear
   * one (no listener, or its connection is down), so the same push is not checked twice.
   */
  appended(groupId: string, seq: number): void;
  stats(): StreamHubStats;
  /** Closes every stream, stops the timers and the listener. For shutdown. */
  close(): Promise<void>;
}

/** Options of `createStreamHub`. */
export interface StreamHubOptions {
  db: Database;
  settings: StreamSettings;
  /** Shared notice source. Without one, the hub polls every `pollMs` while streams are open. */
  listener?: HeadListener;
  now?: () => number;
  /** Called with a safe label (error class and SQLSTATE) when a check fails. */
  onError?: (label: string) => void;
}

interface Subscriber {
  groupId: string;
  ipKey: string;
  tokenHash: Uint8Array;
  grantHash: Uint8Array | null;
  /** Last head seq sent. */
  sent: number;
  /** Time after which the stream is closed (max lifetime). */
  until: number;
  controller: ReadableStreamDefaultController<Uint8Array> | null;
  done: boolean;
  detach: () => void;
}

/**
 * What the last check read of the credentials of a group. The poll compares it with the row, so
 * a rotation, a PIN change, a dropped grant, or a delete is checked at once while no notice can be
 * heard (S9). Null until the first check.
 */
interface SeenCredentials {
  tokenHash: Uint8Array;
  pinHash: string | null;
  /** Newest grant ID of the group. An unlock at the cap drops the oldest grant and adds one. */
  grantMark: string | null;
}

/** What a check reads of a group row. */
interface StreamGroupRow {
  headSeq: number;
  tokenHash: Uint8Array;
  pinHash: string | null;
  grantMark: string | null;
}

/** A stream stays open while its token, and for a PIN group its grant, still open the group. */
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
  /** Streams of the group for each IP key (S7). */
  byIp: Map<string, number>;
  /** Highest head seq known for the group. */
  head: number;
  seen: SeenCredentials | null;
  /** A check runs now. */
  busy: boolean;
  /** Another notice came during the check: check once more. */
  again: boolean;
}

const encoder = new TextEncoder();
/** Heartbeat: an SSE comment line. Clients ignore it; proxies see traffic. */
const PING = encoder.encode(':\n\n');

/** The first block of a stream: the retry hint and the heartbeat interval. No group data. */
function hello(settings: StreamSettings): Uint8Array {
  const seconds = Math.round(settings.heartbeatMs / 1000);
  return encoder.encode(
    `retry: ${settings.retryMs}\nevent: ready\ndata: {"heartbeat_seconds":${seconds}}\n\n`,
  );
}

/** The one notice: the head seq of the group. */
function head(seq: number): Uint8Array {
  return encoder.encode(`event: head\ndata: {"seq":${seq}}\n\n`);
}

/**
 * The newest grant ID of the group row being read, as text, or null when it has no grant. Text
 * keeps the bigint exact and compares with `!==`. It uses the `(group_id, id)` index. The outer
 * column is named in full: drizzle leaves the table name out of a one-table select, and a bare
 * `id` would mean the grant ID inside the subquery.
 */
function grantMark() {
  return sql<
    string | null
  >`(select max(g.id)::text from pin_grants g where g.group_id = "groups"."id")`;
}

/** Builds the hub. Call `close()` on shutdown. */
export function createStreamHub(options: StreamHubOptions): StreamHub {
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

  function remove(sub: Subscriber): void {
    if (sub.done) return;
    sub.done = true;
    sub.detach();
    const entry = byGroup.get(sub.groupId);
    if (entry !== undefined) {
      entry.subs.delete(sub);
      const inGroup = (entry.byIp.get(sub.ipKey) ?? 1) - 1;
      if (inGroup <= 0) entry.byIp.delete(sub.ipKey);
      else entry.byIp.set(sub.ipKey, inGroup);
      if (entry.subs.size === 0) byGroup.delete(sub.groupId);
    }
    const n = (byIp.get(sub.ipKey) ?? 1) - 1;
    if (n <= 0) byIp.delete(sub.ipKey);
    else byIp.set(sub.ipKey, n);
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
    // A client that stops reading must not grow the queue without end.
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

  /** The live group row for its streams, or undefined when the group is gone or deleted. */
  async function readStreamGroup(groupId: string): Promise<StreamGroupRow | undefined> {
    const [found] = await db
      .select({
        headSeq: groups.headSeq,
        tokenHash: groups.tokenHash,
        pinHash: groups.pinHash,
        deletedAt: groups.deletedAt,
        grantMark: grantMark(),
      })
      .from(groups)
      .where(eq(groups.id, groupId))
      .limit(1);
    // A group marked deleted (D27, O3) is gone for its streams: they close at once.
    return found === undefined || found.deletedAt !== null ? undefined : found;
  }

  /** The grants the streams of a PIN group showed that are still stored. */
  async function liveGrants(groupId: string, entry: GroupEntry): Promise<Uint8Array[]> {
    const shown = [...entry.subs].flatMap((s) => (s.grantHash === null ? [] : [s.grantHash]));
    if (shown.length === 0) return [];
    const found = await db
      .select({ grantHash: pinGrants.grantHash })
      .from(pinGrants)
      .where(and(eq(pinGrants.groupId, groupId), inArray(pinGrants.grantHash, shown)));
    return found.map((g) => g.grantHash);
  }

  /** Reads the group row and the grants its streams showed. Closes what fails; sends new heads. */
  async function check(groupId: string, entry: GroupEntry): Promise<void> {
    let row: StreamGroupRow | undefined;
    let grants: Uint8Array[] = [];
    try {
      row = await readStreamGroup(groupId);
      if (row !== undefined && row.pinHash !== null) grants = await liveGrants(groupId, entry);
    } catch (err) {
      // Fail closed: a stream that cannot be checked is closed. The device pulls and reconnects.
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

  /** Checks a group now. Notices that come during a check fold into one more check. */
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

  /**
   * Reads the head and the credentials of every open group, in chunks. Used while no notice can
   * be heard. A group whose head moved or whose credentials changed is checked in full (S9), so a
   * rotation or a PIN change closes its streams within `pollMs`, not only at the next recheck.
   */
  async function poll(): Promise<void> {
    if (polling) return;
    polling = true;
    try {
      const ids = [...byGroup.keys()];
      for (let i = 0; i < ids.length; i += STREAM_POLL_CHUNK) {
        const chunk = ids.slice(i, i + STREAM_POLL_CHUNK);
        const rows = await db
          .select({
            id: groups.id,
            headSeq: groups.headSeq,
            tokenHash: groups.tokenHash,
            pinHash: groups.pinHash,
            deletedAt: groups.deletedAt,
            grantMark: grantMark(),
          })
          .from(groups)
          .where(inArray(groups.id, chunk));
        const byId = new Map(rows.map((r) => [r.id, r]));
        for (const id of chunk) {
          const entry = byGroup.get(id);
          if (entry === undefined) continue;
          const r = byId.get(id);
          // A missing row is a purged group: the check closes its streams.
          const changed =
            r === undefined ||
            r.deletedAt !== null ||
            r.headSeq > entry.head ||
            entry.seen === null ||
            !tokenHashesEqual(r.tokenHash, entry.seen.tokenHash) ||
            r.pinHash !== entry.seen.pinHash ||
            r.grantMark !== entry.seen.grantMark;
          if (changed) void refresh(id);
        }
      }
    } catch (err) {
      fail(err);
    } finally {
      polling = false;
    }
  }

  /** Checks every open group, one at a time, so the database sees one query at a time. */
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
        // The device opens a new stream, which goes through the full auth again.
        if (t >= sub.until) remove(sub);
        else send(sub, PING);
      }
    }
  }

  function setPoll(): void {
    const want = total > 0 && !listening && !closing;
    if (want && pollTimer === undefined) {
      pollTimer = setInterval(() => void poll(), settings.pollMs);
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
      recheckTimer = setInterval(() => void recheckAll(), settings.recheckMs);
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
    void refresh(groupId);
  }

  options.listener?.start({
    onNotice: (groupId) => notify(groupId),
    onReady: (ready) => {
      const was = listening;
      listening = ready;
      setPoll();
      // Notices sent while the connection was down are lost: read the heads once.
      if (ready && !was && total > 0) void poll();
    },
  });

  return {
    open(input) {
      if (closing) return { ok: false, reason: 'closing' };
      if (total >= settings.maxPerInstance) return { ok: false, reason: 'instance' };
      if ((byIp.get(input.ipKey) ?? 0) >= settings.maxPerIp) return { ok: false, reason: 'ip' };
      const existing = byGroup.get(input.groupId);
      if ((existing?.subs.size ?? 0) >= settings.maxPerGroup) return { ok: false, reason: 'group' };
      // One IP key holds only a share of a group, so a link holder alone cannot fill it (S7).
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
      entry.byIp.set(input.ipKey, (entry.byIp.get(input.ipKey) ?? 0) + 1);
      entry.head = Math.max(entry.head, input.headSeq);
      byGroup.set(input.groupId, entry);
      byIp.set(input.ipKey, (byIp.get(input.ipKey) ?? 0) + 1);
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
      // A notice between the auth read and this point was not heard by this stream: check now.
      void refresh(input.groupId);
      return { ok: true, body };
    },
    notify(groupId) {
      notify(groupId);
    },
    appended(groupId) {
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
