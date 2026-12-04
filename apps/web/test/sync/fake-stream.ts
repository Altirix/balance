import { ApiError } from '../../src/api/client';
import type { StreamMessage } from '../../src/api/stream';
import type { StreamFn } from '../../src/sync/engine';

/** What the fake does with the next stream open. */
export type StreamAction =
  | 'ok'
  /** No answer. */
  | 'offline'
  | { status: number; code?: string; retryAfter?: number };

/** One open stream: the test pushes messages and ends or breaks it. */
export class FakeChannel implements AsyncIterable<StreamMessage> {
  readonly signal: AbortSignal;
  readonly auth: { token: string; grant: string | null };
  private readonly queue: StreamMessage[] = [];
  private wake: (() => void) | null = null;
  private state: 'open' | 'ended' | 'broken' = 'open';

  constructor(signal: AbortSignal, auth: { token: string; grant: string | null }) {
    this.signal = signal;
    this.auth = auth;
    signal.addEventListener('abort', () => this.finish('broken'), { once: true });
  }

  /** Sends a head notice. */
  head(seq: number): void {
    this.push({ type: 'head', seq });
  }

  push(m: StreamMessage): void {
    this.queue.push(m);
    this.wake?.();
  }

  /** The server closes the stream. */
  end(): void {
    this.finish('ended');
  }

  /** The connection breaks. */
  break(): void {
    this.finish('broken');
  }

  private finish(how: 'ended' | 'broken'): void {
    if (this.state !== 'open') return;
    this.state = how;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<StreamMessage> {
    for (;;) {
      const m = this.queue.shift();
      if (m !== undefined) {
        yield m;
        continue;
      }
      if (this.state === 'ended') return;
      if (this.state === 'broken') throw new TypeError('network error');
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = null;
    }
  }
}

/** A scripted stream server for engine tests. */
export class FakeStream {
  /** Every open, in order. Refused opens have no channel. */
  readonly opens: { at: number; channel: FakeChannel | null }[] = [];
  script: StreamAction[] = [];
  /** Retry hint of the `ready` block. */
  retryMs = 20;

  /** The newest open channel. */
  get current(): FakeChannel | null {
    return this.opens.at(-1)?.channel ?? null;
  }

  fn: StreamFn = (_groupId, auth, signal) => {
    const action = this.script.shift() ?? 'ok';
    if (action === 'offline') {
      this.opens.push({ at: Date.now(), channel: null });
      return Promise.reject(new ApiError('network', 0, 'network'));
    }
    if (action !== 'ok') {
      this.opens.push({ at: Date.now(), channel: null });
      return Promise.reject(
        new ApiError('http', action.status, action.code ?? 'unauthorized', action.retryAfter),
      );
    }
    const channel = new FakeChannel(signal, auth);
    this.opens.push({ at: Date.now(), channel });
    channel.push({ type: 'ready', heartbeatMs: 25_000, retryMs: this.retryMs });
    return Promise.resolve(channel);
  };
}

/** Waits until `check` is true. */
export async function until(check: () => boolean | Promise<boolean>, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A window stand-in with `online`, `offline` and `visibilitychange` events. */
export function fakeWindow(): {
  target: Window;
  setVisible: (visible: boolean) => void;
  goOffline: () => void;
  goOnline: () => void;
  online: () => boolean;
} {
  const win = new EventTarget();
  const doc = new EventTarget() as EventTarget & { visibilityState: string };
  doc.visibilityState = 'visible';
  let online = true;
  Object.assign(win, { document: doc });
  return {
    target: win as unknown as Window,
    setVisible(visible) {
      doc.visibilityState = visible ? 'visible' : 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    goOffline() {
      online = false;
      win.dispatchEvent(new Event('offline'));
    },
    goOnline() {
      online = true;
      win.dispatchEvent(new Event('online'));
    },
    online: () => online,
  };
}
