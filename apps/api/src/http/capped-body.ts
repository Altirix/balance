/*
 * Reads a request body up to a byte limit. Shared by the attachment upload and the receipt scan.
 */

export type BodyRead =
  | { kind: 'ok'; bytes: Uint8Array<ArrayBuffer> }
  /** More than `max` bytes arrived. */
  | { kind: 'too_large' }
  /** The deadline passed before the body ended, or before its first byte. */
  | { kind: 'timeout' };

/** How long a body may take: to its first byte, and in all. */
interface BodyDeadlines {
  firstByteMs: number;
  totalMs: number;
}

/**
 * The `Content-Length` of a request as a number, or null when it is missing or not a plain count.
 * A hint for an early refusal and for `readCapped`, never the control.
 */
export function announcedLength(header: string | undefined): number | null {
  return header === undefined || !/^\d{1,16}$/.test(header) ? null : Number(header);
}

/** Copies chunks into one array of `total` bytes. */
function joinChunks(chunks: readonly Uint8Array[], total: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * Reads a request body up to `max` bytes, chunk by chunk. It stops and cancels the stream at the
 * first byte over the limit, so memory use is bounded by `max` plus one chunk, whatever the
 * `Content-Length` says or whether there is one. It also cancels the stream when the total deadline
 * passes (S1), so a stalled body cannot hold its slot until the server request timeout, and when
 * no byte came within the first-byte deadline: a client that sends headers and then nothing gives
 * its slot back in seconds (Fable review, A7).
 *
 * `expected` is the `Content-Length` when it is present and at most `max`. The bytes then go
 * straight into one array of that size, so there is no second copy at the end (S1). It is a hint
 * only: a body that turns out longer falls back to the chunk list, and a shorter one is cut.
 */
export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  max: number,
  deadlines: BodyDeadlines,
  expected: number | null,
): Promise<BodyRead> {
  if (body === null) return { kind: 'ok', bytes: new Uint8Array(0) };
  const reader = body.getReader();
  let timedOut = false;
  const stop = () => {
    timedOut = true;
    // Cancelling ends the pending read with `done`, so the loop below stops at once.
    void reader.cancel().catch(() => undefined);
  };
  const timer = setTimeout(stop, deadlines.totalMs);
  let firstByte: ReturnType<typeof setTimeout> | undefined = setTimeout(
    stop,
    deadlines.firstByteMs,
  );
  try {
    let fixed: Uint8Array<ArrayBuffer> | null = expected === null ? null : new Uint8Array(expected);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (timedOut) return { kind: 'timeout' };
      if (done) break;
      clearTimeout(firstByte);
      firstByte = undefined;
      const at = total;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        return { kind: 'too_large' };
      }
      if (fixed !== null && total <= fixed.length) {
        fixed.set(value, at);
        continue;
      }
      if (fixed !== null) {
        // Longer than announced: keep what arrived and go on with the chunk list.
        chunks.push(fixed.subarray(0, at));
        fixed = null;
      }
      chunks.push(value);
    }
    if (fixed !== null) {
      return { kind: 'ok', bytes: total === fixed.length ? fixed : fixed.slice(0, total) };
    }
    return { kind: 'ok', bytes: joinChunks(chunks, total) };
  } finally {
    clearTimeout(timer);
    clearTimeout(firstByte);
  }
}

/**
 * The body of a response from a provider, up to `max` bytes, or null when it is longer: a
 * `Content-Length` over `max` refuses it before any read, and the stream is cancelled at the first
 * byte over. Shared by the scan providers and the rate provider of the worker.
 */
export async function readResponseCapped(response: Response, max: number): Promise<Buffer | null> {
  const announced = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(announced) && announced > max) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (response.body === null) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const read: { readonly done: boolean; readonly value?: unknown } = await reader.read();
    if (read.done) break;
    const chunk = read.value;
    if (!(chunk instanceof Uint8Array)) throw new TypeError('A response body chunk is not bytes');
    total += chunk.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
