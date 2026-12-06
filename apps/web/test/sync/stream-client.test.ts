import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/api/client';
import {
  parseBlock,
  readEventStream,
  SSE_MAX_BLOCK_CHARS,
  SseFormatError,
  type StreamMessage,
} from '../../src/api/sse';
import { pwaOptions } from '../../pwa.config';

const actual = await vi.importActual<typeof import('../../src/api/stream')>('../../src/api/stream');

function body(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(enc.encode(chunk));
      c.close();
    },
  });
}

async function all(chunks: string[]): Promise<StreamMessage[]> {
  const out: StreamMessage[] = [];
  for await (const m of readEventStream(body(chunks))) out.push(m);
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('event stream parser', () => {
  it('reads ready, head, and heartbeat blocks, also split across chunks', async () => {
    const text =
      'retry: 3000\nevent: ready\ndata: {"heartbeat_seconds":25}\n\n' +
      'event: head\ndata: {"seq":12}\n\n:\n\nevent: head\ndata: {"seq":13}\n\n';
    const whole = await all([text]);
    expect(whole).toEqual([
      { type: 'ready', heartbeatMs: 25_000, retryMs: 3000 },
      { type: 'head', seq: 12 },
      { type: 'ping' },
      { type: 'head', seq: 13 },
    ]);
    // One character at a time gives the same messages.
    expect(await all([...text])).toEqual(whole);
  });

  it('accepts CRLF and CR line ends, also a CRLF split between chunks', async () => {
    expect(await all(['event: head\r\ndata: {"seq":4}\r', '\n\r\n'])).toEqual([
      { type: 'head', seq: 4 },
    ]);
    expect(await all(['event: head\rdata: {"seq":5}\r\r'])).toEqual([{ type: 'head', seq: 5 }]);
  });

  it('treats unknown events as a sign of life only', () => {
    expect(parseBlock('event: other\ndata: {"name":"x"}')).toEqual({ type: 'ping' });
    expect(parseBlock('data: hello')).toEqual({ type: 'ping' });
  });

  it('refuses a head without a valid seq, and a block that never ends', async () => {
    expect(() => parseBlock('event: head\ndata: {"seq":-1}')).toThrow(SseFormatError);
    expect(() => parseBlock('event: head\ndata: nope')).toThrow(SseFormatError);
    await expect(all(['data: ' + 'x'.repeat(SSE_MAX_BLOCK_CHARS + 1)])).rejects.toThrow(
      SseFormatError,
    );
  });
});

describe('openGroupStream', () => {
  it('sends the token and grant in headers only, never in the URL, and skips the HTTP cache', async () => {
    const fetchSpy = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () =>
        new Response(body(['event: head\ndata: {"seq":1}\n\n']), {
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const token = 'AAAAAAAAAAAAAAAAAAAAAA';
    const grant = 'BBBBBBBBBBBBBBBBBBBBBB';
    const messages = await actual.openGroupStream(
      'g-1',
      { token, grant },
      new AbortController().signal,
    );
    const got: StreamMessage[] = [];
    for await (const m of messages) got.push(m);
    expect(got).toEqual([{ type: 'head', seq: 1 }]);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe('/v1/groups/g-1/stream');
    expect(url).not.toContain(token);
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe(`Bearer ${token}`);
    expect(headers.get('X-Pin-Grant')).toBe(grant);
    expect(headers.get('Accept')).toBe('text/event-stream');
    expect(init?.cache).toBe('no-store');
  });

  it('throws typed errors: refusal with Retry-After, no answer, and a reply that is not a stream', async () => {
    const signal = new AbortController().signal;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'x' } }), {
            status: 429,
            headers: { 'Retry-After': '30', 'Content-Type': 'application/json' },
          }),
      ),
    );
    const refused = await actual.openGroupStream('g', 't', signal).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({ kind: 'http', status: 429, code: 'rate_limited' });
    expect((refused as ApiError).retryAfterSeconds).toBe(30);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(actual.openGroupStream('g', 't', signal)).rejects.toMatchObject({
      kind: 'network',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    );
    await expect(actual.openGroupStream('g', 't', signal)).rejects.toMatchObject({
      kind: 'response',
    });
  });
});

describe('service worker and the stream', () => {
  it('caches only the on-device readers at runtime, and its navigation fallback never covers the API', () => {
    const workbox = pwaOptions.workbox ?? {};
    // The runtime routes are the reader files of the two readers (D33) and the PDF reader's
    // files (13.6). No API response and no stream is cached.
    const patterns = (workbox.runtimeCaching ?? []).map(
      (r) => r.urlPattern as (o: { url: URL; sameOrigin: boolean }) => boolean,
    );
    expect(patterns).toHaveLength(3);
    const at = (path: string) =>
      patterns.some((p) => p({ url: new URL(path, 'https://app.example'), sameOrigin: true }));
    expect(at('/ocr/7.0.0/worker.min.js')).toBe(true);
    expect(at('/ocr/ppocrv4-en-1-ort1.31.1/det.onnx')).toBe(true);
    expect(at('/pdfjs/6.5.438/cmaps/UniJIS-UCS2-H.bcmap')).toBe(true);
    expect(at('/assets/pdf.worker-D1ZGPCaH.js')).toBe(true);
    expect(at('/assets/index-D1ZGPCaH.js')).toBe(false);
    expect(at('/v1/groups/x/stream')).toBe(false);
    const deny = workbox.navigateFallbackDenylist ?? [];
    expect(deny.some((r) => r.test('/v1/groups/0190a0b2-0000-7000-8000-000000000000/stream'))).toBe(
      true,
    );
  });
});
