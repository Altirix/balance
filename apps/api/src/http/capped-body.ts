/*
 * Reads a request body up to a byte limit. Shared by the attachment upload and the receipt scan.
 */

/** How a capped body read ended. */
export type BodyRead =
  | { kind: 'ok'; bytes: Uint8Array }
  /** More than `max` bytes arrived. */
  | { kind: 'too_large' }
  /** The deadline passed before the body ended. */
  | { kind: 'timeout' };

/**
 * The `Content-Length` of a request as a number, or null when it is missing or not a plain count.
 * A hint for an early refusal and for `readCapped`, never the control.
 */
export function announcedLength(header: string | undefined): number | null {
  return header === undefined || !/^\d{1,16}$/.test(header) ? null : Number(header);
}

/** Copies chunks into one array of `total` bytes. */
function joinChunks(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * Collects body chunks: into one array of the announced size while they fit, then in a chunk
 * list when the body turns out longer.
 */
class BodyBuffer {
  private fixed: Uint8Array | null;
  private readonly chunks: Uint8Array[] = [];
  total = 0;

  constructor(expected: number | null) {
    this.fixed = expected === null ? null : new Uint8Array(expected);
  }

  add(value: Uint8Array): void {
    const at = this.total;
    this.total += value.byteLength;
    if (this.fixed !== null && this.total <= this.fixed.length) {
      this.fixed.set(value, at);
      return;
    }
    if (this.fixed !== null) {
      // Longer than announced: keep what arrived and go on with the chunk list.
      this.chunks.push(this.fixed.subarray(0, at));
      this.fixed = null;
    }
    this.chunks.push(value);
  }

  bytes(): Uint8Array {
    const { fixed, total } = this;
    if (fixed === null) return joinChunks(this.chunks, total);
    return total === fixed.length ? fixed : fixed.slice(0, total);
  }
}

/**
 * Reads a request body up to `max` bytes, chunk by chunk. It stops and cancels the stream at the
 * first byte over the limit, so memory use is bounded by `max` plus one chunk, whatever the
 * `Content-Length` says or whether there is one. It also cancels the stream when `deadlineMs`
 * passes (S1), so a stalled body cannot hold its slot until the server request timeout.
 *
 * `expected` is the `Content-Length` when it is present and at most `max`. The bytes then go
 * straight into one array of that size, so there is no second copy at the end (S1). It is a hint
 * only: a body that turns out longer falls back to the chunk list, and a shorter one is cut.
 */
export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  max: number,
  deadlineMs: number,
  expected: number | null,
): Promise<BodyRead> {
  if (body === null) return { kind: 'ok', bytes: new Uint8Array(0) };
  const reader = body.getReader();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    // Cancelling ends the pending read with `done`, so the loop below stops at once.
    void reader.cancel().catch(() => undefined);
  }, deadlineMs);
  try {
    const buffer = new BodyBuffer(expected);
    for (;;) {
      const { done, value } = await reader.read();
      if (timedOut) return { kind: 'timeout' };
      if (done) break;
      if (buffer.total + value.byteLength > max) {
        await reader.cancel().catch(() => undefined);
        return { kind: 'too_large' };
      }
      buffer.add(value);
    }
    return { kind: 'ok', bytes: buffer.bytes() };
  } finally {
    clearTimeout(timer);
  }
}
