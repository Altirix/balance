import { describe, expect, it } from 'vitest';
import {
  readEventStream,
  SSE_MAX_BLOCK_CHARS,
  SseFormatError,
  type StreamMessage,
} from '../src/api/sse';

function body(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
      controller.close();
    },
  });
}

async function read(chunks: readonly string[]): Promise<StreamMessage[]> {
  const out: StreamMessage[] = [];
  for await (const message of readEventStream(body(chunks))) out.push(message);
  return out;
}

describe('event stream block limit (0.6 security review)', () => {
  it('refuses an over-long block that arrives whole in one chunk', async () => {
    const huge = `event: head\ndata: {"seq":1,"pad":"${'x'.repeat(SSE_MAX_BLOCK_CHARS)}"}\n\n`;

    await expect(read([huge])).rejects.toThrow(SseFormatError);
  });

  it('still reads a block at the limit, and many blocks in one chunk', async () => {
    const pad = ': ' + 'x'.repeat(SSE_MAX_BLOCK_CHARS - 2);
    const heads = Array.from({ length: 500 }, (_, i) => `event: head\ndata: {"seq":${i + 1}}\n\n`);

    const messages = await read([`${pad}\n\n${heads.join('')}`]);

    expect(messages).toHaveLength(501);
    expect(messages.at(-1)).toEqual({ type: 'head', seq: 500 });
  });
});
