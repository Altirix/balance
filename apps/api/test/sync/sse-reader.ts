/** One block of a Server-Sent Events stream. */
export interface SseFrame {
  event: string | null;
  data: string | null;
  retry: number | null;
  /** True for a block of comment lines only (a heartbeat). */
  comment: boolean;
}

/** Thrown when no block arrives in time. */
export class SseTimeout extends Error {
  constructor() {
    super('No stream block in time');
    this.name = 'SseTimeout';
  }
}

function parse(block: string): SseFrame {
  const frame: SseFrame = { event: null, data: null, retry: null, comment: true };
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue;
    frame.comment = false;
    const at = line.indexOf(':');
    const field = at < 0 ? line : line.slice(0, at);
    const value = at < 0 ? '' : line.slice(at + 1).replace(/^ /, '');
    if (field === 'event') frame.event = value;
    else if (field === 'data') frame.data = frame.data === null ? value : `${frame.data}\n${value}`;
    else if (field === 'retry') frame.retry = Number(value);
  }
  return frame;
}

/** Reads a stream response block by block, with a timeout for each read. */
export class SseReader {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly decoder = new TextDecoder();
  private buffer = '';
  private pending: ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']> | null = null;
  /** Every block read so far. */
  readonly frames: SseFrame[] = [];

  constructor(res: Response) {
    if (res.body === null) throw new Error('response has no body');
    this.reader = res.body.getReader();
  }

  /** The next block, or 'end' when the server closed the stream. */
  async next(timeoutMs = 3_000): Promise<SseFrame | 'end'> {
    for (;;) {
      const i = this.buffer.indexOf('\n\n');
      if (i >= 0) {
        const frame = parse(this.buffer.slice(0, i));
        this.buffer = this.buffer.slice(i + 2);
        this.frames.push(frame);
        return frame;
      }
      this.pending ??= this.reader.read();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new SseTimeout()), timeoutMs);
      });
      try {
        const r = await Promise.race([this.pending, timeout]);
        this.pending = null;
        if (r.done) return 'end';
        this.buffer += this.decoder.decode(r.value, { stream: true });
      } finally {
        clearTimeout(timer);
      }
    }
  }

  /** The seq of the next `head` block. Skips heartbeats and `ready`. */
  async nextHead(timeoutMs = 3_000): Promise<number> {
    for (;;) {
      const frame = await this.next(timeoutMs);
      if (frame === 'end') throw new Error('stream ended before a head notice');
      if (frame.event === 'head') return (JSON.parse(frame.data ?? '{}') as { seq: number }).seq;
    }
  }

  /** Resolves when the server closes the stream. Skips other blocks. */
  async ended(timeoutMs = 3_000): Promise<void> {
    for (;;) if ((await this.next(timeoutMs)) === 'end') return;
  }

  /** Closes the stream from the client side. */
  async cancel(): Promise<void> {
    await this.reader.cancel().catch(() => {});
  }
}
