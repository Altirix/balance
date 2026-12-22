import { isRecord } from '@balance/core';

/** Most characters of one block, whole or unfinished: a longer one means a broken stream. */
export const SSE_MAX_BLOCK_CHARS = 16_384;

/**
 * One message of the group stream (D08); it never carries event data. `ready` comes first; `ping`
 * is a heartbeat or an unknown block, a sign of life only.
 */
export type StreamMessage =
  | { type: 'ready'; heartbeatMs: number | null; retryMs: number | null }
  | { type: 'head'; seq: number }
  | { type: 'ping' };

export class SseFormatError extends Error {
  constructor() {
    super('Invalid event stream');
    this.name = 'SseFormatError';
  }
}

function count(value: unknown, max: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
    ? value
    : null;
}

function readJson(data: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(data);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

interface BlockFields {
  event: string;
  data: string | null;
  retry: number | null;
}

function addLine(fields: BlockFields, line: string): void {
  if (line === '' || line.startsWith(':')) return;
  const at = line.indexOf(':');
  const field = at < 0 ? line : line.slice(0, at);
  const value = at < 0 ? '' : line.slice(at + 1).replace(/^ /, '');
  if (field === 'event') fields.event = value;
  else if (field === 'data')
    fields.data = fields.data === null ? value : `${fields.data}\n${value}`;
  else if (field === 'retry' && /^\d{1,9}$/.test(value)) fields.retry = Number(value);
}

export function parseBlock(block: string): StreamMessage {
  const fields: BlockFields = { event: 'message', data: null, retry: null };
  for (const line of block.split('\n')) addLine(fields, line);
  const json = fields.data === null ? null : readJson(fields.data);
  if (fields.event === 'head') {
    const seq = count(json?.seq, Number.MAX_SAFE_INTEGER);
    if (seq === null) throw new SseFormatError();
    return { type: 'head', seq };
  }
  if (fields.event === 'ready') {
    const seconds = count(json?.heartbeat_seconds, 3_600);
    const heartbeatMs = seconds === null ? null : seconds * 1000;
    return { type: 'ready', heartbeatMs, retryMs: fields.retry };
  }
  return { type: 'ping' };
}

/** Server-Sent Events, block by block, with any line ends and blocks split across chunks. */
export async function* readEventStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<StreamMessage, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  // A `\r` at the end of a chunk may be the first half of `\r\n`: keep it for the next chunk.
  let carry = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      let text = carry + (done ? '' : decoder.decode(value, { stream: true }));
      carry = !done && text.endsWith('\r') ? '\r' : '';
      if (carry !== '') text = text.slice(0, -1);
      buffer += text.replace(/\r\n?/g, '\n');
      let start = 0;
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n', start)) {
        if (end - start > SSE_MAX_BLOCK_CHARS) throw new SseFormatError();
        const block = buffer.slice(start, end);
        start = end + 2;
        yield parseBlock(block);
      }
      buffer = buffer.slice(start);
      if (done) return;
      if (buffer.length > SSE_MAX_BLOCK_CHARS) throw new SseFormatError();
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
