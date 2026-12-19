export type BodyRead =
  { kind: 'ok'; bytes: Uint8Array<ArrayBuffer> } | { kind: 'too_large' } | { kind: 'timeout' };

/** A hint for an early refusal and for `readCapped`, never the control. */
export function announcedLength(header: string | undefined): number | null {
  return header === undefined || !/^\d{1,16}$/.test(header) ? null : Number(header);
}

function joinChunks(chunks: readonly Uint8Array[], total: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** At most `max` plus one chunk; total (S1) and first-byte (A7) deadlines cancel a stall. */
export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  max: number,
  deadlines?: { firstByteMs: number; totalMs: number },
  expected: number | null = null,
): Promise<BodyRead> {
  if (body === null) return { kind: 'ok', bytes: new Uint8Array(0) };
  const reader = body.getReader();
  let timedOut = false;
  const stop = () => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  };
  const timer = deadlines && setTimeout(stop, deadlines.totalMs);
  let firstByte = deadlines && setTimeout(stop, deadlines.firstByteMs);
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

/** A provider response (scan, worker rates): an announced length over `max` is refused unread. */
export async function readResponseCapped(response: Response, max: number): Promise<Buffer | null> {
  const announced = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(announced) && announced > max) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const read = await readCapped(response.body, max);
  return read.kind === 'ok'
    ? Buffer.from(read.bytes.buffer, read.bytes.byteOffset, read.bytes.byteLength)
    : null;
}
