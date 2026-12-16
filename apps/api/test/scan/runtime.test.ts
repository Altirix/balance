import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { SCAN_MAX_OUTPUT_TOKENS } from '@balance/schema';
import { SCAN_SYSTEM_PROMPT } from '../../src/scan/prompt';
import { createOpenAiRuntime, ScanRuntimeError } from '../../src/scan/runtime';

const IMAGE = [{ bytes: new Uint8Array([1, 2, 3, 4, 5]), mime: 'image/png' as const }];
const CONFIG = {
  baseUrl: 'http://runtime.test/v1',
  model: 'test-model',
  apiKey: null,
  responseFormat: 'json_schema' as const,
};
const signal = () => new AbortController().signal;

// The request body is read loosely: the tests check its shape one field at a time.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FakeBody = any;

/** A fake fetch that records the calls and answers from a list. */
function fakeFetch(answers: Array<Response | Error>) {
  const calls: Array<{ url: string; init: RequestInit; body: FakeBody }> = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      init: init ?? {},
      body: JSON.parse(String(init?.body)) as FakeBody,
    });
    const next = answers.shift();
    if (next === undefined) throw new Error('no answer left');
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fn, calls };
}

const completion = (content: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('createOpenAiRuntime request', () => {
  it('posts the instructions as the system message and the image alone as the user message', async () => {
    const { fn, calls } = fakeFetch([completion('{"items":[]}')]);
    const runtime = createOpenAiRuntime({ config: CONFIG, fetch: fn });
    expect(await runtime.infer(IMAGE, signal())).toBe('{"items":[]}');

    const call = calls[0];
    expect(call?.url).toBe('http://runtime.test/v1/chat/completions');
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('error');
    if (call === undefined) throw new Error('no call');
    const body = call.body;
    expect(body.model).toBe('test-model');
    expect(body.stream).toBe(false);
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(SCAN_MAX_OUTPUT_TOKENS);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0]).toEqual({ role: 'system', content: SCAN_SYSTEM_PROMPT });
    // The user message holds one image part and no text.
    expect(body.messages[1].role).toBe('user');
    expect(body.messages[1].content).toHaveLength(1);
    expect(body.messages[1].content[0].type).toBe('image_url');
    expect(body.messages[1].content[0].image_url.url).toBe(
      `data:image/png;base64,${Buffer.from(IMAGE[0]?.bytes ?? []).toString('base64')}`,
    );
    expect(body.response_format.type).toBe('json_schema');
    expect(body.response_format.json_schema.schema.additionalProperties).toBe(false);
  });

  it('sends one image part for each photo, in order, when the operator opts in', async () => {
    const photos = [
      { bytes: new Uint8Array([1, 1]), mime: 'image/jpeg' as const },
      { bytes: new Uint8Array([2, 2]), mime: 'image/png' as const },
      { bytes: new Uint8Array([3, 3]), mime: 'image/webp' as const },
    ];
    const { fn, calls } = fakeFetch([completion('{"items":[]}')]);
    const runtime = createOpenAiRuntime({ config: { ...CONFIG, maxPhotos: 3 }, fetch: fn });
    expect(runtime.maxPhotos).toBe(3);
    await runtime.infer(photos, signal());
    expect(calls).toHaveLength(1);
    const parts = calls[0]?.body.messages[1].content;
    expect(parts.map((p: { type: string }) => p.type)).toEqual([
      'image_url',
      'image_url',
      'image_url',
    ]);
    expect(parts.map((p: { image_url: { url: string } }) => p.image_url.url)).toEqual(
      photos.map((p) => `data:${p.mime};base64,${Buffer.from(p.bytes).toString('base64')}`),
    );
    expect(calls[0]?.body.messages).toHaveLength(2);
  });

  it('takes one photo by default and refuses more than it was set for', async () => {
    const { fn, calls } = fakeFetch([]);
    const one = createOpenAiRuntime({ config: CONFIG, fetch: fn });
    expect(one.maxPhotos).toBe(1);
    const three = [...IMAGE, ...IMAGE, ...IMAGE];
    await expect(one.infer(three, signal())).rejects.toMatchObject({ reason: 'internal' });
    const two = createOpenAiRuntime({ config: { ...CONFIG, maxPhotos: 2 }, fetch: fn });
    await expect(two.infer(three, signal())).rejects.toMatchObject({ reason: 'internal' });
    await expect(two.infer([], signal())).rejects.toMatchObject({ reason: 'internal' });
    expect(calls).toEqual([]);
  });

  it('sends the key as a Bearer token only when there is one', async () => {
    const a = fakeFetch([completion('{}')]);
    await createOpenAiRuntime({ config: CONFIG, fetch: a.fn }).infer(IMAGE, signal());
    expect((a.calls[0]?.init.headers as Record<string, string>).authorization).toBeUndefined();
    const b = fakeFetch([completion('{}')]);
    await createOpenAiRuntime({ config: { ...CONFIG, apiKey: 'k-1' }, fetch: b.fn }).infer(
      IMAGE,
      signal(),
    );
    expect((b.calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer k-1');
  });

  it('sends no response_format when the config says none', async () => {
    const { fn, calls } = fakeFetch([completion('{}')]);
    await createOpenAiRuntime({ config: { ...CONFIG, responseFormat: 'none' }, fetch: fn }).infer(
      IMAGE,
      signal(),
    );
    expect(calls[0]?.body.response_format).toBeUndefined();
  });

  it('retries once without response_format when the runtime names it, and remembers', async () => {
    const refused = () =>
      new Response('{"error":"unknown field: response_format"}', { status: 400 });
    const { fn, calls } = fakeFetch([refused(), completion('{"a":1}'), completion('{"a":2}')]);
    const runtime = createOpenAiRuntime({ config: CONFIG, fetch: fn });
    expect(await runtime.infer(IMAGE, signal())).toBe('{"a":1}');
    expect(calls).toHaveLength(2);
    expect(calls[0]?.body.response_format).toBeDefined();
    expect(calls[1]?.body.response_format).toBeUndefined();
    // The next scan does not ask again.
    expect(await runtime.infer(IMAGE, signal())).toBe('{"a":2}');
    expect(calls).toHaveLength(3);
    expect(calls[2]?.body.response_format).toBeUndefined();
  });

  it('remembers the switch when a 422 body names json_schema', async () => {
    const refused = new Response('{"detail":"json_schema is not supported"}', { status: 422 });
    const { fn, calls } = fakeFetch([refused, completion('{}'), completion('{}')]);
    const runtime = createOpenAiRuntime({ config: CONFIG, fetch: fn });
    await runtime.infer(IMAGE, signal());
    await runtime.infer(IMAGE, signal());
    expect(calls.map((c) => c.body.response_format === undefined)).toEqual([false, true, true]);
  });

  it('falls back for that call only when the error body does not name the format', async () => {
    // A runtime that cannot decode one image answers 400. Later scans still ask for the format.
    const bad = (text: string, status = 400) => new Response(text, { status });
    const { fn, calls } = fakeFetch([
      bad('{"error":"image could not be decoded"}'),
      completion('{"a":1}'),
      completion('{"a":2}'),
      bad('', 415),
      completion('{"a":3}'),
      completion('{"a":4}'),
    ]);
    const runtime = createOpenAiRuntime({ config: CONFIG, fetch: fn });
    expect(await runtime.infer(IMAGE, signal())).toBe('{"a":1}');
    expect(await runtime.infer(IMAGE, signal())).toBe('{"a":2}');
    expect(await runtime.infer(IMAGE, signal())).toBe('{"a":3}');
    expect(await runtime.infer(IMAGE, signal())).toBe('{"a":4}');
    expect(calls.map((c) => c.body.response_format === undefined)).toEqual([
      false,
      true,
      false,
      false,
      true,
      false,
    ]);
  });

  it('does not remember the switch when the error body is too long to read', async () => {
    const long = `${'x'.repeat(8_192)} response_format`;
    const { fn, calls } = fakeFetch([
      new Response(long, { status: 400 }),
      completion('{}'),
      completion('{}'),
    ]);
    const runtime = createOpenAiRuntime({ config: CONFIG, fetch: fn });
    await runtime.infer(IMAGE, signal());
    await runtime.infer(IMAGE, signal());
    expect(calls.map((c) => c.body.response_format === undefined)).toEqual([false, true, false]);
  });

  it('reads an answer that is a list of text parts', async () => {
    const { fn } = fakeFetch([completion([{ type: 'text', text: '{"a"' }, { text: ':1}' }])]);
    expect(await createOpenAiRuntime({ config: CONFIG, fetch: fn }).infer(IMAGE, signal())).toBe(
      '{"a":1}',
    );
  });
});

describe('createOpenAiRuntime failures', () => {
  const reason = async (answer: Response | Error, max?: number): Promise<string> => {
    const { fn } = fakeFetch([answer]);
    const runtime = createOpenAiRuntime({ config: CONFIG, fetch: fn, maxResponseBytes: max });
    try {
      await runtime.infer(IMAGE, signal());
    } catch (err) {
      expect(err).toBeInstanceOf(ScanRuntimeError);
      return (err as ScanRuntimeError).reason;
    }
    return 'no failure';
  };

  it('maps a network error, including a refused redirect, to runtime_unavailable', async () => {
    expect(await reason(new TypeError('fetch failed'))).toBe('runtime_unavailable');
    expect(await reason(new TypeError('unexpected redirect'))).toBe('runtime_unavailable');
  });

  it('maps an error status to runtime_error and never keeps the body', async () => {
    expect(await reason(new Response('GPU on fire: secret detail', { status: 500 }))).toBe(
      'runtime_error',
    );
    expect(await reason(new Response('nope', { status: 401 }))).toBe('runtime_error');
    expect(await reason(new Response('', { status: 302, headers: { location: 'http://x' } }))).toBe(
      'runtime_error',
    );
  });

  it('maps a body that is not a chat completion to bad_output', async () => {
    expect(await reason(new Response('not json', { status: 200 }))).toBe('bad_output');
    expect(await reason(new Response('{"choices":[]}', { status: 200 }))).toBe('bad_output');
    expect(await reason(new Response('{"choices":[{"message":{}}]}', { status: 200 }))).toBe(
      'bad_output',
    );
    expect(await reason(new Response('[]', { status: 200 }))).toBe('bad_output');
  });

  it('caps the response size, by header and while streaming', async () => {
    const big = JSON.stringify({ choices: [{ message: { content: 'x'.repeat(5000) } }] });
    expect(await reason(new Response(big, { status: 200 }), 1000)).toBe('response_too_large');
    // No Content-Length: a stream.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 20; i += 1) controller.enqueue(new Uint8Array(100).fill(120));
        controller.close();
      },
    });
    expect(await reason(new Response(stream, { status: 200 }), 1000)).toBe('response_too_large');
  });

  it('rethrows an abort as it is, so the job can name a timeout', async () => {
    const controller = new AbortController();
    const abort = new DOMException('aborted', 'AbortError');
    const fn = (async () => {
      controller.abort();
      throw abort;
    }) as unknown as typeof fetch;
    const runtime = createOpenAiRuntime({ config: CONFIG, fetch: fn });
    await expect(runtime.infer(IMAGE, controller.signal)).rejects.toBe(abort);
  });
});

