import { ApiError, groupAuth } from '../api/client';
import type { StreamMessage } from '../api/stream';
import type { BalanceDb } from '../db/schema';
import {
  STREAM_CONNECT_TIMEOUT_MS,
  STREAM_IDLE_GRACE_MS,
  STREAM_RETRY_DEFAULT_MS,
  STREAM_STABLE_MS,
} from './constants';
import { backoffDelay } from './backoff';

/**
 * Opens the live update stream of a group (D08). The API client's `openGroupStream` fits. The
 * messages end when the server closes the stream and throw when it breaks or `signal` aborts.
 */
export type StreamFn = (
  groupId: string,
  auth: { token: string; grant: string | null },
  signal: AbortSignal,
) => Promise<AsyncIterable<StreamMessage>>;

/** A timer slot that holds at most one pending timeout. */
export function timerSlot() {
  let id: ReturnType<typeof setTimeout> | undefined;
  return {
    get armed() {
      return id !== undefined;
    },
    set(delay: number, run: () => void) {
      clearTimeout(id);
      id = setTimeout(() => {
        id = undefined;
        run();
      }, delay);
    },
    clear() {
      clearTimeout(id);
      id = undefined;
    },
  };
}

/** What the live stream needs from its sync engine. */
export interface StreamHost {
  groupId: string;
  db: BalanceDb;
  open: StreamFn;
  now: () => number;
  random: () => number;
  /** The stream is wanted: sync runs, the tab is visible, the device is online, with access. */
  wanted: () => boolean;
  stopped: () => boolean;
  /** The run in flight or the follow-up run, or null. */
  busy: () => Promise<unknown> | null;
  /** Runs a pull now; true when the run ended well. */
  pull: () => Promise<boolean>;
  /** Asks for a pull soon. */
  requestPull: () => void;
  /** The stream opened or ended. */
  setLive: (live: boolean) => void;
  isLive: () => boolean;
  /** The pull timer runs while no stream is open: check it again. */
  setPeriodic: () => void;
}

/** The live stream of one sync engine (D08): `update` opens or closes it, `close` ends it. */
export interface LiveStream {
  update(): void;
  close(): void;
}

/** The live stream of one engine. `conn` is the connection now open or opening. */
export function createLiveStream(host: StreamHost): LiveStream {
  const reconnectTimer = timerSlot();
  // `closed` marks a connection this engine ended itself.
  let conn: { abort: AbortController; closed: boolean } | null = null;
  /** Streams in a row that failed or ended before `STREAM_STABLE_MS`. */
  let streamFailures = 0;
  /** Highest head seq the open stream announced. */
  let noticeHead = 0;
  /** A pull for stream notices is planned or running. */
  let noticeRunning = false;

  const cursor = async () => (await host.db.groups.get(host.groupId))?.cursor_seq;

  /**
   * Pulls once for a burst of head notices. It waits for the run in flight, which may already
   * pull to that head, and pulls only while the cursor is below the newest notice.
   */
  async function pullForNotices(): Promise<void> {
    for (;;) {
      for (let busy = host.busy(); busy !== null; busy = host.busy()) {
        await busy.catch(() => 'failed');
      }
      const before = await cursor();
      if (host.stopped() || before === undefined || before >= noticeHead) return;
      const wanted = noticeHead;
      // A failed run retries with backoff. A new notice starts again.
      if (!(await host.pull().catch(() => false))) return;
      if (((await cursor()) ?? 0) < wanted) return;
    }
  }

  function onHead(seq: number): void {
    if (seq <= noticeHead) return;
    noticeHead = seq;
    if (noticeRunning) return;
    noticeRunning = true;
    pullForNotices()
      // A pull that fails was counted by its run; the next notice tries again.
      .catch(() => undefined)
      .finally(() => {
        noticeRunning = false;
      });
  }

  function close(): void {
    reconnectTimer.clear();
    if (conn !== null) {
      conn.closed = true;
      conn.abort.abort();
      conn = null;
    }
    if (host.isLive()) host.setLive(false);
  }

  function update(): void {
    if (!host.wanted()) {
      close();
      host.setPeriodic();
    } else if (conn === null && !reconnectTimer.armed) {
      // `connect` catches every failure of the stream and plans the next connection.
      connect().catch(() => undefined);
    }
  }

  /**
   * One stream connection. It pulls on each new head. When it ends or fails it plans the next
   * connection: after the server retry hint, with backoff when streams keep failing, and after
   * `Retry-After` for a 429. A stream that ended, or a 401, 403 or 410, also starts a pull: the
   * pull catches up and finds out why.
   */
  async function connect(): Promise<void> {
    const me = { abort: new AbortController(), closed: false };
    conn = me;
    let openedAt: number | null = null;
    let retryMs = STREAM_RETRY_DEFAULT_MS;
    let refusal: ApiError | null = null;
    // No block in time: the connection is dead even if the socket looks open.
    const watchdog = timerSlot();
    const arm = (ms: number) => watchdog.set(ms, () => me.abort.abort());
    let idleMs = STREAM_CONNECT_TIMEOUT_MS;
    arm(idleMs);
    const onMessage = (m: StreamMessage) => {
      if (m.type === 'ready') {
        openedAt = host.now();
        retryMs = m.retryMs ?? retryMs;
        if (m.heartbeatMs !== null) idleMs = m.heartbeatMs * 2 + STREAM_IDLE_GRACE_MS;
        noticeHead = 0;
        host.setLive(true);
        host.setPeriodic();
        // Open again after failed streams: the server may be back, so send what waits now.
        if (streamFailures > 0) host.requestPull();
      } else if (m.type === 'head') {
        onHead(m.seq);
      }
      arm(idleMs);
    };
    try {
      const group = await host.db.groups.get(host.groupId);
      const messages =
        group === undefined || me.closed
          ? []
          : await host.open(host.groupId, groupAuth(group), me.abort.signal);
      for await (const m of messages) {
        if (me.closed) break;
        onMessage(m);
      }
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'http') refusal = err;
    } finally {
      watchdog.clear();
      if (conn === me) conn = null;
    }
    if (me.closed || host.stopped()) return;
    me.abort.abort();
    host.setLive(false);
    host.setPeriodic();
    const lived = openedAt === null ? 0 : host.now() - openedAt;
    streamFailures = lived >= STREAM_STABLE_MS ? 0 : streamFailures + 1;
    // Not after a plain network failure before the stream opened: the pull would fail as well.
    if (openedAt !== null || [401, 403, 410].includes(refusal?.status ?? 0)) host.requestPull();
    const wait = Math.max(
      retryMs,
      (refusal?.retryAfterSeconds ?? 0) * 1000,
      streamFailures > 0 ? backoffDelay(streamFailures, host.random) : 0,
    );
    reconnectTimer.set(wait, update);
  }

  return { update, close };
}
