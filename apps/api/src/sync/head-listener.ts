import pg from 'pg';
import { HEAD_NOTIFY_CHANNEL, parseHeadNotice } from '../db/head-notify';
import { safeErrorLabel } from '../security/safe-error';

interface HeadListenerHandlers {
  /** A group has a new head, or its credentials changed. */
  onNotice(groupId: string, seq: number): void;
  /**
   * The listener can (true) or cannot (false) hear notices now. While false the stream hub polls
   * the heads of its groups instead.
   */
  onReady(ready: boolean): void;
}

/**
 * Source of "new head" notices for the stream hub. Production uses one shared Postgres
 * connection with LISTEN for each API process (`createPgHeadListener`), never one for each
 * stream. Tests may use the LISTEN of PGlite, or no listener: then the hub polls.
 */
export interface HeadListener {
  start(handlers: HeadListenerHandlers): void;
  stop(): Promise<void>;
}

/** First and longest wait before the listener connects again, in milliseconds. */
const LISTEN_RETRY_MIN_MS = 1_000;
const LISTEN_RETRY_MAX_MS = 30_000;

export interface PgHeadListenerOptions {
  connectionString: string;
  /** Called with a safe label only (error class and SQLSTATE), never a message. */
  onError?: (label: string) => void;
  makeClient?: (connectionString: string) => pg.Client;
}

/**
 * One dedicated node-postgres connection that runs `LISTEN balance_group_head`. When it fails it
 * reports not ready (the hub polls meanwhile) and connects again with a growing wait.
 */
export function createPgHeadListener(options: PgHeadListenerOptions): HeadListener {
  const make = options.makeClient ?? ((cs: string) => new pg.Client({ connectionString: cs }));
  let handlers: HeadListenerHandlers | null = null;
  let client: pg.Client | null = null;
  let stopped = false;
  let wait = LISTEN_RETRY_MIN_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Connects in the background. `connect` handles its own failures; this is the last guard. */
  const connectSoon = (): void => {
    connect().catch((err: unknown) => options.onError?.(safeErrorLabel(err)));
  };

  const later = () => {
    if (stopped || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      connectSoon();
    }, wait);
    timer.unref();
    wait = Math.min(wait * 2, LISTEN_RETRY_MAX_MS);
  };

  const drop = (c: pg.Client, err?: unknown) => {
    if (client !== c) return;
    client = null;
    handlers?.onReady(false);
    if (err !== undefined) options.onError?.(safeErrorLabel(err));
    c.removeAllListeners('notification');
    c.end().catch(() => {});
    later();
  };

  async function connect(): Promise<void> {
    if (stopped || client !== null) return;
    const c = make(options.connectionString);
    client = c;
    c.on('error', (err) => drop(c, err));
    c.on('end', () => drop(c));
    c.on('notification', (msg) => {
      if (msg.channel !== HEAD_NOTIFY_CHANNEL) return;
      const notice = parseHeadNotice(msg.payload);
      if (notice !== null) handlers?.onNotice(notice.groupId, notice.seq);
    });
    try {
      await c.connect();
      // The channel name is a fixed constant, so it is safe to put in the statement.
      await c.query(`LISTEN ${HEAD_NOTIFY_CHANNEL}`);
      if (client !== c || stopped) return;
      wait = LISTEN_RETRY_MIN_MS;
      handlers?.onReady(true);
    } catch (err) {
      drop(c, err);
    }
  }

  return {
    start(h) {
      handlers = h;
      h.onReady(false);
      connectSoon();
    },
    async stop() {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      const c = client;
      client = null;
      if (c !== null) await c.end().catch(() => {});
    },
  };
}

/** Anything with a `listen` like PGlite: calls `cb` with each payload, resolves to an unsubscribe. */
export interface ListenSource {
  listen(channel: string, cb: (payload: string) => void): Promise<() => Promise<void>>;
}

/**
 * A head listener on a source that already holds a connection, such as PGlite in tests and in the
 * end-to-end harness. Ready once the LISTEN is in place.
 */
export function createSourceHeadListener(source: ListenSource): HeadListener {
  let unsubscribe: (() => Promise<void>) | null = null;
  let stopped = false;
  return {
    start(handlers) {
      handlers.onReady(false);
      source
        .listen(HEAD_NOTIFY_CHANNEL, (payload) => {
          const notice = parseHeadNotice(payload);
          if (notice !== null) handlers.onNotice(notice.groupId, notice.seq);
        })
        .then(
          async (off) => {
            if (stopped) return off();
            unsubscribe = off;
            handlers.onReady(true);
          },
          () => handlers.onReady(false),
        );
    },
    async stop() {
      stopped = true;
      const off = unsubscribe;
      unsubscribe = null;
      if (off !== null) await off();
    },
  };
}