describe('createOpenAiRuntime against a real HTTP server', () => {
  const servers: Server[] = [];
  afterEach(() => {
    for (const s of servers.splice(0)) s.close();
  });

  async function serve(
    handler: Parameters<typeof createServer>[1] & object,
  ): Promise<{ url: string; port: number }> {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const port = (server.address() as AddressInfo).port;
    return { url: `http://127.0.0.1:${port}/v1`, port };
  }

  it('reads an answer', async () => {
    let seen = '';
    const { url } = await serve((req, res) => {
      seen = `${req.method} ${req.url}`;
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '{"items":[]}' } }] }));
      });
    });
    const runtime = createOpenAiRuntime({ config: { ...CONFIG, baseUrl: url } });
    expect(await runtime.infer(IMAGE, signal())).toBe('{"items":[]}');
    expect(seen).toBe('POST /v1/chat/completions');
  });

  it('refuses a redirect and never follows it to the other server', async () => {
    let hits = 0;
    const target = await serve((req, res) => {
      hits += 1;
      req.resume();
      res.end('{}');
    });
    const { url } = await serve((req, res) => {
      req.resume();
      res.writeHead(307, { location: `http://127.0.0.1:${target.port}/steal` });
      res.end();
    });
    const runtime = createOpenAiRuntime({ config: { ...CONFIG, baseUrl: url } });
    await expect(runtime.infer(IMAGE, signal())).rejects.toMatchObject({
      reason: expect.stringMatching(/^runtime_(unavailable|error)$/),
    });
    expect(hits).toBe(0);
  });

  it('stops reading an endless answer at the cap', async () => {
    const { url } = await serve((req, res) => {
      req.resume();
      res.writeHead(200, { 'content-type': 'application/json' });
      const timer = setInterval(() => res.write('x'.repeat(4096)), 1);
      res.on('close', () => clearInterval(timer));
    });
    const runtime = createOpenAiRuntime({
      config: { ...CONFIG, baseUrl: url },
      maxResponseBytes: 20_000,
    });
    await expect(runtime.infer(IMAGE, signal())).rejects.toMatchObject({
      reason: 'response_too_large',
    });
  });

  it('ends when the signal aborts a stalled runtime', async () => {
    const { url } = await serve((req) => {
      req.resume(); // never answers
    });
    const controller = new AbortController();
    const runtime = createOpenAiRuntime({ config: { ...CONFIG, baseUrl: url } });
    const pending = runtime.infer(IMAGE, controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
